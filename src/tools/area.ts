import simplify from "simplify-js";
import type { DocChange } from "../foundry/scene-docs";
import type { Clip } from "../core/clip";
import { heldBy, resizeTo, type Frame, type Grip } from "../core/frame";
import { inPolygon } from "../core/rect";
import type { Point } from "../core/types";
import { STEP, THRESHOLD } from "./move";
import type { Area, Easel, Tool, ToolEvent } from "./tool";

type Press =
  | { kind: "draw"; start: Point; outline: Point[]; loop: boolean; open: boolean }
  /** `corner` is a corner of the grid near the start. When it is on the grid again, everything lines up as before. */
  | { kind: "move"; start: Point; corner: Point; lifted: boolean; copy: boolean; layer: boolean }
  | { kind: "grip"; start: Point; grip: Grip; frame: Frame; lifted: boolean };

/**
 * Selects a part of the picture, whatever it was drawn with, to move, copy, turn, resize or remove it.
 * What was moved stays loose until the selection is given up, so it doesn't stick to what it is put on.
 */
export class AreaTool implements Tool {
  #area: Area | null = null;
  #press: Press | null = null;

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return !!this.#press;
  }

  get selected(): number {
    return this.#area ? 1 : 0;
  }

  down({ points, alt, ctrl, shift }: ToolEvent): void {
    const { items } = this.easel;
    const at = points.at(-1)!;
    const start = { x: at.x, y: at.y };
    if (ctrl) {
      if (!items.editable()) return;
      this.#choose(null);
      this.#press = { kind: "move", start, corner: this.easel.snap(start), lifted: false, copy: false, layer: true };
      return;
    }
    const area = this.#area;
    const grip = area && items.gripOf(area, start);
    if (grip) {
      this.#press = { kind: "grip", start, grip, frame: items.frameOf(area), lifted: false };
    } else if (area && inPolygon(start, area.outline)) {
      this.#press = { kind: "move", start, corner: this.easel.snap(start), lifted: false, copy: alt, layer: false };
    } else {
      this.#choose(null);
      if (!items.editable()) return;
      const loop = this.easel.options.select === "lasso";
      const first = loop || shift ? start : this.easel.magnet(start);
      this.#press = { kind: "draw", start: first, outline: [first], loop, open: false };
    }
  }

  drag({ points, shift, alt }: ToolEvent): void {
    const press = this.#press;
    if (!press) return;
    const { items, zoom, options } = this.easel;
    const at = points.at(-1)!;
    const far = Math.hypot(at.x - press.start.x, at.y - press.start.y) * zoom >= THRESHOLD;
    if (press.kind === "draw") {
      if (press.loop) {
        for (const { x, y } of points) {
          const last = press.outline.at(-1)!;
          if (Math.hypot(x - last.x, y - last.y) * zoom >= 2) press.outline.push({ x, y });
        }
      }
      press.open ||= far;
      if (!press.open) return;
      if (!press.loop) {
        const { start } = press;
        const { x, y } = shift ? at : this.easel.magnet(at);
        press.outline = [start, { x, y: start.y }, { x, y }, { x: start.x, y }];
        this.easel.measure({ width: Math.abs(x - start.x), height: Math.abs(y - start.y) }, at);
      }
      items.mark(null, press.outline);
      return;
    }
    if (!press.lifted) {
      if (!far) return;
      const layer = press.kind === "move" && press.layer;
      const lifted = layer
        ? items.lift(new Set(), { whole: true })
        : !!this.#area && items.liftArea(this.#area, press.kind === "move" && press.copy);
      if (!lifted) {
        this.#press = null;
        return;
      }
      press.lifted = true;
    }
    if (press.kind === "grip") return this.#pull(press, at, options.snap && !shift, alt);
    const goal = { x: press.corner.x + at.x - press.start.x, y: press.corner.y + at.y - press.start.y };
    const { x, y } = shift ? goal : press.layer && options.snap ? this.easel.snap(goal) : this.easel.magnet(goal);
    const by = items.carry({ x: x - press.corner.x, y: y - press.corner.y });
    this.easel.measure({ width: Math.hypot(by.x, by.y) }, at);
  }

  #pull({ start, grip, frame }: Press & { kind: "grip" }, at: Point, snap: boolean, even: boolean): void {
    const { items } = this.easel;
    if (grip.kind === "turn") {
      const { pivot, angle } = frame;
      const direction = (p: Point) => Math.atan2(p.y - pivot.y, p.x - pivot.x);
      let to = angle + direction(at) - direction(start);
      if (snap) to = Math.round(to / STEP) * STEP;
      items.turn(pivot, to - angle);
      this.easel.measure({ angle: to }, at);
      return;
    }
    const held = heldBy(frame, grip);
    const goal = { x: held.x + at.x - start.x, y: held.y + at.y - start.y };
    const straight = Math.abs(Math.sin(2 * frame.angle)) < 1e-4;
    const by = resizeTo(frame, grip, snap && straight ? this.easel.magnet(goal) : goal, even, items.gridSize * 200);
    items.resize(by, frame.angle);
    this.easel.measure({ width: frame.box.w * by.sx, height: frame.box.h * by.sy }, at);
  }

  hover({ points }: ToolEvent): void {
    if (this.busy) return;
    const { items } = this.easel;
    const at = points.at(-1)!;
    const grip = this.#area && items.gripOf(this.#area, at);
    if (grip) items.hover(null, { grip, angle: this.#area!.angle });
    else items.hover(null, undefined, !!this.#area && inPolygon(at, this.#area.outline));
  }

  up(event: ToolEvent): void {
    this.drag(event);
    const press = this.#press;
    this.#press = null;
    if (!press) return;
    this.easel.measure(null);
    if (press.kind === "draw") this.#choose(press.open ? this.#close(press.outline, press.loop) : null);
    else if (press.lifted) {
      const area = this.easel.items.dropArea();
      if (!(press.kind === "move" && press.layer)) this.#choose(area);
    }
  }

  #close(outline: Point[], loop: boolean): Area | null {
    const { items, zoom } = this.easel;
    const points = loop ? simplify(outline, 0.75 / zoom, true) : outline;
    const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
    const small = (values: number[]) => Math.max(...values) - Math.min(...values) < 1;
    if (points.length < 3 || small(xs) || small(ys)) return null;
    items.find(points);
    return { outline: points, angle: 0, ids: null };
  }

  nudge(x: number, y: number, fine: boolean): boolean {
    if (this.busy) return true;
    if (!this.#area) return false;
    const { items, options } = this.easel;
    const step = options.snap && !fine ? items.gridSize : items.gridSize / 10;
    this.#choose(items.nudgeArea(this.#area, { x: x * step, y: y * step }));
    return true;
  }

  turn(direction: number): boolean {
    if (this.busy) return true;
    if (!this.#area) return false;
    this.#choose(this.easel.items.turnArea(this.#area, direction * STEP));
    return true;
  }

  duplicate(): boolean {
    if (this.busy || !this.#area) return false;
    const { items } = this.easel;
    if (items.liftArea(this.#area, true)) {
      items.carry({ x: items.gridSize, y: items.gridSize });
      this.#choose(items.dropArea());
    }
    return true;
  }

  covers(point: Point): boolean {
    return !!this.#area && inPolygon(point, this.#area.outline);
  }

  remove(instead?: DocChange[]): boolean {
    if (this.busy || !this.#area) return false;
    const area = this.#area;
    this.#choose(null);
    this.easel.items.removeArea(area, instead);
    return true;
  }

  clip(): Clip | null {
    return this.busy || !this.#area ? null : this.easel.items.clipArea(this.#area);
  }

  take(ids: string[]): void {
    this.cancel();
    this.#choose(this.easel.items.areaAround(ids));
  }

  get selection(): Area | null {
    return this.#area;
  }

  reselect(area: Area): void {
    this.#choose(area);
    // It may have been changed by someone else since.
    this.refresh();
  }

  get outline(): Point[] | null {
    return this.#area?.outline ?? null;
  }

  choose(outline: Point[]): void {
    this.cancel();
    this.easel.items.find(outline);
    this.#choose({ outline, angle: 0, ids: null });
  }

  selectAll(): boolean {
    if (!this.busy && this.easel.items.editable()) this.#choose(this.easel.items.areaAround(null));
    return true;
  }

  /** The scene changed. If that was an undo of the last move, the selection goes back too. */
  refresh(): void {
    if (this.busy) return;
    const { items } = this.easel;
    let area = this.#area;
    while (area?.ids && !items.holdsStill(area)) area = area.before ?? null;
    if (area && !area.ids && !items.reachable()) area = null;
    this.#choose(area);
  }

  cancel(): void {
    const lifted = this.#press && this.#press.kind !== "draw" && this.#press.lifted;
    if (this.#press) this.easel.measure(null);
    this.#press = null;
    this.#area = null;
    if (lifted) this.easel.items.release();
    this.#choose(null);
  }

  #choose(area: Area | null): void {
    this.#area = area;
    this.easel.items.mark(area);
  }
}

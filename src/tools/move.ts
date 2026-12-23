import { heldBy, resizeTo, type Frame, type Grip } from "../core/frame";
import type { Point, Rect } from "../core/types";
import type { Easel, Tool, ToolEvent } from "./tool";

/** Moving less than this many screen pixels is a click with an unsteady hand. */
const THRESHOLD = 4;
/** How close to a thin line you have to click, in screen pixels. */
const REACH = 5;
/** Turning snaps to this, as in Foundry. */
const STEP = Math.PI / 12;

type Press =
  | { kind: "box"; start: Point; keep: ReadonlySet<string>; open: boolean; click: () => void }
  | { kind: "move"; start: Point; corner: Point; lifted: boolean; copy: boolean; whole: boolean; click: () => void }
  | { kind: "grip"; start: Point; grip: Grip; frame: Frame; lifted: boolean; click: () => void };

/** Picks things up and puts them somewhere else, turned or in another size: click, box, drag, handles. */
export class MoveTool implements Tool {
  #ids: ReadonlySet<string> = new Set();
  #press: Press | null = null;

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return !!this.#press;
  }

  get selected(): number {
    return this.#ids.size;
  }

  down({ points, shift, alt, ctrl }: ToolEvent): void {
    const { items } = this.easel;
    const start = points.at(-1)!;
    if (ctrl) {
      if (!items.editable()) return;
      this.#choose([]);
      // A layer keeps its place relative to the grid, whatever is on it.
      this.#press = this.#move(start, this.easel.snap(start, true), { copy: false, whole: true });
      return;
    }

    const grip = items.grip(this.#ids, start);
    const frame = grip && items.frame(this.#ids);
    if (grip && frame) {
      this.#press = { kind: "grip", start, grip, frame, lifted: false, click: () => {} };
      return;
    }

    const hit = items.pick(start, REACH / this.easel.zoom);
    if (!hit && !items.holds(this.#ids, start)) {
      if (!shift) this.#choose([]);
      this.#press = this.#box(start);
      return;
    }
    // With a floor under everything, there would be nowhere to start a box. Shift+drag always draws one,
    // and Shift+click adds what is under the pointer.
    if (shift && hit && !this.#ids.has(hit.id)) {
      const keep = items.show(hit.layer) ? this.#ids : new Set<string>();
      this.#choose(keep);
      this.#press = this.#box(start, () => this.#choose([...keep, hit.id]));
      return;
    }

    let click = () => {};
    if (hit && !this.#ids.has(hit.id)) {
      items.show(hit.layer);
      this.#choose([hit.id]);
    } else if (hit) {
      // Whether this click changes the selection or starts a drag only shows when the button goes up.
      click = () => this.#choose(shift ? [...this.#ids].filter((id) => id !== hit.id) : [hit.id]);
    }
    const corner = items.corner(this.#ids) ?? start;
    this.#press = this.#move(start, corner, { copy: alt, whole: false }, click);
  }

  drag({ points, shift, alt }: ToolEvent): void {
    const press = this.#press;
    if (!press) return;
    const { items, options, zoom } = this.easel;
    const at = points.at(-1)!;
    const far = Math.hypot(at.x - press.start.x, at.y - press.start.y) * zoom >= THRESHOLD;
    if (press.kind === "box") {
      if (!press.open && !far) return;
      press.open = true;
      const box = boxOf(press.start, at);
      this.#ids = new Set([...press.keep, ...items.enclosed(box)]);
      items.outline(this.#ids, box);
      return;
    }
    if (!press.lifted) {
      if (!far) return;
      if (!items.lift(this.#ids, press.kind === "move" ? press : {})) return this.cancel();
      press.lifted = true;
    }
    if (press.kind === "grip") return this.#pull(press, at, options.snap && !shift, alt);
    const to = { x: press.corner.x + at.x - press.start.x, y: press.corner.y + at.y - press.start.y };
    const { x, y } = options.snap && !shift ? this.easel.snap(to, true) : to;
    const by = items.carry({ x: x - press.corner.x, y: y - press.corner.y });
    this.easel.measure({ width: Math.hypot(by.x, by.y) }, at);
  }

  /** Drag a handle. */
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
    // The grid is of no use to something that is askew.
    const straight = Math.abs(Math.sin(2 * frame.angle)) < 1e-4;
    const to = snap && straight ? this.easel.snap(goal, true) : goal;
    const by = resizeTo(frame, grip, to, even, items.gridSize * 200);
    items.resize(by, frame.angle);
    this.easel.measure({ width: frame.box.w * by.sx, height: frame.box.h * by.sy }, at);
  }

  hover({ points }: ToolEvent): void {
    if (this.busy) return;
    const { items } = this.easel;
    const at = points.at(-1)!;
    const grip = items.grip(this.#ids, at);
    if (grip) items.hover(null, { grip, angle: items.frame(this.#ids)?.angle ?? 0 });
    else items.hover(items.pick(at, REACH / this.easel.zoom));
  }

  up(event: ToolEvent): void {
    this.drag(event);
    const press = this.#press;
    this.#press = null;
    if (!press) return;
    this.easel.measure(null);
    if (press.kind === "box" ? !press.open : !press.lifted) press.click();
    else if (press.kind === "box") this.#choose([...this.#ids]);
    else {
      const ids = this.easel.items.drop();
      if (press.kind === "move" && press.copy) this.#choose(ids);
    }
  }

  /** Arrow keys. False when nothing is selected, so that they pan the map as usual. */
  nudge(x: number, y: number, fine: boolean): boolean {
    if (this.busy) return true;
    if (!this.selected) return false;
    const { items, options } = this.easel;
    const step = options.snap && !fine ? items.gridSize : items.gridSize / 10;
    items.nudge(this.#ids, { x: x * step, y: y * step });
    return true;
  }

  turn(direction: number): boolean {
    if (this.busy) return true;
    if (!this.selected) return false;
    this.easel.items.turnBy(this.#ids, direction * STEP);
    return true;
  }

  duplicate(): boolean {
    if (this.busy || !this.selected) return false;
    const { items } = this.easel;
    this.#choose(items.duplicate(this.#ids, { x: items.gridSize, y: items.gridSize }));
    return true;
  }

  remove(): boolean {
    if (this.busy || !this.selected) return false;
    this.easel.items.remove(this.#ids);
    return true;
  }

  selectAll(): boolean {
    if (!this.busy && this.easel.items.editable()) this.#choose(this.easel.items.enclosed(null));
    return true;
  }

  /** The scene changed, perhaps through undo or another GM. Let go of what no longer exists. */
  refresh(): void {
    const ids = this.easel.items.existing(this.#ids);
    if (this.#press?.kind === "box") this.#ids = ids;
    else this.#choose([...ids]);
  }

  cancel(): void {
    const lifted = this.#press && this.#press.kind !== "box" && this.#press.lifted;
    this.#press = null;
    this.#ids = new Set();
    if (lifted) {
      this.easel.measure(null);
      this.easel.items.release();
    }
    this.easel.items.outline(this.#ids);
  }

  /** Only things on one layer can be selected together, so a box looks at the selected layer. */
  #box(start: Point, click = () => {}): Press {
    return { kind: "box", start, keep: this.#ids, open: false, click };
  }

  #move(start: Point, corner: Point, how: { copy: boolean; whole: boolean }, click = () => {}): Press {
    return { kind: "move", start, corner, lifted: false, click, ...how };
  }

  #choose(ids: Iterable<string>): void {
    this.#ids = new Set(ids);
    this.easel.items.outline(this.#ids);
  }
}

const boxOf = (a: Point, b: Point): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(b.x - a.x),
  h: Math.abs(b.y - a.y),
});

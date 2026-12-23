import {
  encircled, enclosed, frameAround, isEverything, keepInReach, moving, paintAt, planAll, planChange, planCopy, resizing, topmostAt, turning,
  type Change,
} from "../core/arrange";
import { fitClip, isOnTop, makeClip, type Clip } from "../core/clip";
import { cornersOf, frameFor, gripsOf, isInside, type Frame, type Grip, type Resize } from "../core/frame";
import { DELETE, setOp, type Patch } from "../core/patch";
import { apply, IDENTITY, rotation, stretching, translation, type Matrix } from "../core/placement";
import { isErase, prepareOp, type PreparedOp } from "../core/prepare";
import { boundsOf } from "../core/rect";
import { lookOf, painting, type Well } from "../core/recolor";
import { buildStack } from "../core/stack";
import { byOrder } from "../core/surface";
import type { LayerMeta, Op, Paint, Point, Rect } from "../core/types";
import type { Items } from "../tools/tool";
import { view } from "../ui/state.svelte";
import type { LayerView } from "./layer-view";
import type { PaintStore } from "./store";

/** How close to a handle you have to click, in screen pixels. */
const GRIP_REACH = 8;
/** Up to this many things are redrawn while being resized. More are shown stretched until they are put down. */
const REDRAW_LIMIT = 30;
const ORANGE = 0xffa726;
const CURSORS = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];

/** What the arranger needs from the painter. */
export interface ArrangerHost {
  readonly store: PaintStore | null;
  readonly limits: Rect;
  readonly zoom: number;
  /** The selected layer, or null after telling the GM why it can't be changed. */
  editable(): LayerMeta | null;
  viewOf(layer: string): LayerView | undefined;
  /** A view for things being carried, which may start out beyond the edge of the map. */
  createFloat(): LayerView;
  /** Redraw the layers, leaving out what `absent` returns. */
  redraw(): void;
  setCursor(cursor: string): void;
}

interface Carried {
  layer: string;
  copy: boolean;
  whole: boolean;
  /** The things as they were when picked up, for a whole layer with its eraser strokes. */
  items: PreparedOp[];
  ids: ReadonlySet<string>;
  /** Their own picture, floating above the layer. A whole layer needs none: its own picture moves. */
  float: { view: LayerView; meta: LayerMeta; ops: ReadonlyMap<string, Op> } | null;
  /** What happens to them when they are put down, and what that looks like. */
  change: Change | null;
  matrix: Matrix;
}

/** Does what the Move tool asks for: finds things on the paint layers, carries them and puts them down. */
export class Arranger implements Items {
  #carried: Carried | null = null;
  #marks: PIXI.Graphics | null = null;
  #drawn: { ids: ReadonlySet<string>; area?: Rect | Point[] | undefined } = { ids: new Set() };
  #hovered: { layer: string; id: string } | null = null;
  #frame = 0;
  /** What was copied last. It survives a change of scene, but not a reload. */
  #clip: Clip | null = null;

  constructor(private readonly host: ArrangerHost) {}

  open(overlay: PIXI.Container, origin: PIXI.IPointData): void {
    this.#marks = overlay.addChild(new PIXI.Graphics());
    this.#marks.position.set(origin.x, origin.y);
  }

  close(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#carried?.float?.view.destroy();
    this.#carried = this.#marks = this.#hovered = null;
    this.#drawn = { ids: new Set() };
  }

  get gridSize(): number {
    return canvas.dimensions!.size;
  }

  get count(): number {
    return this.#ops().length;
  }

  /** The layer something is being carried on. */
  get layer(): string | null {
    return this.#carried?.layer ?? null;
  }

  /** What a layer shouldn't show, because it is in the air. */
  absent(layer: string): ReadonlySet<string> | undefined {
    const carried = this.#carried;
    return carried?.layer === layer && !carried.copy && !carried.whole ? carried.ids : undefined;
  }

  /* ---------------------------------------- Finding ---------------------------------------- */

  editable(): boolean {
    return !!this.host.editable();
  }

  pick(point: Point, reach: number): { layer: string; id: string } | null {
    const hit = this.#topmost(point, reach, false);
    return hit && { layer: hit.layer, id: hit.item.id };
  }

  /** The paint you see at a point, on any layer. Looking at a locked one does no harm. */
  sample(point: Point, reach: number): Paint | null {
    const hit = this.#topmost(point, 0, true) ?? this.#topmost(point, reach, true);
    return hit && paintAt(hit.item, point);
  }

  #topmost(point: Point, reach: number, locked: boolean): { layer: string; item: PreparedOp } | null {
    for (const row of buildStack(this.host.store?.doc.layers ?? {})) {
      if (row.kind === "fixed" || (row.meta.locked && !locked) || !row.meta.visible) continue;
      const item = topmostAt(this.host.viewOf(row.id)?.surface.ops ?? [], point, reach);
      if (item) return { layer: row.id, item };
    }
    return null;
  }

  show(layer: string): boolean {
    const same = view.selected === layer;
    view.selected = layer;
    return same;
  }

  enclosed(area: Rect | Point[] | null): string[] {
    const ops = this.#ops();
    const inside = !area ? ops.filter((o) => !isErase(o.op)) : Array.isArray(area) ? encircled(ops, area) : enclosed(ops, area);
    return inside.map((o) => o.id);
  }

  existing(ids: ReadonlySet<string>): ReadonlySet<string> {
    const { doc } = this.host.store ?? {};
    const layer = this.layer ?? view.selected;
    const meta = layer ? doc?.layers[layer] : undefined;
    if (!layer || !meta?.visible || meta.locked) return new Set();
    return new Set([...ids].filter((id) => doc!.ops[layer]?.[id]));
  }

  frame(ids: ReadonlySet<string>): Frame | null {
    return frameFor(this.#find(ids));
  }

  holds(ids: ReadonlySet<string>, point: Point): boolean {
    return this.#find(ids).some((item) => isInside(frameFor([item])!, point));
  }

  grip(ids: ReadonlySet<string>, point: Point): Grip | null {
    const frame = this.frame(ids);
    if (!frame) return null;
    const pixel = 1 / this.host.zoom;
    const near = gripsOf(frame, pixel)
      .map(({ grip, at }) => ({ grip, distance: Math.hypot(at.x - point.x, at.y - point.y) }))
      .filter(({ distance }) => distance <= GRIP_REACH * pixel)
      .sort((a, b) => a.distance - b.distance);
    return near[0]?.grip ?? null;
  }

  corner(ids: ReadonlySet<string>): Point | null {
    const spines = this.#find(ids).flatMap((o) => o.spine);
    return spines.length ? boundsOf(spines) : null;
  }

  /* ---------------------------------------- Showing ---------------------------------------- */

  outline(ids: ReadonlySet<string>, area?: Rect | Point[]): void {
    this.#drawn = { ids, area };
    view.picked = ids.size;
    view.look = ids.size ? lookOf(this.#find(ids)) : null;
    this.redraw();
  }

  hover(item: { layer: string; id: string } | null, on?: { grip: Grip; angle: number }): void {
    this.host.setCursor(on ? cursorFor(on.grip, on.angle) : item ? "move" : "crosshair");
    if (item?.id === this.#hovered?.id) return;
    this.#hovered = item;
    this.redraw();
  }

  /** Draw the frames, at the same thickness however far the map is zoomed. */
  redraw(): void {
    const marks = this.#marks;
    if (!marks || marks.destroyed) return;
    marks.clear();
    const pixel = 1 / this.host.zoom;
    const outline = (corners: Point[], color: number, alpha = 1) => {
      const flat = corners.flatMap(({ x, y }) => [x, y]);
      marks.lineStyle(3 * pixel, 0x000000, alpha * 0.6).drawPolygon(flat);
      marks.lineStyle(pixel, color, alpha).drawPolygon(flat);
    };
    const { ids, area } = this.#drawn;
    const hovered = this.#hovered;
    if (hovered && !ids.has(hovered.id) && !this.#carried) {
      const op = this.host.viewOf(hovered.layer)?.surface.ops.find((o) => o.id === hovered.id);
      if (op) outline(cornersOf(frameFor([op])!), 0xffffff, 0.7);
    }

    const items = this.#find(ids);
    const frame = frameFor(items);
    if (frame) {
      const matrix = this.#carried?.matrix ?? IDENTITY;
      const place = (corners: Point[]) => corners.map((p) => apply(matrix, p));
      // Hundreds of frames tell you less than one around them all.
      if (items.length <= 100) for (const item of items) outline(place(cornersOf(frameFor([item])!)), ORANGE);
      if (items.length > 1) outline(place(cornersOf(frame, 6 * pixel)), ORANGE, 0.6);
      if (!this.#carried && !area) this.#drawGrips(marks, frame, pixel);
    }
    if (area) outline(Array.isArray(area) ? area : cornersOf({ angle: 0, box: area, margin: 0 }), 0xffffff, 0.9);
  }

  #drawGrips(marks: PIXI.Graphics, frame: Frame, pixel: number): void {
    const grips = gripsOf(frame, pixel);
    const [topLeft, topRight] = cornersOf(frame);
    marks.lineStyle(pixel, 0x000000, 0.8);
    for (const { grip, at } of grips) {
      if (grip.kind === "resize") {
        const side = 4 * pixel;
        const square = [[-side, -side], [side, -side], [side, side], [-side, side]];
        const [cos, sin] = [Math.cos(frame.angle), Math.sin(frame.angle)];
        marks.beginFill(0xffffff).drawPolygon(square.flatMap(([x, y]) => [at.x + x! * cos - y! * sin, at.y + x! * sin + y! * cos])).endFill();
      } else {
        const top = { x: (topLeft!.x + topRight!.x) / 2, y: (topLeft!.y + topRight!.y) / 2 };
        marks.lineStyle(pixel, ORANGE).moveTo(top.x, top.y).lineTo(at.x, at.y);
        marks.lineStyle(pixel, 0x000000, 0.8).beginFill(ORANGE).drawCircle(at.x, at.y, 5 * pixel).endFill();
      }
    }
  }

  /* ---------------------------------------- Carrying ---------------------------------------- */

  lift(ids: ReadonlySet<string>, { copy = false, whole: all = false }: { copy?: boolean; whole?: boolean } = {}): boolean {
    const meta = this.host.editable();
    const layer = view.selected;
    const surface = layer ? this.host.viewOf(layer)?.surface : undefined;
    if (!meta || !layer || !surface) return false;
    // Moving the layer's own picture costs nothing, but a few things deserve to be redrawn properly.
    const whole = all || (!copy && ids.size > REDRAW_LIMIT && isEverything(surface.ops, ids));
    const items = whole ? [...surface.ops] : surface.ops.filter((o) => ids.has(o.id) && !isErase(o.op));
    if (!items.length) return false;

    let float: Carried["float"] = null;
    if (!whole) {
      // Planning a move to nowhere gives each thing its eraser marks, so it looks in the air as it did before.
      const ops = planChange(surface.ops, ids, (op) => op, () => 0);
      items.forEach((o, i) => ops.set(o.id, { ...ops.get(o.id)!, t: i }));
      float = { view: this.host.createFloat(), meta: { ...meta, sort: meta.sort + 0.5 }, ops };
    }
    this.#carried = { layer, copy, whole, items, ids: new Set(items.map((o) => o.id)), float, change: null, matrix: IDENTITY };
    this.#drawFloat();
    this.#hovered = null;
    this.host.redraw();
    return true;
  }

  carry(by: Point): Point {
    const carried = this.#carried;
    if (!carried) return by;
    const { x, y } = this.#clamp(carried.items, by);
    this.#show(x || y ? moving(x, y) : null, translation(x, y));
    return { x, y };
  }

  turn(pivot: Point, angle: number): void {
    this.#show(Math.abs(angle) > 1e-6 ? turning(pivot, angle) : null, rotation(pivot, angle));
  }

  resize({ anchor, sx, sy }: Resize, angle: number): void {
    const change = sx !== 1 || sy !== 1 ? resizing(anchor, sx, sy, angle) : null;
    this.#show(change, stretching(anchor, sx, sy, angle), true);
  }

  /**
   * Show what a change would do.
   * @param redraw  The picture itself changes too, so stretching the current one only gives an impression of it.
   */
  #show(change: Change | null, matrix: Matrix, redraw = false): void {
    const carried = this.#carried;
    if (!carried) return;
    Object.assign(carried, { change, matrix });
    if (redraw && carried.float && carried.items.length <= REDRAW_LIMIT) {
      this.#frame ||= requestAnimationFrame(() => this.#drawFloat());
    } else (carried.float?.view ?? this.host.viewOf(carried.layer))?.transform(matrix);
    this.redraw();
  }

  /** Draw the floating things as they would be, at most once per frame. */
  #drawFloat(): void {
    this.#frame = 0;
    const { float, change } = this.#carried ?? {};
    if (!float) return;
    const ops = [...float.ops].map(([id, op]) => [id, change ? change(op) : op]);
    float.view.sync(float.meta, Object.fromEntries(ops), canvas.scene!.foregroundElevation as number);
  }

  /** End carrying, whatever comes of it. */
  #letGo(): Carried | null {
    const carried = this.#carried;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#carried = null;
    if (carried?.whole) this.host.viewOf(carried.layer)?.transform(IDENTITY);
    return carried;
  }

  drop(): string[] {
    const carried = this.#carried;
    const { store } = this.host;
    if (!carried || !store) return [];
    const { layer, whole, copy, change } = carried;
    const ids = this.existing(carried.ids);
    // Without a change, a copy would lie exactly on top of the original. That would only be a trap.
    if (!ids.size || !change) {
      this.release();
      return [...ids];
    }

    // Someone else may have painted here in the meantime. Plan with the layer as it is now.
    const now = this.host.viewOf(layer)?.surface.ops ?? [];
    const lifted = copy || whole ? [] : carried.items.filter((o) => ids.has(o.id));
    const ops = [...now, ...lifted].sort(byOrder);
    const time = store.clock(layer);
    const plan = copy
      ? planCopy(ops, ids, change, time, () => foundry.utils.randomID())
      : whole || isEverything(ops, ids)
        ? planAll(ops, change)
        : planChange(ops, ids, change, time);

    // All in one go, so that nothing flickers: the layer takes the things back as the floating picture goes.
    this.#letGo();
    this.#commit(layer, plan);
    carried.float?.view.destroy();
    return [...plan.keys()];
  }

  release(): void {
    const carried = this.#letGo();
    if (!carried) return;
    this.host.redraw();
    carried.float?.view.destroy();
  }

  /* ---------------------------------------- In one step ---------------------------------------- */

  nudge(ids: ReadonlySet<string>, by: Point): void {
    const { x, y } = this.#clamp(this.#find(ids), by);
    if (x || y) this.#changeNow("nudge", ids, moving(x, y));
  }

  turnBy(ids: ReadonlySet<string>, angle: number): void {
    const frame = this.frame(ids);
    if (frame) this.#changeNow("turn", ids, turning(frame.pivot, angle));
  }

  /** Doing the same thing several times in a row is one undo step. */
  #changeNow(name: string, ids: ReadonlySet<string>, change: Change): void {
    const { store } = this.host;
    const layer = view.selected;
    if (!store || !layer || !this.editable()) return;
    const ops = this.#ops();
    const plan = isEverything(ops, ids) ? planAll(ops, change) : planChange(ops, ids, change, store.clock(layer));
    this.#commit(layer, plan, `${name} ${layer} ${[...plan.keys()].join()}`);
  }

  duplicate(ids: ReadonlySet<string>, by: Point): string[] {
    const { store } = this.host;
    const layer = view.selected;
    if (!store || !layer || !this.editable()) return [...ids];
    const { x, y } = this.#clamp(this.#find(ids), by);
    const plan = planCopy(this.#ops(), ids, moving(x, y), store.clock(layer), () => foundry.utils.randomID());
    this.#commit(layer, plan);
    return [...plan.keys()];
  }

  remove(ids: ReadonlySet<string>): void {
    const layer = view.selected;
    if (!layer || !this.editable()) return;
    const patches = [...this.existing(ids)].map((id): Patch => ({ path: ["ops", layer, id], value: DELETE }));
    if (patches.length) this.host.store?.commit(patches);
  }

  recolor(ids: ReadonlySet<string>, well: Well, paint: Paint | null): void {
    const layer = view.selected;
    if (!layer || !this.editable()) return;
    const items = this.#find(ids);
    const change = painting(well, paint);
    const plan = new Map(items.map(({ id, op }) => [id, change(op)]));
    // Everything is in the plan, changed or not, so that trying out colors makes a single undo step.
    if (items.some(({ id, op }) => plan.get(id) !== op)) this.#commit(layer, plan, `${well} ${layer} ${[...ids].join()}`);
  }

  copy(ids: ReadonlySet<string>): void {
    const clip = makeClip(this.#ops(), ids, this.gridSize);
    if (clip.ops.length) this.#clip = clip;
  }

  cut(ids: ReadonlySet<string>): void {
    if (!this.editable()) return;
    this.copy(ids);
    this.remove(ids);
  }

  /**
   * Paste onto the selected layer.
   * @param at  Where the middle goes, or null for the very place it was copied from.
   * @returns The ids of what was pasted, or null if there was nothing to paste or nowhere to put it.
   */
  paste(at: Point | null, snap: (point: Point) => Point): string[] | null {
    const { store } = this.host;
    const layer = view.selected;
    if (!this.#clip || !store || !layer || !this.editable()) return null;
    const ops = fitClip(this.#clip, this.gridSize);
    const items = ops.map((op, i) => prepareOp(String(i), op));
    const box = boundsOf(items.flatMap((item) => item.spine));

    let by = { x: 0, y: 0 };
    if (at) {
      const corner = snap({ x: at.x - box.w / 2, y: at.y - box.h / 2 });
      by = { x: corner.x - box.x, y: corner.y - box.y };
    }
    // Pasting twice in the same place would hide one copy under the other, so go on to the next square.
    const there = Object.values(store.doc.ops[layer] ?? {});
    const step = this.gridSize;
    for (let i = 0; i < 100 && isOnTop(moving(by.x, by.y)(ops[0]!), there); i++) by = { x: by.x + step, y: by.y + step };

    const { x, y } = this.#clamp(items, by);
    const time = store.clock(layer);
    const plan = new Map(ops.map((op) => [foundry.utils.randomID(), { ...moving(x, y)(op), t: time() }]));
    this.#commit(layer, plan);
    return [...plan.keys()];
  }

  get canPaste(): boolean {
    return !!this.#clip;
  }

  #commit(layer: string, plan: Map<string, Op>, merge?: string): void {
    const patches = [...plan].map(([id, op]) => setOp(layer, id, op));
    if (patches.length) this.host.store?.commit(patches, [], merge);
  }

  #ops(): readonly PreparedOp[] {
    return (view.selected && this.host.viewOf(view.selected)?.surface.ops) || [];
  }

  #find(ids: ReadonlySet<string>): PreparedOp[] {
    if (!ids.size) return [];
    return (this.#carried?.items ?? this.#ops()).filter((o) => ids.has(o.id));
  }

  #clamp(items: readonly PreparedOp[], by: Point): Point {
    const frame = frameAround(items);
    return frame ? keepInReach(frame, this.host.limits, this.gridSize / 4, by) : by;
  }
}

/** The resize cursor that points the way a handle goes, also when its box is turned. */
function cursorFor(grip: Grip, angle: number): string {
  if (grip.kind === "turn") return "grab";
  const direction = Math.round((Math.atan2(grip.hy, grip.hx) + angle) / (Math.PI / 4));
  return CURSORS[((direction % 4) + 4) % 4]!;
}

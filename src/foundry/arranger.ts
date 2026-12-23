import {
  enclosed, frameAround, frameOf, isEverything, keepInReach, planCopy, planMove, planShift, topmostAt,
} from "../core/arrange";
import { DELETE, setOp, type Patch } from "../core/patch";
import { isErase, type PreparedOp } from "../core/prepare";
import { boundsOf } from "../core/rect";
import { buildStack } from "../core/stack";
import { byOrder } from "../core/surface";
import type { LayerMeta, Op, Point, Rect } from "../core/types";
import type { Items } from "../tools/tool";
import { view } from "../ui/state.svelte";
import type { LayerView } from "./layer-view";
import type { PaintStore } from "./store";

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
  float: LayerView | null;
}

/** Does what the Move tool asks for: finds things on the paint layers, carries them and puts them down. */
export class Arranger implements Items {
  #carried: Carried | null = null;
  #marks: PIXI.Graphics | null = null;
  #drawn: { ids: ReadonlySet<string>; box?: Rect | undefined } = { ids: new Set() };
  #hovered: { layer: string; id: string } | null = null;
  #by: Point = { x: 0, y: 0 };

  constructor(private readonly host: ArrangerHost) {}

  open(overlay: PIXI.Container, origin: PIXI.IPointData): void {
    this.#marks = overlay.addChild(new PIXI.Graphics());
    this.#marks.position.set(origin.x, origin.y);
  }

  close(): void {
    this.#carried?.float?.destroy();
    this.#carried = this.#marks = this.#hovered = null;
    this.#drawn = { ids: new Set() };
    this.#by = { x: 0, y: 0 };
  }

  get gridSize(): number {
    return canvas.dimensions!.size;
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
    for (const row of buildStack(this.host.store?.doc.layers ?? {})) {
      if (row.kind === "fixed" || row.meta.locked || !row.meta.visible) continue;
      const hit = topmostAt(this.host.viewOf(row.id)?.surface.ops ?? [], point, reach);
      if (hit) return { layer: row.id, id: hit.id };
    }
    return null;
  }

  show(layer: string): boolean {
    const same = view.selected === layer;
    view.selected = layer;
    return same;
  }

  enclosed(area: Rect | null): string[] {
    const ops = this.#ops();
    return (area ? enclosed(ops, area) : ops.filter((o) => !isErase(o.op))).map((o) => o.id);
  }

  existing(ids: ReadonlySet<string>): ReadonlySet<string> {
    const { doc } = this.host.store ?? {};
    const layer = this.layer ?? view.selected;
    const meta = layer ? doc?.layers[layer] : undefined;
    if (!layer || !meta?.visible || meta.locked) return new Set();
    return new Set([...ids].filter((id) => doc!.ops[layer]?.[id]));
  }

  frames(ids: ReadonlySet<string>): Rect[] {
    return this.#find(ids).map(frameOf);
  }

  corner(ids: ReadonlySet<string>): Point | null {
    const spines = this.#find(ids).flatMap((o) => o.spine);
    return spines.length ? boundsOf(spines) : null;
  }

  /* ---------------------------------------- Showing ---------------------------------------- */

  outline(ids: ReadonlySet<string>, box?: Rect): void {
    this.#drawn = { ids, box };
    view.picked = ids.size;
    this.redraw();
  }

  hover(item: { layer: string; id: string } | null): void {
    if (item?.id === this.#hovered?.id) return;
    this.#hovered = item;
    this.host.setCursor(item ? "move" : "crosshair");
    this.redraw();
  }

  /** Draw the frames, at the same thickness however far the map is zoomed. */
  redraw(): void {
    const marks = this.#marks;
    if (!marks || marks.destroyed) return;
    marks.clear();
    const pixel = 1 / this.host.zoom;
    const { x: dx, y: dy } = this.#by;
    const frame = ({ x, y, w, h }: Rect, color: number, alpha: number) => {
      marks.lineStyle(3 * pixel, 0x000000, alpha * 0.6).drawRect(x, y, w, h);
      marks.lineStyle(pixel, color, alpha).drawRect(x, y, w, h);
    };
    const { ids, box } = this.#drawn;
    const hovered = this.#hovered;
    if (hovered && !ids.has(hovered.id) && !this.#carried) {
      const op = this.host.viewOf(hovered.layer)?.surface.ops.find((o) => o.id === hovered.id);
      if (op) frame(frameOf(op), 0xffffff, 0.7);
    }
    const frames = this.frames(ids);
    // Hundreds of frames tell you less than one around them all.
    const around = frames.length > 100 ? frameAround(this.#find(ids)) : null;
    for (const f of around ? [around] : frames) frame({ ...f, x: f.x + dx, y: f.y + dy }, 0xffa726, 1);
    if (box) frame(box, 0xffffff, 0.9);
  }

  /* ---------------------------------------- Carrying ---------------------------------------- */

  lift(ids: ReadonlySet<string>, { copy, whole: all }: { copy: boolean; whole: boolean }): boolean {
    const meta = this.host.editable();
    const layer = view.selected;
    const surface = layer ? this.host.viewOf(layer)?.surface : undefined;
    if (!meta || !layer || !surface) return false;
    const whole = all || (!copy && isEverything(surface.ops, ids));
    const items = whole ? [...surface.ops] : surface.ops.filter((o) => ids.has(o.id) && !isErase(o.op));
    if (!items.length) return false;

    let float: LayerView | null = null;
    if (!whole) {
      // Planning a move to nowhere gives each thing its eraser marks, so it looks in the air as it did before.
      const ops = planMove(surface.ops, ids, 0, 0, () => 0);
      items.forEach((o, i) => ops.set(o.id, { ...ops.get(o.id)!, t: i }));
      float = this.host.createFloat();
      float.sync({ ...meta, sort: meta.sort + 0.5 }, Object.fromEntries(ops), canvas.scene!.foregroundElevation as number);
    }
    this.#carried = { layer, copy, whole, items, ids: new Set(items.map((o) => o.id)), float };
    this.#hovered = null;
    this.host.redraw();
    return true;
  }

  carry(by: Point): Point {
    const carried = this.#carried;
    if (!carried) return by;
    this.#by = this.#clamp(carried.items, by);
    (carried.float ?? this.host.viewOf(carried.layer))?.offset(this.#by.x, this.#by.y);
    this.redraw();
    return this.#by;
  }

  drop(by: Point): string[] {
    const carried = this.#carried;
    const { store } = this.host;
    if (!carried || !store) return [];
    const { layer, whole, copy, float } = carried;
    const ids = this.existing(carried.ids);
    // A copy exactly on top of the original would only be a trap.
    if (!ids.size || (!by.x && !by.y)) {
      this.release();
      return [...ids];
    }

    // Someone else may have painted here in the meantime. Plan with the layer as it is now.
    const now = this.host.viewOf(layer)?.surface.ops ?? [];
    const lifted = copy || whole ? [] : carried.items.filter((o) => ids.has(o.id));
    const ops = [...now, ...lifted].sort(byOrder);
    const time = store.clock(layer);
    const plan = whole
      ? planShift(ops, by.x, by.y)
      : copy
        ? planCopy(ops, ids, by.x, by.y, time, () => foundry.utils.randomID())
        : planMove(ops, ids, by.x, by.y, time);

    // All in one go, so that nothing flickers: the layer takes the things back as the floating picture goes.
    this.#carried = null;
    this.#by = { x: 0, y: 0 };
    if (whole) this.host.viewOf(layer)?.offset(0, 0);
    this.#commit(layer, plan);
    float?.destroy();
    return [...plan.keys()];
  }

  release(): void {
    const carried = this.#carried;
    if (!carried) return;
    this.#carried = null;
    this.#by = { x: 0, y: 0 };
    if (carried.whole) this.host.viewOf(carried.layer)?.offset(0, 0);
    this.host.redraw();
    carried.float?.destroy();
  }

  /* ---------------------------------------- In one step ---------------------------------------- */

  nudge(ids: ReadonlySet<string>, by: Point): void {
    const { store } = this.host;
    const layer = view.selected;
    if (!store || !layer || !this.editable()) return;
    const { x, y } = this.#clamp(this.#find(ids), by);
    if (!x && !y) return;
    const ops = this.#ops();
    const plan = isEverything(ops, ids) ? planShift(ops, x, y) : planMove(ops, ids, x, y, store.clock(layer));
    this.#commit(layer, plan, `nudge ${layer} ${[...plan.keys()].join()}`);
  }

  duplicate(ids: ReadonlySet<string>, by: Point): string[] {
    const { store } = this.host;
    const layer = view.selected;
    if (!store || !layer || !this.editable()) return [...ids];
    const { x, y } = this.#clamp(this.#find(ids), by);
    const plan = planCopy(this.#ops(), ids, x, y, store.clock(layer), () => foundry.utils.randomID());
    this.#commit(layer, plan);
    return [...plan.keys()];
  }

  remove(ids: ReadonlySet<string>): void {
    const layer = view.selected;
    if (!layer || !this.editable()) return;
    const patches = [...this.existing(ids)].map((id): Patch => ({ path: ["ops", layer, id], value: DELETE }));
    if (patches.length) this.host.store?.commit(patches);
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

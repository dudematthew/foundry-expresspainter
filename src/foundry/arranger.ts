import { carve, holeIn } from "../core/area";
import { tidy } from "../core/tidy";
import {
  encircled, erases, enclosed, frameAround, isEverything, keepInReach, moving, paintAt, planAll, planChange, planCopy, resizing, topmostAt, turning,
  type Change,
} from "../core/arrange";
import { fitClip, isOnTop, makeClip, type Clip } from "../core/clip";
import { cornersOf, frameFor, gripsOf, isInside, type Frame, type Grip, type Resize } from "../core/frame";
import { hexOf, isPicture } from "../core/materials";
import { DELETE, setOp, type Patch } from "../core/patch";
import { apply, chained, IDENTITY, rotation, turn, stretching, translation, type Matrix } from "../core/placement";
import { isErase, prepareOp, sameOp, type PreparedOp } from "../core/prepare";
import { NOWHERE, originalOf, periodOf, travelled } from "../core/ground";
import { boundsOf, overlap } from "../core/rect";
import { lookOf, painting, type Well } from "../core/recolor";
import { buildStack } from "../core/stack";
import { byOrder } from "../core/surface";
import type { LayerMeta, Op, Paint, Point, Rect } from "../core/types";
import { cutWalls, moveWall, wallsOn, zonesOf, type CutWalls, type Wall, type Zone } from "../core/wallcut";
import type { Area, Items } from "../tools/tool";
import { options, view } from "../ui/state.svelte";
import { t } from "./constants";
import type { LayerView } from "./layer-view";
import type { DocChange } from "./scene-docs";
import type { PaintStore } from "./store";
import type { WallPlan, WallView } from "./wall-view";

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
  /** The map without the empty space around it. */
  readonly map: Rect;
  /** Is one of our tools in hand? */
  readonly active: boolean;
  /** The selected layer, or null after telling the GM why it can't be changed. */
  editable(): LayerMeta | null;
  /** The same, but makes a layer if there is none yet. */
  target(): LayerMeta | null;
  viewOf(layer: string): LayerView | undefined;
  /** A view for things being carried, which may start out beyond the edge of the map. */
  createFloat(): LayerView;
  /** Redraw the layers, leaving out what `absent` returns. */
  redraw(): void;
  setCursor(cursor: string): void;
  /** A layer as it is saved, whatever is shown of it right now. */
  prepared(layer: string): readonly PreparedOp[];
  /** Draw a dashed line around something. */
  markOut(outline: Point[] | null): void;
  snap(point: Point, halves?: boolean): Point;
  magnet(point: Point): Point;
  readonly walls: WallView;
  /** Tell the GM about walls that stay where they are, with an offer to change that. */
  offer(kind: "move" | "erase" | "layer", count: number, accept: () => void): void;
}

interface Carried {
  layer: string;
  copy: boolean;
  whole: boolean;
  /** The things as they were when picked up, for a whole layer with its eraser strokes. */
  items: PreparedOp[];
  ids: ReadonlySet<string>;
  /** The same, but only what the GM selected. */
  picked: ReadonlySet<string>;
  /** Their own picture, floating above the layer. A whole layer needs none: its own picture moves. */
  float: { view: LayerView; meta: LayerMeta; ops: ReadonlyMap<string, Op> } | null;
  /** They are a part of the picture. */
  area: Area | null;
  /** That part was just cut out of the layer, which goes into the same undo step as putting it down. */
  carved: Hole | null;
  /** The walls that go along, if any. */
  walls: CutWalls | null;
  /** Walls that are in the way but stay, because the GM doesn't work on walls right now. */
  behind: CutWalls | null;
  /** What happens to them when they are put down, and what that looks like. */
  change: Change | null;
  matrix: Matrix;
  angle: number;
}

interface Hole {
  id: string;
  op: Op;
  gone: ReadonlySet<string>;
  needed: boolean;
  /** The layer as it was, to notice if someone else paints on it in the meantime. */
  seen: Record<string, Op>;
}

/** Does what the Select tool asks for: finds things on the paint layers, carries them and puts them down. */
export class Arranger implements Items {
  #carried: Carried | null = null;
  #marks: PIXI.Graphics | null = null;
  #drawn: { ids: ReadonlySet<string>; area?: Rect | Point[] | undefined; part?: Area | null } = { ids: new Set() };
  #hovered: { layer: string; id: string } | null = null;
  #frame = 0;
  /** What was copied last. It survives a change of scene, but not a reload. */
  #clip: Clip | null = null;
  #framed: { area: Area; frame: Frame } | null = null;
  #pasted: { ids: string[]; outline: Point[]; walls: string[] } | null = null;
  /** Walls that already go with a selection. It must not pick up others on its way. */
  #held: { key: string; walls: string[]; at?: string } | null = null;
  /** Walls left behind by the last move, and how far. */
  #behind: { key: string; cut: CutWalls; matrix: Matrix } | null = null;

  constructor(private readonly host: ArrangerHost) {}

  open(overlay: PIXI.Container, origin: PIXI.IPointData): void {
    this.#marks = overlay.addChild(new PIXI.Graphics());
    this.#marks.position.set(origin.x, origin.y);
  }

  close(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#carried?.float?.view.destroy();
    this.#carried = this.#marks = this.#hovered = this.#stencil = null;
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

  /** What a layer should show while something from it is in the air. */
  shown(layer: string, ops: Record<string, Op>): Record<string, Op> {
    const carried = this.#carried;
    if (carried?.layer !== layer || carried.copy || carried.whole) return ops;
    const { carved, ids } = carried;
    const absent = carved?.gone ?? ids;
    const left = Object.fromEntries(Object.entries(ops).filter(([id]) => !absent.has(id)));
    return carved?.needed ? { ...left, [carved.id]: carved.op } : left;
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
    const paint = hit && paintAt(hit.item, point);
    // A flattened layer has only colors left.
    return hit && paint && isPicture(paint) ? this.#colorAt(hit.layer, point) : paint;
  }

  #colorAt(layer: string, { x, y }: Point): Paint | null {
    const dot = this.host.viewOf(layer)!.surface.render({ x: x - 1, y: y - 1, w: 2, h: 2 }, 0.5);
    const [red, green, blue, alpha] = dot.getContext("2d")!.getImageData(0, 0, 1, 1).data;
    return alpha! < 128 ? null : hexOf(red!, green!, blue!);
  }

  #topmost(point: Point, reach: number, locked: boolean): { layer: string; item: PreparedOp } | null {
    for (const row of buildStack(this.host.store?.doc.layers ?? {})) {
      if (row.kind === "fixed" || (row.meta.locked && !locked) || !row.meta.visible) continue;
      const item = topmostAt(this.host.viewOf(row.id)?.surface.all ?? [], point, reach);
      if (item) return { layer: row.id, item: { ...item, id: originalOf(item.id) } };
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
    if (!this.reachable()) return new Set();
    const ops = this.host.store!.doc.ops[(this.layer ?? view.selected)!];
    return new Set([...ids].filter((id) => ops?.[id]));
  }

  reachable(): boolean {
    const layer = this.layer ?? view.selected;
    const meta = layer ? this.host.store?.doc.layers[layer] : undefined;
    return !!meta?.visible && !meta.locked;
  }

  frame(ids: ReadonlySet<string>): Frame | null {
    return frameFor(this.#find(ids));
  }

  holds(ids: ReadonlySet<string>, point: Point): boolean {
    return this.#find(ids).some((item) => isInside(frameFor([item])!, point));
  }

  grip(ids: ReadonlySet<string>, point: Point): Grip | null {
    return this.#gripAt(this.frame(ids), point);
  }

  #gripAt(frame: Frame | null, point: Point): Grip | null {
    if (!frame) return null;
    const pixel = 1 / this.host.zoom;
    const near = gripsOf(frame, pixel)
      .map(({ grip, at }) => ({ grip, distance: Math.hypot(at.x - point.x, at.y - point.y) }))
      .filter(({ distance }) => distance <= GRIP_REACH * pixel)
      .sort((a, b) => a.distance - b.distance);
    return near[0]?.grip ?? null;
  }

  corner(ids: ReadonlySet<string>): Point | null {
    const spines = this.#find(ids).flatMap((o) => o.extent);
    return spines.length ? boundsOf(spines) : null;
  }

  /* ---------------------------------------- Showing ---------------------------------------- */

  outline(ids: ReadonlySet<string>, area?: Rect | Point[]): void {
    this.#drawn = { ids, area };
    if (!ids.size) this.#held = null;
    view.picked = ids.size;
    view.area = false;
    view.look = ids.size ? lookOf(this.#find(ids)) : null;
    this.redraw();
  }

  hover(item: { layer: string; id: string } | null, on?: { grip: Grip; angle: number }, inside = false): void {
    this.host.setCursor(on ? cursorFor(on.grip, on.angle) : item || inside ? "move" : "crosshair");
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
    if (this.#stencil) drawDashes(marks, this.#stencil, pixel);
    const { ids, area, part } = this.#drawn;
    if (part) {
      const matrix = this.#carried?.matrix ?? IDENTITY;
      drawDashes(marks, part.outline.map((p) => apply(matrix, p)), pixel);
      if (!this.#carried) this.#drawGrips(marks, this.frameOf(part), pixel);
      return;
    }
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
    if (area && this.#dashed) drawDashes(marks, area as Point[], pixel);
    else if (area) outline(Array.isArray(area) ? area : cornersOf({ angle: 0, box: area, margin: 0 }), 0xffffff, 0.9);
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

  lift(ids: ReadonlySet<string>, how: { copy?: boolean; whole?: boolean } = {}): boolean {
    return this.#lift(ids, how, how.whole ? this.#wallsOnLayer() : this.#wallsOf(ids));
  }

  #lift(ids: ReadonlySet<string>, { copy = false, whole: all = false }: { copy?: boolean; whole?: boolean }, cut: CutWalls | null): boolean {
    const meta = this.host.editable();
    const layer = view.selected;
    const surface = layer ? this.host.viewOf(layer)?.surface : undefined;
    if (!meta || !layer || !surface) return false;
    // Moving the layer's own picture costs nothing, but a few things deserve to be redrawn properly.
    const whole = all || (!copy && ids.size > REDRAW_LIMIT && isEverything(surface.ops, ids));
    const items = whole ? [...surface.ops] : surface.ops.filter((o) => ids.has(o.id) && !isErase(o.op));
    if (!items.length && !cut?.taken.length) return false;

    let float: Carried["float"] = null;
    if (!whole) {
      // Planning a move to nowhere gives each thing its eraser marks, so it looks in the air as it did before.
      const ops = planChange(surface.ops, ids, (op) => op, () => 0);
      items.forEach((o, i) => ops.set(o.id, { ...ops.get(o.id)!, t: i }));
      float = { view: this.host.createFloat(), meta: { ...meta, repeat: null, sort: meta.sort + 0.5 }, ops };
    }
    this.#pickUp({ layer, copy, whole, items, ids: new Set(items.map((o) => o.id)), picked: ids, float, ...this.#sorted(cut) });
    return true;
  }

  #pickUp(what: Omit<Carried, "area" | "carved" | "walls" | "behind" | "change" | "matrix" | "angle"> & Partial<Carried>): void {
    this.#carried = { area: null, carved: null, walls: null, behind: null, change: null, matrix: IDENTITY, angle: 0, ...what };
    this.#drawFloat();
    this.#hovered = null;
    this.host.redraw();
  }

  carry(by: Point): Point {
    const carried = this.#carried;
    if (!carried) return by;
    const { x, y } = this.#clamp(carried.items, by, carried.walls?.taken);
    this.#show(x || y ? moving(x, y) : null, translation(x, y));
    return { x, y };
  }

  turn(pivot: Point, angle: number): void {
    if (this.#carried) this.#carried.angle = angle;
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
    const { walls, copy } = carried;
    if (walls) this.host.walls.carry(copy ? { before: [], after: [] } : { before: walls.before, after: walls.left }, walls.taken, matrix);
    if (redraw && carried.float && carried.items.length <= REDRAW_LIMIT) {
      this.#frame ||= requestAnimationFrame(() => this.#drawFloat());
    } else if (carried.float) carried.float.view.transform(matrix);
    else this.host.viewOf(carried.layer)?.scroll(matrix);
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
    this.host.walls.preview(null);
    if (carried?.whole) this.host.viewOf(carried.layer)?.land();
    return carried;
  }

  drop(): string[] {
    const carried = this.#carried;
    const { store } = this.host;
    if (!carried || !store) return [];
    const { layer, whole, copy, change } = carried;
    if (carried.carved) return this.#dropPart(carried, carried.carved);
    const ids = this.existing(carried.ids);
    // Without a change, a copy would lie exactly on top of the original. That would only be a trap.
    if ((!ids.size && !carried.walls) || !change) {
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

    // On a layer that repeats, the copy in the middle of the map becomes the real one.
    const repeat = store.doc.layers[layer]?.repeat;
    if (whole && typeof repeat === "number") {
      const { map } = this.host;
      for (const [id, op] of plan) plan.set(id, travelled(prepareOp(id, op), NOWHERE, map, periodOf(map, repeat)));
    }

    // All in one go, so that nothing flickers: the layer takes the things back as the floating picture goes.
    this.#letGo();
    const result = copy || carried.area ? plan.keys() : carried.picked;
    this.#commit(layer, plan, undefined, this.#wallsMoved(carried, result));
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

  nudge(ids: ReadonlySet<string>, by: Point): Point {
    const walls = this.#wallsOf(ids);
    const { x, y } = this.#clamp(this.#find(ids), by, options.walls ? walls?.taken : undefined);
    if (x || y) this.#changeNow("nudge", ids, moving(x, y), translation(x, y), walls);
    return { x, y };
  }

  turnBy(ids: ReadonlySet<string>, angle: number): void {
    const frame = this.frame(ids);
    if (frame) this.#changeNow("turn", ids, turning(frame.pivot, angle), rotation(frame.pivot, angle), this.#wallsOf(ids));
  }

  /** Doing the same thing several times in a row is one undo step. */
  #changeNow(name: string, ids: ReadonlySet<string>, change: Change, matrix: Matrix, cut: CutWalls | null): void {
    const { store } = this.host;
    const layer = view.selected;
    if (!store || !layer || !this.editable()) return;
    const ops = this.#ops();
    const plan = isEverything(ops, ids) ? planAll(ops, change) : planChange(ops, ids, change, store.clock(layer));
    const docs = this.#wallsMoved({ ...this.#sorted(cut), copy: false, matrix }, ids);
    this.#commit(layer, plan, `${name} ${layer} ${[...plan.keys(), ...docs.flatMap((d) => d.after.map((w) => w._id))].join()}`, docs);
  }

  duplicate(ids: ReadonlySet<string>, by: Point): string[] {
    const { store } = this.host;
    const layer = view.selected;
    if (!store || !layer || !this.editable()) return [...ids];
    const { walls } = this.#sorted(this.#wallsOf(ids));
    const { x, y } = this.#clamp(this.#find(ids), by, walls?.taken);
    const plan = planCopy(this.#ops(), ids, moving(x, y), store.clock(layer), () => foundry.utils.randomID());
    this.#commit(layer, plan, undefined, this.#wallsMoved({ walls, behind: null, copy: true, matrix: translation(x, y) }, plan.keys()));
    return [...plan.keys()];
  }

  /** @param docs  What takes its place, as part of the same undo step. */
  remove(ids: ReadonlySet<string>, docs: DocChange[] = []): void {
    const layer = view.selected;
    if (!layer || !this.editable()) return;
    this.#erase([...this.existing(ids)].map((id): Patch => ({ path: ["ops", layer, id], value: DELETE })), this.#wallsOf(ids), docs);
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

  /** Remove paint, and the walls there too if the GM works on them. */
  #erase(patches: Patch[], cut: CutWalls | null, extra: DocChange[] = []): void {
    const { walls, behind } = this.#sorted(cut);
    const docs: DocChange[] = [...extra, ...(walls ? [{ type: "Wall" as const, before: walls.before, after: walls.left }] : [])];
    const { store } = this.host;
    if (!store || (!patches.length && !docs.length)) return;
    store.commit(patches, docs);
    if (behind) this.host.offer("erase", behind.before.length, () => store.amend([{ type: "Wall", before: behind.before, after: behind.left }]));
  }

  clip(ids: ReadonlySet<string>): Clip | null {
    const clip = makeClip(this.#ops(), ids, this.gridSize);
    return clip.ops.length ? { ...clip, ...this.#clippedWalls(this.#wallsOf(ids)) } : null;
  }

  #clippedWalls(cut: CutWalls | null): { walls?: Wall[] } {
    const { walls } = this.#sorted(cut);
    return walls ? { walls: walls.taken } : {};
  }

  /** What to paste. */
  hold(clip: Clip): void {
    this.#clip = clip;
  }

  /**
   * Paste onto the selected layer.
   * It clicks into place near the grid if it was a part of the picture, and always goes to the grid otherwise.
   * @param at  Where the middle goes, or null for the very place it was copied from.
   * @returns The ids of what was pasted, or null if there was nothing to paste or nowhere to put it.
   */
  paste(at: Point | null): string[] | null {
    const { store } = this.host;
    const layer = view.selected;
    if (!this.#clip || !store || !layer || !this.editable()) return null;
    const { ops, outline, walls: all } = fitClip(this.#clip, this.gridSize);
    const walls = options.walls ? (all ?? []) : [];
    if (!ops.length && !walls.length) return null;
    const items = ops.map((op, i) => prepareOp(String(i), op));
    const box = boundsOf(outline ?? items.flatMap((item) => item.extent));

    let by = { x: 0, y: 0 };
    if (at) {
      const free = { x: at.x - box.w / 2, y: at.y - box.h / 2 };
      const corner = outline ? this.host.magnet(free) : options.snap ? this.host.snap(free, true) : free;
      by = { x: corner.x - box.x, y: corner.y - box.y };
    }
    // Pasting twice in the same place would hide one copy under the other, so go on to the next square.
    const there = Object.values(store.doc.ops[layer] ?? {});
    const step = this.gridSize;
    for (let i = 0; i < 100 && ops[0] && isOnTop(moving(by.x, by.y)(ops[0]), there); i++) by = { x: by.x + step, y: by.y + step };

    const { x, y } = this.#clamp(items, by, walls);
    const time = store.clock(layer);
    const plan = new Map(ops.map((op) => [foundry.utils.randomID(), { ...moving(x, y)(op), t: time() }]));
    const ids = [...plan.keys()];
    const after = walls.map((wall) => ({ ...moveWall(wall, translation(x, y)), _id: foundry.utils.randomID() }));
    const wallIds = after.map(({ _id }) => _id);
    this.#held = { key: keyOf(ids), walls: wallIds };
    this.#pasted = outline ? { ids, outline: outline.map((p) => apply(translation(x, y), p)), walls: wallIds } : null;
    this.#commit(layer, plan, undefined, after.length ? [{ type: "Wall", before: [], after }] : []);
    return ids;
  }

  /* ---------------------------------------- Parts of the picture ---------------------------------------- */

  #dashed = false;

  #stencil: Point[] | null = null;

  /** Show the area that painting is limited to. */
  limit(outline: Point[] | null): void {
    if (this.#stencil === outline) return;
    this.#stencil = outline;
    this.redraw();
  }

  mark(area: Area | null, drawing?: Point[]): void {
    this.#dashed = !!drawing;
    this.#drawn = { ids: new Set(), area: drawing, part: area };
    Object.assign(view, { area: !!area, picked: 0, look: null });
    this.redraw();
  }

  frameOf(area: Area): Frame {
    if (this.#framed?.area === area) return this.#framed.frame;
    const { outline, angle, ids } = area;
    const box = boundsOf(outline.map((p) => turn(p, -angle)));
    const hole = prepareOp("", holeIn(outline, 0));
    const items = ids ? this.#find(ids) : this.#ops().filter((o) => !isErase(o.op) && erases(hole, o));
    const frame: Frame = {
      angle, box, margin: 0,
      pivot: turn({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, angle),
      even: items.some((item) => Math.abs(Math.sin(2 * (item.r - angle))) > 1e-4),
    };
    this.#framed = { area, frame };
    return frame;
  }

  gripOf(area: Area, point: Point): Grip | null {
    return this.#gripAt(this.frameOf(area), point);
  }

  #left: { from: string; to: string } | null = null;

  /** Go back to the layer that was selected before `find` went to another one. */
  goBack(): void {
    if (this.#left && view.selected === this.#left.to && this.host.store?.doc.layers[this.#left.from]) view.selected = this.#left.from;
    this.#left = null;
  }

  find(outline: Point[]): void {
    this.#left = null;
    const hole = prepareOp("", holeIn(outline, 0));
    const paints = (layer: string) =>
      this.host.viewOf(layer)?.surface.ops.some((o) => !isErase(o.op) && erases(hole, o)) ?? false;
    if (!view.selected || paints(view.selected)) return;
    for (const row of buildStack(this.host.store?.doc.layers ?? {})) {
      if (row.kind === "fixed" || row.meta.locked || !row.meta.visible || !paints(row.id)) continue;
      this.#left = { from: view.selected, to: row.id };
      view.selected = row.id;
      return;
    }
  }

  liftArea(area: Area, copy: boolean): boolean {
    const cut = this.#wallsIn(area);
    if (area.ids) {
      if (!this.#lift(area.ids, { copy }, cut)) return false;
      this.#carried!.area = area;
      return true;
    }
    const meta = this.host.editable();
    const { store } = this.host;
    const layer = view.selected;
    if (!meta || !store || !layer) return false;
    const op = holeIn(area.outline, store.clock(layer)());
    const id = foundry.utils.randomID();
    const { pieces, gone, needed } = carve(this.#ops(), prepareOp(id, op));
    if (!pieces.length && !(options.walls && cut?.taken.length)) {
      ui.notifications.info(t("Warn.NothingHere", { name: meta.name }));
      return false;
    }
    const ops = new Map(pieces.map((piece, i) => [foundry.utils.randomID(), { ...piece, t: i }]));
    this.#pickUp({
      layer, copy, area, whole: false, ids: new Set(ops.keys()), picked: new Set(ops.keys()),
      items: [...ops].map(([id, piece]) => prepareOp(id, piece)),
      float: { view: this.host.createFloat(), meta: { ...meta, repeat: null, sort: meta.sort + 0.5 }, ops },
      carved: { id, op, gone: new Set(gone), needed, seen: { ...store.doc.ops[layer] } },
      ...this.#sorted(cut),
    });
    return true;
  }

  dropArea(): Area | null {
    const { area, change, matrix, angle, copy } = this.#carried ?? {};
    const ids = this.drop();
    if (!area) return null;
    const walls = this.#heldBy(ids) ?? [];
    if (!change || (!ids.length && !walls.length)) return area;
    return this.#moved(area, ids, walls, matrix!, angle!, copy ? undefined : area);
  }

  /** Put down what was cut out of the layer: the hole, what is gone because of it, and the pieces on top. */
  #dropPart(carried: Carried, hole: Hole): string[] {
    const { layer, copy, change, area, float } = carried;
    const store = this.host.store!;
    if (!change || !this.reachable()) {
      this.release();
      return [];
    }
    let { op, gone, needed } = hole;
    let pieces: Array<[string, Op]> = [...float!.ops];
    const now = store.doc.ops[layer] ?? {};
    const same = Object.keys(now).length === Object.keys(hole.seen).length && Object.keys(now).every((id) => now[id] === hole.seen[id]);
    if (!same) {
      // Someone else has painted here in the meantime, so cut again.
      op = holeIn(area!.outline, store.clock(layer)());
      const ops = Object.entries(now).map(([id, op]) => prepareOp(id, op)).sort(byOrder);
      const fresh = carve(ops, prepareOp(hole.id, op));
      [gone, needed] = [new Set(fresh.gone), fresh.needed];
      pieces = fresh.pieces.map((piece) => [foundry.utils.randomID(), piece]);
    }
    const time = store.clock(layer);
    const patches: Patch[] = copy ? [] : [...gone].map((id) => ({ path: ["ops", layer, id], value: DELETE }));
    if (!copy && needed) patches.push(setOp(layer, hole.id, op));
    for (const [id, piece] of pieces) patches.push(setOp(layer, id, { ...change(piece), t: time() }));
    this.#letGo();
    const ids = pieces.map(([id]) => id);
    store.commit(patches, this.#wallsMoved(carried, ids));
    this.#afterMoving();
    float!.view.destroy();
    return ids;
  }

  nudgeArea(area: Area, by: Point): Area {
    if (area.ids) {
      this.#hold(area);
      const { x, y } = this.nudge(area.ids, by);
      return this.#moved(area, area.ids, area.walls ?? [], translation(x, y), 0, area);
    }
    if (!this.liftArea(area, false)) return area;
    this.carry(by);
    return this.dropArea()!;
  }

  turnArea(area: Area, angle: number): Area {
    const { pivot } = this.frameOf(area);
    if (area.ids) {
      this.#hold(area);
      this.#changeNow("turn", area.ids, turning(pivot, angle), rotation(pivot, angle), this.#wallsIn(area));
      return this.#moved(area, area.ids, area.walls ?? [], rotation(pivot, angle), angle, area);
    }
    if (!this.liftArea(area, false)) return area;
    this.turn(pivot, angle);
    return this.dropArea()!;
  }

  #moved({ outline, angle }: Area, ids: Iterable<string>, walls: Iterable<string>, matrix: Matrix, turned: number, before?: Area): Area {
    const set = new Set(ids);
    return { outline: outline.map((p) => apply(matrix, p)), angle: angle + turned, ids: set, ...this.#where(set, walls), before };
  }

  /** What tells later if an undo has moved a selection. */
  #where(ids: ReadonlySet<string>, wallIds: Iterable<string>): Pick<Area, "sample" | "walls" | "wallSample"> {
    const [id] = ids;
    const walls = new Set(wallIds);
    const [wall] = walls;
    return {
      sample: this.host.store?.doc.ops[view.selected ?? ""]?.[id ?? ""],
      walls,
      wallSample: this.host.store?.docs.walls.get(wall ?? "")?.c.join(),
    };
  }

  holdsStill({ ids, sample, walls, wallSample }: Area): boolean {
    if (!ids || !this.reachable()) return false;
    const now = this.#where(ids, walls ?? []);
    if (!sample) return !!wallSample && now.wallSample === wallSample;
    return !!now.sample && sameOp(now.sample, sample);
  }

  /** The walls that go with an area, for the methods that only know the ids of things. */
  #hold({ ids, walls }: Area): void {
    if (ids && walls?.size) this.#held = { key: keyOf(ids), walls: [...walls] };
  }

  removeArea(area: Area, docs: DocChange[] = []): void {
    const { ids, outline } = area;
    if (ids) {
      const layer = view.selected;
      if (!layer || !this.editable()) return;
      return this.#erase([...this.existing(ids)].map((id): Patch => ({ path: ["ops", layer, id], value: DELETE })), this.#wallsIn(area), docs);
    }
    const { store } = this.host;
    const layer = view.selected;
    if (!store || !layer || !this.editable()) return;
    const [id, op] = [foundry.utils.randomID(), holeIn(outline, store.clock(layer)())];
    const ops = this.#ops();
    const { gone, needed } = tidy(ops, prepareOp(id, op), 200);
    const cut = this.#wallsIn(area);
    if (!needed && !gone.length) return options.walls || docs.length ? this.#erase([], cut, docs) : undefined;
    const patches = gone.map((id): Patch => ({ path: ["ops", layer, id], value: DELETE }));
    this.#erase(needed ? [...patches, setOp(layer, id, op)] : patches, cut, docs);
  }

  clipArea(area: Area): Clip | null {
    const { ids, outline } = area;
    const walls = this.#clippedWalls(this.#wallsIn(area));
    if (ids) return { ...makeClip(this.#ops(), ids, this.gridSize), outline, ...walls };
    const { pieces } = carve(this.#ops(), prepareOp("", holeIn(outline, Number.MAX_SAFE_INTEGER)));
    if (pieces.length || walls.walls?.length) return { ops: pieces.map((op, t) => ({ ...op, t })), grid: this.gridSize, outline, ...walls };
    ui.notifications.info(t("Warn.NothingHere", { name: this.host.store?.doc.layers[view.selected ?? ""]?.name ?? "" }));
    return null;
  }

  areaAround(ids: Iterable<string> | null): Area | null {
    const list = ids && [...ids];
    const items = this.#ops().filter((o) => !isErase(o.op) && (!list || list.includes(o.id)));
    const set = list && new Set(list);
    if (set && this.#pasted?.ids.join() === list!.join()) return { outline: this.#pasted.outline, angle: 0, ids: set, ...this.#where(set, this.#pasted.walls) };
    const around = frameAround(items);
    const { limits } = this.host;
    const seen = around && (list ? around : overlap(around, limits));
    return seen && { outline: cornersOf({ angle: 0, box: seen, margin: 0 }), angle: 0, ids: set, ...(set && this.#where(set, [])) };
  }

  get canPaste(): boolean {
    return !!this.#clip;
  }

  /* ---------------------------------------- Walls ---------------------------------------- */

  /** The walls in an area, or those that already go with it. */
  #wallsIn({ ids, walls, outline }: Area): CutWalls | null {
    if (!ids) return this.#cut([{ outline }]);
    return this.#these(walls?.size ? walls : (this.#heldBy(ids) ?? []));
  }

  /** The walls on some things, or those that already go with them. */
  #wallsOf(ids: ReadonlySet<string>): CutWalls | null {
    const held = this.#heldBy(ids);
    if (held) return this.#these(held);
    // What was put down is loose. It doesn't stick to the walls it was put on.
    if (this.#drawn.part?.ids) return null;
    return this.#cut(this.#find(ids).flatMap((item) => zonesOf(item, this.gridSize / 16 + 2)));
  }

  /** The walls that go with these things, unless an undo has moved them since. */
  #heldBy(ids: Iterable<string>): string[] | null {
    const held = this.#held;
    return held?.key === keyOf(ids) && (held.at === undefined || held.at === this.#placeOf(held.key)) ? held.walls : null;
  }

  #placeOf(key: string): string {
    const op = this.host.store?.doc.ops[view.selected ?? ""]?.[key.split(",")[0]!];
    return op ? [op.dx, op.dy, op.r, op.pts].join() : "";
  }

  /** Moving a whole layer takes the walls that are on it, but doesn't cut any. */
  #wallsOnLayer(): CutWalls | null {
    const zones = this.#ops().flatMap((item) => zonesOf(item, this.gridSize / 16 + 2));
    const taken = wallsOn(this.host.store?.docs.walls.values() ?? [], zones);
    return taken.length ? { before: taken, left: [], taken } : null;
  }

  #these(ids: Iterable<string>): CutWalls | null {
    const all = this.host.store!.docs.walls;
    const taken = [...ids].flatMap((id) => all.get(id) ?? []);
    return taken.length ? { before: taken, left: [], taken } : null;
  }

  #cut(zones: Zone[]): CutWalls | null {
    const cut = cutWalls(this.host.store?.docs.walls.values() ?? [], zones, () => foundry.utils.randomID());
    return cut.before.length ? cut : null;
  }

  /** Walls either come along or stay, depending on whether the GM can see them. */
  #sorted = (cut: CutWalls | null): Pick<Carried, "walls" | "behind"> =>
    options.walls ? { walls: cut, behind: null } : { walls: null, behind: cut };

  /** The change to the walls when something is put down. The walls stay with `ids` from now on. */
  #wallsMoved({ walls, behind, copy, matrix }: Pick<Carried, "walls" | "behind" | "copy" | "matrix">, ids: Iterable<string>): DocChange[] {
    const key = keyOf(ids);
    // After an undo they are back where they were, and it starts from there.
    const last = this.#heldBy(key.split(",")) ? this.#behind : null;
    this.#behind = null;
    this.#fresh = true;
    // Moved again before the offer was taken up, so by now the walls are even further behind.
    if (last?.key === key && !copy && !options.walls) this.#behind = { ...last, matrix: chained(last.matrix, matrix) };
    else if (behind && !copy) this.#behind = { key, cut: behind, matrix };
    // From here on they are loose: they neither lose walls nor pick up others on their way.
    this.#held = { key, walls: [] };
    if (!walls) return [];
    const { before, after } = planOf(walls, copy, matrix)!;
    const moved = after.slice(copy ? 0 : walls.left.length);
    this.#held.walls = moved.map(({ _id }) => _id);
    return [{ type: "Wall", before: [...before], after: [...after] }];
  }

  #fresh = false;

  #afterMoving(): void {
    if (!this.#fresh) return;
    this.#fresh = false;
    if (this.#held) this.#held.at = this.#placeOf(this.#held.key);
    const { store } = this.host;
    const behind = this.#behind;
    if (!store || !behind) return;
    this.host.offer("move", behind.cut.before.length, () => {
      const { before, after } = planOf(behind.cut, false, behind.matrix)!;
      store.amend([{ type: "Wall", before: [...before], after: [...after] }]);
      this.#held = { key: behind.key, walls: behind.cut.taken.map(({ _id }) => _id), at: this.#placeOf(behind.key) };
      this.#behind = null;
    });
  }

  #commit(layer: string, plan: Map<string, Op>, merge?: string, docs: DocChange[] = []): void {
    const patches = [...plan].map(([id, op]) => setOp(layer, id, op));
    if (!patches.length && !docs.length) return;
    this.host.store?.commit(patches, docs, merge);
    this.#afterMoving();
  }

  #ops(): readonly PreparedOp[] {
    return (view.selected && this.host.viewOf(view.selected)?.surface.ops) || [];
  }

  #find(ids: ReadonlySet<string>): PreparedOp[] {
    if (!ids.size) return [];
    return (this.#carried?.items ?? this.#ops()).filter((o) => ids.has(o.id));
  }

  #clamp(items: readonly PreparedOp[], by: Point, walls: readonly Wall[] = []): Point {
    const frame = frameAround(items) ?? (walls.length ? boundsOf(walls.flatMap(({ c }) => [{ x: c[0], y: c[1] }, { x: c[2], y: c[3] }])) : null);
    return frame ? keepInReach(frame, this.host.limits, this.gridSize / 4, by) : by;
  }
}

const keyOf = (ids: Iterable<string>): string => [...ids].sort().join();

/** What moving or copying walls comes down to: first what stays, then what moved. */
function planOf(cut: CutWalls | null, copy: boolean, matrix: Matrix): WallPlan | null {
  if (!cut) return null;
  const moved = cut.taken.map((wall) => moveWall(wall, matrix));
  if (copy) return { before: [], after: moved.map((wall) => ({ ...wall, _id: foundry.utils.randomID() })) };
  return { before: cut.before, after: [...cut.left, ...moved] };
}

/** An outline in black and white dashes, which shows on any map. */
function drawDashes(marks: PIXI.Graphics, outline: readonly Point[], pixel: number): void {
  marks.lineStyle(pixel * 1.5, 0x000000, 0.85).drawPolygon(outline.flatMap(({ x, y }) => [x, y]));
  marks.lineStyle(pixel * 1.5, 0xffffff, 1);
  // Longer dashes on a very long outline keep this quick when zoomed in far.
  const length = outline.reduce((sum, a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    return sum + Math.hypot(b.x - a.x, b.y - a.y);
  }, 0);
  const dash = Math.max(5 * pixel, length / 3000);
  let done = 0;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const side = Math.hypot(b.x - a.x, b.y - a.y);
    const at = (d: number) => [a.x + ((b.x - a.x) * d) / side, a.y + ((b.y - a.y) * d) / side] as const;
    for (let n = Math.floor(done / (2 * dash)); n * 2 * dash < done + side; n++) {
      const [from, to] = [Math.max(0, n * 2 * dash - done), Math.min(side, (n * 2 + 1) * dash - done)];
      if (to > from) marks.moveTo(...at(from)).lineTo(...at(to));
    }
    done += side;
  });
}

/** The resize cursor that points the way a handle goes, also when its box is turned. */
function cursorFor(grip: Grip, angle: number): string {
  if (grip.kind === "turn") return "grab";
  const direction = Math.round((Math.atan2(grip.hy, grip.hx) + angle) / (Math.PI / 4));
  return CURSORS[((direction % 4) + 4) % 4]!;
}

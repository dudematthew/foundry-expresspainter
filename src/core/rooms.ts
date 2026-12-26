import { mayErase } from "./arrange";
import { holeIn, frameOf } from "./area";
import { decodePoints, encodePoints } from "./codec";
import { distinct, Lattice, outlinesOf, ringThrough } from "./lattice";
import { isPicture } from "./materials";
import { placementOf, put, rectToLocal, seenFrom, toLocal, toWorld, within, type Placement } from "./placement";
import { isErase, isFrame, isText, prepareOp, type PreparedOp } from "./prepare";
import { intersects, isDeepIn, isIn, pad } from "./rect";
import type { Op, Point, Rect, ShapeOp } from "./types";
import { edgesWithout, nearestOf } from "./wallcut";
import type { Segment } from "./walls";

/**
 * The dungeon tool: rooms and corridors that become one floor where they meet. Such a floor is stored as rectangles,
 * and its outline is whatever is left around all of them together. So joining two floors is putting their
 * rectangles on one list, and nothing has to remember what was once a room and what a corridor.
 */

export type RoomLook = Pick<ShapeOp, "fill" | "line" | "width" | "a" | "soft">;

export interface Dug {
  /** What becomes of the things on the layer. Null for those that go. */
  changes: Map<string, Op | null>;
  /** The edges of the floors involved, before and after. */
  before: Segment[];
  after: Segment[];
  /** Edges of the changed area that have nothing to do with these floors. A wall there is somebody else's. */
  others: Segment[];
}

/** Rectangles as they are stored: two opposite corners each. */
export const encodeRects = (rects: readonly Rect[]): string => encodePoints(rects.flatMap(({ x, y, w, h }) => [{ x, y }, { x: x + w, y: y + h }]));

const isUpright = (r: number): boolean => Math.abs(r / (Math.PI / 2) - Math.round(r / (Math.PI / 2))) < 1e-4;

/** The rectangle that a cut leaves, if it is one and stands upright. */
function rectOf(points: readonly Point[]): Rect | null {
  const xs = distinct(points.map((p) => p.x));
  const ys = distinct(points.map((p) => p.y));
  if (points.length !== 4 || xs.length !== 2 || ys.length !== 2) return null;
  // Every corner once, and not two of them twice.
  if (points.some((p, i) => Math.abs(p.x - points[(i + 1) % 4]!.x) > 0.6 === Math.abs(p.y - points[(i + 1) % 4]!.y) > 0.6)) return null;
  return { x: xs[0]!, y: ys[0]!, w: xs[1]! - xs[0]!, h: ys[1]! - ys[0]! };
}

/**
 * The floor of something as rectangles where it is now, or null if it can't be extended.
 * A room drawn with the rectangle tool is as good as any.
 */
export function floorOf(item: PreparedOp): Rect[] | null {
  const { op, r, cuts } = item;
  if (op.k !== "shape" || (op.shape !== "rooms" && op.shape !== "rect")) return null;
  if (isErase(op) || isText(op) || op.opening || op.soft || isPicture(op.fill) || !isUpright(r)) return null;
  const points = decodePoints(op.pts);
  let rects: Rect[] = [];
  for (let i = 1; i < points.length; i += 2) rects.push(between(points[i - 1]!, points[i]!));
  // Part of a floor that was moved is still a floor.
  for (const cut of cuts) {
    if (!isFrame(cut)) continue;
    const frame = rectOf(cut.spine);
    if (!frame) return null;
    rects = rects.flatMap((rect) => common(rect, frame) ?? []);
  }
  return rects.map((rect) => boxToWorld(rect, item));
}

function between(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

function common(a: Rect, b: Rect): Rect | null {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  const [w, h] = [Math.min(a.x + a.w, b.x + b.w) - x, Math.min(a.y + a.h, b.y + b.h) - y];
  return w > 0.6 && h > 0.6 ? { x, y, w, h } : null;
}

const boxToWorld = ({ x, y, w, h }: Rect, placement: Placement): Rect =>
  between(toWorld({ x, y }, placement), toWorld({ x: x + w, y: y + h }, placement));

/** Do two floors overlap or share a piece of an edge? A common corner isn't enough. */
const meet = (a: Rect, b: Rect): boolean => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > -0.6 && h > -0.6 && Math.max(w, h) > 1;
};

const looksLike = (op: ShapeOp, look: RoomLook): boolean =>
  (op.fill || "") === (look.fill || "") && (op.line || "") === (look.line || "") && (!look.line || op.width === look.width) && op.a === look.a;

export const edgesOf = (rects: readonly Rect[]): Segment[] =>
  outlinesOf(rects).flatMap((ring) => ring.map((p, i): Segment => {
    const q = ring[(i + 1) % ring.length]!;
    return [p.x, p.y, q.x, q.y];
  }));

/** Add rooms or corridors to a layer. They join the floors they touch, as long as those look the same. */
export function dig(ops: readonly PreparedOp[], added: readonly Rect[], look: RoomLook, id: string, t: number): Dug {
  const changes = new Map<string, Op | null>();
  const joined = ops.flatMap((item) => {
    const floor = item.op.k === "shape" && looksLike(item.op, look) ? floorOf(item) : null;
    return floor?.some((a) => added.some((b) => meet(a, b))) ? [{ item, op: item.op as ShapeOp, floor }] : [];
  });
  const [base] = joined;
  const all = [...joined.flatMap(({ floor }) => floor), ...added];
  const at = base ? placementOf(base.op) : { dx: 0, dy: 0, r: 0 };
  const pts = encodeRects(Lattice.around(all).rects.map((rect) => rectToLocal(rect, at)));

  // What was erased from these floors stays erased, except where there is new floor now.
  const hole = ringThrough(outlinesOf(added));
  const cuts = joined.flatMap(({ op }) =>
    (op.cuts ?? []).filter((cut) => !(cut.k === "shape" && cut.outside)).map((cut) => {
      const place = within(placementOf(op), placementOf(cut));
      return spare(put(cut, seenFrom(at, place)), place, hole);
    }),
  );
  const { cuts: _, opening: __, ...plain } = base?.op ?? ({ k: "shape", t } as ShapeOp);
  changes.set(base?.item.id ?? id, {
    ...plain, shape: "rooms", width: look.width, a: look.a, soft: 0, pts,
    ...(look.fill && { fill: look.fill }), ...(look.line && { line: look.line }), ...(cuts.length && { cuts }),
  });
  for (const { item } of joined.slice(1)) changes.set(item.id, null);

  if (base) spareFromErasers(ops, joined, added, changes);
  for (const { id, op } of ops) {
    // A door in the middle of a new room leads nowhere.
    if (op.k === "shape" && op.opening && isDeepIn({ x: op.dx ?? 0, y: op.dy ?? 0 }, added)) changes.set(id, null);
  }
  return { changes, before: edgesOf(joined.flatMap(({ floor }) => floor)), after: edgesOf(all), others: [] };
}

/** Fill floors in again. What falls apart becomes several floors. */
export function fillIn(ops: readonly PreparedOp[], removed: readonly Rect[], newId: () => string): Dug {
  const changes = new Map<string, Op | null>();
  const before: Segment[] = [];
  const after: Segment[] = [];
  for (const item of ops) {
    const floor = floorOf(item);
    if (!floor?.some((a) => removed.some((b) => common(a, b)))) continue;
    const parts = Lattice.around(floor, removed).parts;
    const at = placementOf(item.op);
    const cuts = item.op.cuts?.filter((cut) => !(cut.k === "shape" && cut.outside));
    const { cuts: _, ...plain } = item.op as ShapeOp;
    before.push(...edgesOf(floor));
    if (!parts.length) changes.set(item.id, null);
    parts.forEach((rects, i) => {
      after.push(...edgesOf(rects));
      changes.set(i ? newId() : item.id, {
        ...plain, shape: "rooms", pts: encodeRects(rects.map((rect) => rectToLocal(rect, at))), ...(cuts?.length && { cuts }),
      });
    });
  }
  const others = edgesWithout(edgesOf(removed), [...before, ...after]);
  for (const { id, op } of ops) {
    const at = { x: op.dx ?? 0, y: op.dy ?? 0 };
    if (op.k === "shape" && op.opening && isIn(at, removed, 2) && nearestOf(others, at) > 2) changes.set(id, null);
  }
  return { changes, before, after, others };
}

/** Make an eraser mark leave out an area. `at` is where the mark is on the map. */
const spare = <T extends Op>(mark: T, at: Placement, area: readonly Point[]): T => {
  const item = prepareOp("", put(mark, at));
  const hole = holeIn(area.map((p) => toLocal(p, at)), 0);
  return mayErase(prepareOp("", holeIn(area, 0)), item) ? { ...mark, cuts: [...(mark.cuts ?? []), hole] } : mark;
};

/**
 * A floor stays where it was among the things on its layer, so that the table in a room stays on top when the room
 * grows. But then old eraser strokes would take away new floor, so they have to leave it out. What else they erased
 * there must not come back, and gets that part of the stroke as a mark of its own.
 */
function spareFromErasers(ops: readonly PreparedOp[], joined: ReadonlyArray<{ item: PreparedOp; floor: Rect[] }>, added: readonly Rect[], changes: Map<string, Op | null>): void {
  const base = ops.indexOf(joined[0]!.item);
  ops.forEach((eraser, i) => {
    if (i < base || !isErase(eraser.op)) return;
    const fresh = [...added, ...joined.flatMap(({ item, floor }) => (ops.indexOf(item) > i ? floor : []))];
    const area = ringThrough(outlinesOf(fresh));
    if (!mayErase(eraser, prepareOp("", { ...holeIn(area, 0), erase: false }))) return;
    changes.set(eraser.id, spare(eraser.op, eraser, area));
    const part = { ...eraser.op, cuts: [...(eraser.op.cuts ?? []), frameOf(area.map((p) => toLocal(p, eraser)))] } as Op;
    const zone = fresh.map((rect) => pad(rect, 1));
    for (const item of ops.slice(0, i)) {
      if (isErase(item.op) || joined.some((j) => j.item === item) || changes.get(item.id) === null) continue;
      if (!zone.some((rect) => intersects(rect, item.bounds)) || !mayErase(eraser, item)) continue;
      const op = changes.get(item.id) ?? item.op;
      changes.set(item.id, { ...op, cuts: [...(op.cuts ?? []), put(part, seenFrom(item, eraser))] });
    }
  });
}

/** The squares under a line of squares, as it follows the pointer. */
export class Tunnel {
  readonly #seen = new Set<string>();
  readonly squares: Point[] = [];
  #at: Point;

  /** @param start  Where the pointer is, counted in squares. A tunnel of several squares has it in the middle. */
  constructor(private readonly width: number, start: Point) {
    this.#at = this.#under(start);
    this.#take();
  }

  /** Go there, square by square and never across a corner. True if that led to new ones. */
  to(point: Point): boolean {
    const before = this.squares.length;
    const { x, y } = point;
    const [mx, my] = [x - this.width / 2, y - this.width / 2];
    for (let steps = 0; steps < 10000; steps++) {
      const [dx, dy] = [mx - this.#at.x, my - this.#at.y];
      // A little beyond the edge doesn't count, or a shaky hand would leave bumps.
      const [farX, farY] = [Math.abs(dx) > SHAKY, Math.abs(dy) > SHAKY];
      if (!farX && !farY) break;
      if (farX && (!farY || Math.abs(dx) >= Math.abs(dy))) this.#at = { x: this.#at.x + Math.sign(dx), y: this.#at.y };
      else this.#at = { x: this.#at.x, y: this.#at.y + Math.sign(dy) };
      this.#take();
    }
    return this.squares.length > before;
  }

  #under({ x, y }: Point): Point {
    return { x: Math.round(x - this.width / 2), y: Math.round(y - this.width / 2) };
  }

  #take(): void {
    for (let j = 0; j < this.width; j++) {
      for (let i = 0; i < this.width; i++) {
        const [x, y] = [this.#at.x + i, this.#at.y + j];
        if (this.#seen.has(`${x},${y}`)) continue;
        this.#seen.add(`${x},${y}`);
        this.squares.push({ x, y });
      }
    }
  }
}

/** Half a square, and some more. */
const SHAKY = 0.62;

/** Where a floor differs from another version of it, or null if this can't be told. */
export function changedArea(a: PreparedOp, b: PreparedOp): Rect | null {
  const [p, q] = [a.op, b.op];
  if (p.k !== "shape" || q.k !== "shape" || p.shape !== "rooms" || q.shape !== "rooms" || p.cuts?.length || q.cuts?.length) return null;
  if (!looksLike(p, q) || p.t !== q.t || a.dx !== b.dx || a.dy !== b.dy || a.r !== b.r) return null;
  const [from, to] = [floorOf(a), floorOf(b)];
  const area = from && to && Lattice.difference(from, to);
  return area && pad(area, Math.max(a.reach, b.reach) + 1);
}

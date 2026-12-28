import { decodePoints, encodePoints } from "./codec";
import { scratchContext } from "./materials";
import {
  apply, placementOf, put, rotation, round, seenFrom, stretching, toLocal, toWorld, within, type Placement,
} from "./placement";
import { isScatter } from "./mix";
import { halfWidth, isErase, isFrame, isText, paintsOf, prepareOp, type PreparedOp } from "./prepare";
import { boundsOf, inPolygon, intersects, pad, segmentHits, union } from "./rect";
import type { Op, Paint, Point, Rect } from "./types";

/** Finding, moving, turning, resizing and copying single things on a layer. */

let probe: CanvasRenderingContext2D | undefined;

/** Is there paint of this op at a point, or within `reach` of it? */
export function covers(prepared: PreparedOp, point: Point, reach: number): boolean {
  const { op, bounds, cuts, render, lineWidth } = prepared;
  if (!contains(pad(bounds, reach), point)) return false;
  const p = toLocal(point, prepared);
  if (cuts.some((cut) => takes(cut, p))) return false;
  const path = prepared.path();
  const ctx = (probe ??= scratchContext(1, 1));
  ctx.lineCap = ctx.lineJoin = "round";
  const near = (width: number) => {
    ctx.lineWidth = width + reach * 2;
    return ctx.lineWidth > 0 && width + reach > 0 && ctx.isPointInStroke(path, p.x, p.y);
  };
  if (op.k === "stroke") return render === "stroke" ? near(lineWidth) : ctx.isPointInPath(path, p.x, p.y) || near(0);
  return (!!op.fill && (ctx.isPointInPath(path, p.x, p.y) || near(0))) || (!!op.line && near(lineWidth));
}

/** Does a cut take the paint away at this point? */
const takes = (cut: PreparedOp, p: Point): boolean =>
  cut.op.k === "shape" ? inPolygon(p, cut.spine) !== isFrame(cut) : covers(cut, p, 0);

/** Has something been cut off at this point of it? */
export function isCut(item: PreparedOp, point: Point): boolean {
  if (!item.cuts.length) return false;
  const p = toLocal(point, item);
  return item.cuts.some((cut) => takes(cut, p));
}

/** The paint you see at a point of something, which is its outline where that covers the inside. */
export function paintAt(prepared: PreparedOp, point: Point): Paint | null {
  const { op } = prepared;
  if (op.k === "stroke") return paintsOf(op)[0] ?? null;
  if (op.line && (!op.fill || covers({ ...prepared, op: { ...op, fill: "" } }, point, 0))) return op.line;
  return op.fill || null;
}

/** The topmost thing at a point. What has been erased there doesn't count. */
export function topmostAt(ops: readonly PreparedOp[], point: Point, reach: number): PreparedOp | null {
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i]!;
    if (isErase(op.op)) {
      if (covers(op, point, 0)) return null;
    } else if (covers(op, point, reach)) return op;
  }
  return null;
}

/** The rectangle around what you can see of something. */
export const frameOf = (prepared: PreparedOp): Rect => pad(boundsOf(prepared.extent), halfWidth(prepared));

export const frameAround = (ops: readonly PreparedOp[]): Rect | null =>
  ops.length ? ops.map(frameOf).reduce(union) : null;

/** Things that lie entirely inside an area, so that a box around a table doesn't pick up the floor under it. */
export const enclosed = (ops: readonly PreparedOp[], area: Rect): PreparedOp[] =>
  ops.filter((op) => {
    if (isErase(op.op)) return false;
    const frame = frameOf(op);
    return contains(area, frame) && contains(area, { x: frame.x + frame.w, y: frame.y + frame.h });
  });

/**
 * Things a loop goes around. Nobody draws a perfect loop, so it is enough to have most of a thing inside.
 * A floor that reaches far beyond the loop still stays out of it.
 */
export function encircled(ops: readonly PreparedOp[], loop: readonly Point[]): PreparedOp[] {
  const area = boundsOf(loop);
  return ops.filter((op) => {
    if (isErase(op.op) || !intersects(pad(boundsOf(op.extent), 1), area)) return false;
    const along = alongEdge(op, 32).filter((p) => !isCut(op, p));
    const points = along.length ? along : op.extent;
    return points.filter((p) => contains(area, p) && inPolygon(p, loop)).length > points.length * 0.6;
  });
}

/** Points at even distances along the line of something, whatever its own points are. */
export function alongEdge(op: PreparedOp, count: number): Point[] {
  if (isScatter(op.op)) return op.spine.filter((_, i, { length }) => length <= count || i % Math.ceil(length / count) === 0);
  const parts = segments(op).map(([a, b]) => ({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y) }));
  const total = parts.reduce((sum, { length }) => sum + length, 0);
  if (!total) return [op.spine[0]!];
  const points: Point[] = [];
  let passed = 0;
  for (const { a, b, length } of parts) {
    while (points.length < count && ((points.length + 0.5) / count) * total <= passed + length) {
      const t = (((points.length + 0.5) / count) * total - passed) / length;
      points.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
    passed += length;
  }
  return points;
}

/** Does an eraser stroke take anything off this op? */
export const erases = (eraser: PreparedOp, target: PreparedOp): boolean =>
  comesNear(eraser, target, halfWidth(eraser) + halfWidth(target));

/** Could it, at the widest that either of them can get? Rather yes than no. */
export const mayErase = (eraser: PreparedOp, target: PreparedOp): boolean =>
  comesNear(eraser, target, eraser.reach + target.reach);

function comesNear(eraser: PreparedOp, target: PreparedOp, distance: number): boolean {
  if (!intersects(eraser.bounds, target.bounds)) return false;
  if (eraser.op.k === "shape" && target.spine.some((p) => inPolygon(p, eraser.spine))) return true;
  const zone = pad(boundsOf(target.spine), distance);
  // Most of a long stroke is usually nowhere near.
  const near = segments(eraser).filter(([a, b]) => segmentHits(a, b, zone));
  if (!near.length) return false;
  const filled = target.op.k === "shape" && !!target.op.fill;
  if (filled && eraser.spine.some((p) => inPolygon(p, target.spine))) return true;
  const rims = segments(target);
  return near.some(([a, b]) => {
    const reached = pad(boundsOf([a, b]), distance);
    return rims.some(([c, d]) => segmentHits(c, d, reached) && gap(a, b, c, d) < distance);
  });
}

/** Something done to a thing: moving, turning or resizing it. Always gives a new op. */
export type Change = <T extends Op>(op: T) => T;

export const moving =
  (x: number, y: number): Change =>
  (op) => {
    const { dx, dy, r } = placementOf(op);
    return put(op, { dx: dx + x, dy: dy + y, r });
  };

export const turning =
  (center: Point, angle: number): Change =>
  (op) => {
    const at = placementOf(op);
    const { x, y } = apply(rotation(center, angle), { x: at.dx, y: at.dy });
    return put(op, { dx: x, dy: y, r: at.r + angle });
  };

/**
 * Resizing changes the geometry itself and leaves the placement alone. So a floor that gets bigger shows more
 * slabs instead of bigger ones, still lined up with the grid, and an outline keeps its width. Freehand lines do
 * scale, or a small tree would turn into a blob. Rectangles and ellipses can only be stretched along their own
 * axes, see `Frame.even`.
 */
export const resizing =
  (anchor: Point, sx: number, sy: number, angle: number): Change =>
  (op) => {
    const matrix = stretching(anchor, sx, sy, angle);
    const thickness = Math.sqrt(sx * sy);
    const grow = <S extends Op>(op: S, from: Placement, to: Placement): S => {
      const pts = encodePoints(decodePoints(op.pts).map((p) => toLocal(apply(matrix, toWorld(p, from)), to)));
      // An eraser stroke can have been cut too, if it was made within a selection.
      const cuts = op.cuts?.map((cut) => put(grow(cut, within(from, placementOf(cut)), to), { dx: 0, dy: 0, r: 0 }));
      return {
        ...op, pts, ...(cuts && { cuts }),
        ...(op.k === "stroke" && { size: round(op.size * thickness, 100) }),
        ...(isText(op) && { width: round(op.width * thickness, 100) }),
      };
    };
    const at = placementOf(op);
    return grow(op, at, at);
  };

/**
 * Work out what a change to some things does to their layer.
 *
 * An eraser stroke removes paint from everything drawn before it, wherever that is. So a thing that moves takes
 * along the marks made on it, and comes to the top if it would otherwise end up under an old eraser stroke and
 * vanish. In all other cases the order of things stays as it was.
 */
export function planChange(
  ops: readonly PreparedOp[],
  ids: ReadonlySet<string>,
  change: Change,
  nextTime: () => number,
): Map<string, Op> {
  const changed = pickUp(ops, ids).map(({ item, op, later }) => {
    const next = change(op);
    const there = later.length ? prepareOp(item.id, next) : null;
    return { id: item.id, op: next, hidden: !!there && later.some((eraser) => erases(eraser, there)) };
  });
  const raise = changed.some((c) => c.hidden);
  return new Map(changed.map(({ id, op }) => [id, raise ? { ...op, t: nextTime() } : op]));
}

/** Copies come out on top, in the same order as the originals. */
export function planCopy(
  ops: readonly PreparedOp[],
  ids: ReadonlySet<string>,
  change: Change,
  nextTime: () => number,
  newId: () => string,
): Map<string, Op> {
  return new Map(pickUp(ops, ids).map(({ op }) => [newId(), { ...change(op), t: nextTime() }]));
}

/** The chosen things on their own, bottom to top, with the eraser marks on them. */
export const copiesOf = (ops: readonly PreparedOp[], ids: ReadonlySet<string>): Op[] => pickUp(ops, ids).map(({ op }) => op);

/** Is this all there is? Then its eraser strokes can simply come along, with nothing left to look after. */
export const isEverything = (ops: readonly PreparedOp[], ids: ReadonlySet<string>): boolean =>
  ops.every((o) => ids.has(o.id) || isErase(o.op));

/** Change everything on a layer, eraser strokes included. The order stays as it is. */
export const planAll = (ops: readonly PreparedOp[], change: Change): Map<string, Op> =>
  new Map(ops.map(({ id, op }) => [id, change(op)]));

/** Keep at least a corner of something in reach, so nothing can be lost beyond the edge of the map. */
export function keepInReach(frame: Rect, limits: Rect, margin: number, by: Point): Point {
  const clamp = (v: number, min: number, max: number) => (min > max ? v : Math.min(Math.max(v, min), max));
  return {
    x: clamp(by.x, limits.x + margin - frame.x - frame.w, limits.x + limits.w - margin - frame.x),
    y: clamp(by.y, limits.y + margin - frame.y - frame.h, limits.y + limits.h - margin - frame.y),
  };
}

/** The chosen things with the eraser marks on them turned into cuts, and the eraser strokes that came later. */
const pickUp = (ops: readonly PreparedOp[], ids: ReadonlySet<string>) =>
  ops.flatMap((item, index) => (ids.has(item.id) && !isErase(item.op) ? [{ item, ...withMarks(ops, index) }] : []));

/** One thing with the eraser marks on it turned into cuts. */
export function withMarks(ops: readonly PreparedOp[], index: number): { op: Op; later: PreparedOp[] } {
  const item = ops[index]!;
  const later = ops.slice(index + 1).filter((o) => isErase(o.op));
  const marks = later.filter((eraser) => erases(eraser, item)).map((eraser) => put(eraser.op, seenFrom(item, eraser)));
  return { op: marks.length ? { ...item.op, cuts: [...(item.op.cuts ?? []), ...marks] } : item.op, later };
}

export const contains = (r: Rect, p: Point): boolean =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

function segments({ op, spine, closed }: PreparedOp): Array<[Point, Point]> {
  if (spine.length === 1 || isScatter(op)) return spine.map((p) => [p, p]);
  const list = spine.slice(1).map((p, i): [Point, Point] => [spine[i]!, p]);
  if (closed) list.push([spine.at(-1)!, spine[0]!]);
  return list;
}

/** The distance between two segments, zero when they cross. */
function gap(a: Point, b: Point, c: Point, d: Point): number {
  const side = (p: Point, q: Point, r: Point) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0;
  return Math.min(toSegment(a, c, d), toSegment(b, c, d), toSegment(c, a, b), toSegment(d, a, b));
}

function toSegment(p: Point, a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = dx * dx + dy * dy;
  const t = length ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

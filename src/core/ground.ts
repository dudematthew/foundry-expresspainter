import { apply, chained, put, rotation, translation, type Matrix } from "./placement";
import type { PreparedOp } from "./prepare";
import { boundsOf, intersects } from "./rect";
import type { Op, Point, Rect } from "./types";

/**
 * Ground that moves under the tokens. A layer that repeats is like wallpaper: whatever is on it is also there one
 * map further in every direction. It is saved only once, and the copies are only ever drawn.
 */

/** How far apart the copies are, sideways and down. Both are turned once the ground was turned. */
export interface Period {
  u: Point;
  v: Point;
  angle: number;
  /** The size of the map. */
  w: number;
  h: number;
}

export const periodOf = ({ w, h }: Rect, angle: number): Period => {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { u: { x: w * cos, y: w * sin }, v: { x: -h * sin, y: h * cos }, angle, w, h };
};

/** A vector counted in periods. */
const inPeriods = ({ x, y }: Point, { angle, w, h }: Period): Point => {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { x: (x * cos + y * sin) / w, y: (y * cos - x * sin) / h };
};

const steps = ({ u, v }: Period, i: number, j: number): Point => ({ x: i * u.x + j * v.x + 0, y: i * u.y + j * v.y + 0 });

const middleOf = ({ x, y, w, h }: Rect): Point => ({ x: x + w / 2, y: y + h / 2 });
const cornersOf = ({ x, y, w, h }: Rect): Point[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

/** Where the copies of something are that reach into an area, as steps in both directions. It itself isn't among them. */
export function copiesIn(bounds: Rect, area: Rect, period: Period): Array<{ key: string; by: Point }> {
  // The way from any point of it to any point of the area.
  const ways = cornersOf({ x: area.x - bounds.x - bounds.w, y: area.y - bounds.y - bounds.h, w: area.w + bounds.w, h: area.h + bounds.h });
  const range = boundsOf(ways.map((way) => inPeriods(way, period)));
  const found: Array<{ key: string; by: Point }> = [];
  for (let j = Math.ceil(range.y); j <= range.y + range.h; j++) {
    for (let i = Math.ceil(range.x); i <= range.x + range.w; i++) {
      const by = steps(period, i, j);
      const there = { ...bounds, x: bounds.x + by.x, y: bounds.y + by.y };
      if ((i || j) && intersects(there, area)) found.push({ key: `${i},${j}`, by });
    }
  }
  return found;
}

/** What stands between the id of something and the step to its copy. No real id has it. */
const MARK = "~";
export const isCopy = (id: string): boolean => id.includes(MARK);
/** What something is a copy of, or itself. */
export const originalOf = (id: string): string => id.split(MARK)[0]!;

/** The same thing somewhere else, without working it out again. */
export function copyOf(item: PreparedOp, key: string, { x, y }: Point): PreparedOp {
  const move = (p: Point): Point => ({ ...p, x: p.x + x, y: p.y + y });
  const spine = item.spine.map(move);
  const [dx, dy] = [item.dx + x, item.dy + y];
  return {
    ...item, id: `${item.id}${MARK}${key}`, op: { ...item.op, dx, dy }, dx, dy, spine,
    extent: item.extent === item.spine ? spine : item.extent.map(move),
    bounds: { ...item.bounds, x: item.bounds.x + x, y: item.bounds.y + y },
  };
}

/** How the ground moved since someone took hold of it: first turned around a point, then moved. */
export interface Trip {
  x: number;
  y: number;
  angle: number;
  pivot: Point;
}

export const NOWHERE: Trip = { x: 0, y: 0, angle: 0, pivot: { x: 0, y: 0 } };
export const matrixOf = ({ x, y, angle, pivot }: Trip): Matrix => (angle ? chained(rotation(pivot, angle), translation(x, y)) : translation(x, y));

/** Part of the way from one place to another. */
export const between = (from: Trip, to: Trip, share: number): Trip => {
  const mix = (a: number, b: number) => a + (b - a) * share;
  return { x: mix(from.x, to.x), y: mix(from.y, to.y), angle: mix(from.angle, to.angle), pivot: to.pivot };
};

export const isNear = (a: Trip, b: Trip): boolean => Math.hypot(a.x - b.x, a.y - b.y) < 0.5 && Math.abs(a.angle - b.angle) < 1e-3;

/**
 * Something after a trip. If it repeats, the copy that ends up nearest to the middle of the map becomes the real one.
 * So it can be selected and changed where it is seen, however far the ground has come.
 */
export function travelled(item: PreparedOp, trip: Trip, map: Rect, period: Period | null): Op {
  const matrix = matrixOf(trip);
  const place = apply(matrix, { x: item.dx, y: item.dy });
  const placed = { dx: place.x, dy: place.y, r: item.r + trip.angle };
  if (period) {
    const [goal, now] = [middleOf(map), apply(matrix, middleOf(item.bounds))];
    const away = inPeriods({ x: goal.x - now.x, y: goal.y - now.y }, period);
    const by = steps(period, Math.round(away.x), Math.round(away.y));
    placed.dx += by.x;
    placed.dy += by.y;
  }
  return put(item.op, placed);
}

/** The area that is seen through a window once what is behind it was moved, as it was before that. */
export function windowBehind(area: Rect, [a, b, c, d, e, f]: Matrix): Rect {
  const det = a * d - b * c;
  return boundsOf(cornersOf(area).map(({ x, y }) => ({ x: (d * (x - e) - c * (y - f)) / det, y: (a * (y - f) - b * (x - e)) / det })));
}

/** How much a texture has to be stretched along a side so that it fits a whole number of times. */
export const fitting = (length: number, texture: number): number => length / Math.max(1, Math.round(length / texture)) / texture;

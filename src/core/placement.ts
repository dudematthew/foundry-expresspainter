import type { Op, Point, Rect } from "./types";
import { boundsOf } from "./rect";

/** Where something is, compared with where it was drawn: first turned around the origin by `r`, then moved. */
export interface Placement {
  dx: number;
  dy: number;
  /** Radians, clockwise on screen. */
  r: number;
}

/** A 2D transform in the order canvas and PIXI use: x' = ax + cy + e, y' = bx + dy + f. */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export const apply = ([a, b, c, d, e, f]: Matrix, p: Point): Point => ({
  ...p,
  x: a * p.x + c * p.y + e,
  y: b * p.x + d * p.y + f,
});

/** First one change, then another. */
export const chained = ([a, b, c, d, e, f]: Matrix, [p, q, r, s, t, u]: Matrix): Matrix => [
  p * a + r * b, q * a + s * b, p * c + r * d, q * c + s * d, p * e + r * f + t, q * e + s * f + u,
];

export const translation = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];

export function rotation(center: Point, angle: number): Matrix {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [cos, sin, -sin, cos, center.x - cos * center.x + sin * center.y, center.y - sin * center.x - cos * center.y];
}

/** Stretch along axes that are themselves turned by `angle`, keeping `anchor` where it is. */
export function stretching(anchor: Point, sx: number, sy: number, angle: number): Matrix {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const a = cos * cos * sx + sin * sin * sy;
  const b = cos * sin * (sx - sy);
  const d = sin * sin * sx + cos * cos * sy;
  return [a, b, b, d, anchor.x - a * anchor.x - b * anchor.y, anchor.y - b * anchor.x - d * anchor.y];
}

export function turn(p: Point, r: number): Point {
  if (!r) return p;
  const [cos, sin] = [Math.cos(r), Math.sin(r)];
  return { ...p, x: cos * p.x - sin * p.y, y: sin * p.x + cos * p.y };
}

export function toWorld(p: Point, { dx, dy, r }: Placement): Point {
  const turned = turn(p, r);
  return { ...turned, x: turned.x + dx, y: turned.y + dy };
}

export const toLocal = (p: Point, { dx, dy, r }: Placement): Point => turn({ ...p, x: p.x - dx, y: p.y - dy }, -r);

/** An upright rectangle around another one, as seen from something that was moved and turned. */
export const rectToLocal = ({ x, y, w, h }: Rect, placement: Placement): Rect =>
  boundsOf([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }].map((p) => toLocal(p, placement)));

export const placementOf = ({ dx = 0, dy = 0, r = 0 }: Op): Placement => ({ dx, dy, r });

/** The placement of something inside something else, seen from outside. */
export const within = (outer: Placement, inner: Placement): Placement => {
  const { x, y } = toWorld({ x: inner.dx, y: inner.dy }, outer);
  return { dx: x, dy: y, r: outer.r + inner.r };
};

/** The other way round: something outside, seen from inside. */
export const seenFrom = (outer: Placement, placement: Placement): Placement => {
  const { x, y } = toLocal({ x: placement.dx, y: placement.dy }, outer);
  return { dx: x, dy: y, r: placement.r - outer.r };
};

/** Rounded far below what anyone can see, so that small errors don't pile up and saved data stays short. */
export function put<T extends Op>(op: T, { dx, dy, r }: Placement): T {
  const full = Math.PI * 2;
  const angle = r - full * Math.round(r / full);
  return { ...op, dx: round(dx, 100), dy: round(dy, 100), r: round(angle, 1e6) };
}

export const round = (v: number, steps: number): number => Math.round(v * steps) / steps || 0;

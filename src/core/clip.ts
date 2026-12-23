import { copiesOf, frameAround } from "./arrange";
import { decodePoints, encodePoints } from "./codec";
import { placementOf, put, round } from "./placement";
import { prepareOp, type PreparedOp } from "./prepare";
import { boundsOf } from "./rect";
import type { Op, Point, Rect } from "./types";

/** A few things on their own, ready to be put anywhere: on another layer, or in a scene with another grid. */
export interface Clip {
  /** Bottom to top, each with its own eraser marks and in the place it was copied from. */
  ops: Op[];
  /** The size of a grid square where it comes from. */
  grid: number;
  /** The selection it was copied with, if that was a part of the picture. */
  outline?: Point[];
}

export function makeClip(ops: readonly PreparedOp[], ids: ReadonlySet<string>, grid: number): Clip {
  // The order in the list is what counts, so the times are only there to be valid.
  return { ops: copiesOf(ops, ids).map((op, t) => ({ ...op, t })), grid };
}

/**
 * The things in a clip, as large in squares as they were where they come from. Everything grows with the grid,
 * outlines too, just as the built-in textures do. So this isn't the same as resizing them.
 */
export function fitClip(clip: Clip, toGrid: number): Clip {
  const scale = toGrid / clip.grid;
  if (scale === 1) return clip;
  const outline = clip.outline?.map(({ x, y }) => ({ x: x * scale, y: y * scale }));
  return { ops: clip.ops.map((op) => scaled(op, scale)), grid: toGrid, ...(outline && { outline }) };
}

function scaled<T extends Op>(op: T, scale: number): T {
  const { dx, dy, r } = placementOf(op);
  const pts = encodePoints(decodePoints(op.pts).map((p) => ({ ...p, x: p.x * scale, y: p.y * scale })));
  const thickness = op.k === "stroke" ? { size: round(op.size * scale, 100) } : { width: round(op.width * scale, 100) };
  const cuts = op.cuts?.map((cut) => scaled(cut, scale));
  return put({ ...op, pts, ...thickness, ...(cuts && { cuts }) }, { dx: dx * scale, dy: dy * scale, r });
}

/** How much room a clip takes, and where. */
export const clipBox = ({ ops, outline }: Clip): Rect =>
  boundsOf(outline ?? cornersOf(frameAround(ops.map((op, i) => prepareOp(String(i), op)))!));

const cornersOf = ({ x, y, w, h }: Rect): Point[] => [{ x, y }, { x: x + w, y: y + h }];

/** Would this be hidden exactly on top of something that is already there? */
export function isOnTop(op: Op, ops: Iterable<Op>): boolean {
  const { dx, dy, r } = placementOf(op);
  for (const other of ops) {
    const at = placementOf(other);
    if (other.pts === op.pts && at.dx === dx && at.dy === dy && at.r === r && other.k === op.k) return true;
  }
  return false;
}

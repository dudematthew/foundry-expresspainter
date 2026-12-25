import { alongEdge, covers, isCut, mayErase } from "./arrange";
import { scratchContext } from "./materials";
import { isErase, isText, type PreparedOp } from "./prepare";
import { drawOp } from "./rasterize";
import { boundsOf, inPolygon } from "./rect";
import type { Point } from "./types";

/**
 * Clearing up after the eraser. An eraser stroke hides paint but doesn't remove it, so without this a layer that
 * was drawn over and erased many times would keep all of it, and the memory for its picture too.
 */

export interface Tidied {
  /** Things that are completely erased by now, and older eraser strokes that have nothing left to erase. */
  gone: string[];
  /** Does the new eraser stroke itself still have something to erase? */
  needed: boolean;
}

/** Anything fainter than this, out of 255, can't be seen. */
const VISIBLE = 6;
/** Pixels to look at in one go, and at most for one thing. */
const TILE = 512;
const MOST = 4e6;

/**
 * Work out what a new eraser stroke makes superfluous. In case of doubt, things stay.
 * @param ops       The layer without the new stroke, bottom to top.
 * @param patience  Milliseconds after which the rest is left as it is, so that lifting the pen never stutters.
 */
export function tidy(ops: readonly PreparedOp[], eraser: PreparedOp, patience = 80, erased = isErased): Tidied {
  const deadline = performance.now() + patience;
  const gone = new Set<string>();
  const all = [...ops, eraser];
  all.forEach((op, i) => {
    if (isErase(op.op) || !mayErase(eraser, op) || performance.now() > deadline) return;
    if (erased(op, all.slice(i + 1).filter((o) => isErase(o.op) && mayErase(o, op)))) gone.add(op.id);
  });

  // An eraser stroke only matters to what was drawn before it.
  const below: PreparedOp[] = [];
  for (const op of all) {
    if (!isErase(op.op)) {
      if (!gone.has(op.id)) below.push(op);
    } else if (!below.some((o) => mayErase(op, o))) gone.add(op.id);
  }
  return { gone: [...gone].filter((id) => id !== eraser.id), needed: !gone.has(eraser.id) };
}

let paper: CanvasRenderingContext2D | undefined;

/** Is nothing to be seen of something under these eraser strokes? */
export function isErased(item: PreparedOp, erasers: readonly PreparedOp[]): boolean {
  // Most things are only touched, and a few points are enough to tell.
  if (!isText(item.op) && samples(item).some((p) => !isCut(item, p) && !erasers.some((eraser) => covers(eraser, p, 0)))) return false;

  // Then draw it in solid black and look. Its real paint could be a texture that hasn't loaded yet.
  const { x, y, w, h } = item.bounds;
  const scale = Math.min(1, Math.sqrt(MOST / (w * h)));
  const ink = { flat: true, style: (paint: string) => (paint.startsWith("font:") ? paint.slice(5) : "#000000") };
  const solid = { ...item, op: { ...item.op, a: 1, erase: false } };
  const ctx = (paper ??= scratchContext(TILE, TILE, { willReadFrequently: true }));
  for (let top = 0; top < h * scale; top += TILE) {
    for (let left = 0; left < w * scale; left += TILE) {
      const [width, height] = [Math.min(TILE, Math.ceil(w * scale - left)), Math.min(TILE, Math.ceil(h * scale - top))];
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, TILE, TILE);
      ctx.setTransform(scale, 0, 0, scale, -x * scale - left, -y * scale - top);
      drawOp(ctx, solid, ink);
      for (const eraser of erasers) drawOp(ctx, eraser, ink);
      const { data } = ctx.getImageData(0, 0, width, height);
      for (let i = 3; i < data.length; i += 4) if (data[i]! > VISIBLE) return false;
    }
  }
  return true;
}

/** Points along the line of something and, if it is filled, across the inside. */
function samples(item: PreparedOp): Point[] {
  const points = alongEdge(item, 24);
  if (item.op.k !== "shape" || !item.op.fill) return points;
  const { x, y, w, h } = boundsOf(item.spine);
  for (let i = 1; i < 36; i++) {
    const p = { x: x + (w * ((i % 6) + 0.5)) / 6, y: y + (h * (Math.floor(i / 6) + 0.5)) / 6 };
    if (inPolygon(p, item.spine)) points.push(p);
  }
  return points;
}

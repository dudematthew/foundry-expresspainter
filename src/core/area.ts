import { mayErase, withMarks } from "./arrange";
import { encodePoints } from "./codec";
import { put, seenFrom } from "./placement";
import { isErase, prepareOp, type PreparedOp } from "./prepare";
import { inPolygon, segmentHits } from "./rect";
import { isErased, tidy } from "./tidy";
import type { Op, Point, ShapeOp } from "./types";

/**
 * Taking paint out of an area, straight through whatever it was drawn with. To the GM a layer is a picture, so
 * strokes and shapes are divided here without anyone having to know that they exist.
 */

export interface Carved {
  /** What was in the area, bottom to top and in its old place. */
  pieces: Op[];
  /** Things of which nothing is left on the layer. */
  gone: string[];
  /** Is there anything left for the hole itself to hide? */
  needed: boolean;
}

/** An eraser stroke in the shape of an area. */
export const holeIn = (outline: readonly Point[], t: number): ShapeOp => ({
  k: "shape", shape: "polygon", erase: true, fill: "#000000", width: 0, a: 1, soft: 0, t, pts: encodePoints(outline.map(({ x, y }) => ({ x, y }))),
});

/** @param ops  A layer, bottom to top. */
export function carve(ops: readonly PreparedOp[], hole: PreparedOp, patience = 200, erased = isErased): Carved {
  const deadline = performance.now() + patience;
  const near = (o: PreparedOp) => !isErase(o.op) && mayErase(hole, o);
  const inside = new Set(ops.filter((o) => near(o) && isInside(o, hole.spine)).map((o) => o.id));
  const rest = tidy(ops.filter((o) => !inside.has(o.id)), hole, patience, erased);
  const gone = new Set([...inside, ...rest.gone]);

  const pieces: Op[] = [];
  ops.forEach((item, i) => {
    if (!near(item)) return;
    const { op } = withMarks(ops, i);
    // Something that goes completely needs no edge cut on it.
    if (gone.has(item.id)) return void pieces.push(op);
    const edge: Op = put({ ...(hole.op as ShapeOp), t: 0, outside: true }, seenFrom(item, hole));
    const piece: Op = { ...op, cuts: [...(op.cuts ?? []), edge] };
    if (performance.now() > deadline || !erased(prepareOp(item.id, piece), [])) pieces.push(piece);
  });
  return { pieces, gone: [...gone], needed: rest.needed };
}

/** Is all of something within an outline? */
function isInside({ bounds }: PreparedOp, outline: readonly Point[]): boolean {
  return (
    inPolygon({ x: bounds.x, y: bounds.y }, outline) &&
    !outline.some((p, i) => segmentHits(p, outline[(i + 1) % outline.length]!, bounds))
  );
}

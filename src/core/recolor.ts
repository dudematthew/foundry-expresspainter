import type { Change } from "./arrange";
import { isPicture } from "./materials";
import { isScatter, isThing, type ScatterOp } from "./mix";
import type { PreparedOp } from "./prepare";
import type { Op, Paint } from "./types";

/** The two paints a thing can have. What was drawn with a brush or as a single line has only the second. */
export type Well = "fill" | "line";

/** What a selection is painted with: a paint, null where there is none, or "mixed". */
export interface Look {
  /** Can any of it have a fill? */
  fillable: boolean;
  fill: Paint | "mixed" | null;
  line: Paint | "mixed" | null;
  /** Is anything left to see of something if this paint goes? */
  fillCanGo: boolean;
  lineCanGo: boolean;
}

const isFillable = (op: Op): boolean => op.k === "shape" && op.shape !== "line" && !isPicture(op.fill);

/** Stamps have many paints, and trees and stones aren't one color together. But only trees are. */
function paintOfAll({ mix }: ScatterOp): Paint | null {
  const [first] = mix;
  return first && isThing(first) && mix.every((piece) => isThing(piece) && piece.thing === first.thing) ? first.paint : null;
}

export function paintIn(op: Op, well: Well): Paint | null {
  if (isScatter(op)) return well === "line" ? paintOfAll(op) : null;
  if (op.k === "stroke") return well === "line" ? op.paint : null;
  return op[well] || null;
}

export function lookOf(all: readonly PreparedOp[]): Look | null {
  const items = all.filter(({ op }) => (isScatter(op) ? paintOfAll(op) : op.k === "stroke") || (op.k === "shape" && !isPicture(op.fill)));
  if (!items.length) return null;
  const common = (paints: Array<Paint | null>): Paint | "mixed" | null => {
    const [first = null] = paints;
    return paints.every((p) => p === first) ? first : "mixed";
  };
  const shapes = items.map(({ op }) => op).filter(isFillable);
  const both = shapes.some((op) => paintIn(op, "fill") && paintIn(op, "line"));
  return {
    fillable: shapes.length > 0,
    fill: common(shapes.map((op) => paintIn(op, "fill"))),
    line: common(items.map(({ op }) => paintIn(op, "line"))),
    fillCanGo: both,
    lineCanGo: both,
  };
}

/** Give things another paint, or with null none. Nothing loses its last paint, since that would make it vanish. */
export const painting =
  (well: Well, paint: Paint | null): Change =>
  (op) => {
    if (op.k === "shape" && isPicture(op.fill)) return op;
    if (isScatter(op)) return well === "line" && paint && paintOfAll(op) ? { ...op, mix: op.mix.map((piece) => ({ ...piece, paint })) } : op;
    if (op.k === "stroke") return well === "line" && paint && !op.erase ? { ...op, paint } : op;
    if (!isFillable(op)) return well === "line" && paint ? { ...op, line: paint } : op;
    const other = paintIn(op, well === "fill" ? "line" : "fill");
    return paint || other ? { ...op, [well]: paint ?? "" } : op;
  };

import { describe, expect, it } from "vitest";
import { moving, turning } from "../src/core/arrange";
import { fitClip, isOnTop, makeClip } from "../src/core/clip";
import { encodePoints } from "../src/core/codec";
import { prepareOp, type PreparedOp } from "../src/core/prepare";
import type { Op, ShapeOp, StrokeOp } from "../src/core/types";

const stroke = (id: string, t: number, points: number[][], more: Partial<StrokeOp> = {}): PreparedOp =>
  prepareOp(id, {
    k: "stroke", brush: "marker", paint: "#000000", size: 10, a: 1, soft: 0, smooth: 0, t,
    pts: encodePoints(points.map(([x, y]) => ({ x: x!, y: y! }))), ...more,
  });
const table = (more: Partial<ShapeOp> = {}): PreparedOp =>
  prepareOp("table", {
    k: "shape", shape: "rect", fill: "mat:planks", line: "#000000", width: 8, a: 1, soft: 0, t: 5,
    pts: encodePoints([{ x: 100, y: 100 }, { x: 300, y: 200 }]), ...more,
  });

describe("clips", () => {
  it("keep the order, leave the rest and take eraser marks along", () => {
    const ops = [stroke("floor", 1, [[0, 0], [900, 0]]), table(), stroke("cup", 6, [[150, 150]]), stroke("e", 7, [[290, 100], [310, 100]], { erase: true })];
    const clip = makeClip(ops, new Set(["cup", "table"]), 100);
    expect(clip.ops.map((op) => op.k)).toEqual(["shape", "stroke"]);
    expect(clip.ops[0]!.cuts).toHaveLength(1);
    expect(clip.ops[1]!.cuts).toBeUndefined();
  });

  it("are unchanged on the same grid", () => {
    const clip = makeClip([table()], new Set(["table"]), 100);
    expect(fitClip(clip, 100)).toBe(clip);
  });

  it("cover as many squares on another grid, with everything in proportion", () => {
    const moved = moving(100, 0)(turning({ x: 200, y: 150 }, 0.5)(table().op));
    const cut = stroke("e", 7, [[290, 100], [310, 100]], { erase: true }).op as StrokeOp;
    const before = prepareOp("a", { ...moved, cuts: [cut] } as Op);
    const [op] = fitClip({ ops: [before.op], grid: 100 }, 50).ops;
    const after = prepareOp("b", op!);
    before.spine.forEach((p, i) => {
      expect(after.spine[i]!.x).toBeCloseTo(p.x / 2, 0);
      expect(after.spine[i]!.y).toBeCloseTo(p.y / 2, 0);
    });
    expect(op).toMatchObject({ width: 4, r: before.r });
    expect(op!.cuts![0]).toMatchObject({ size: 5 });
  });

  it("survive being saved as JSON, as a stamp will be", () => {
    const clip = makeClip([table()], new Set(["table"]), 100);
    expect(JSON.parse(JSON.stringify(clip))).toEqual(clip);
  });

  it("notice an exact double", () => {
    const { op } = table();
    expect(isOnTop({ ...op, t: 99 }, [op])).toBe(true);
    expect(isOnTop(moving(1, 0)(op), [op])).toBe(false);
  });
});

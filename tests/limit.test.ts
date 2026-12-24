import { describe, expect, it } from "vitest";
import { confine, runsInside } from "../src/core/area";
import { resizing } from "../src/core/arrange";
import { decodePoints, encodePoints } from "../src/core/codec";
import { painted, timeAt } from "../src/core/fill";
import { prepareOp } from "../src/core/prepare";
import { filesIn, packStamps, unpackStamps, withFiles } from "../src/core/stampfile";
import type { ShapeOp, StrokeOp } from "../src/core/types";

const stroke = (points: number[][], extra: Partial<StrokeOp> = {}): StrokeOp => ({
  k: "stroke", brush: "marker", paint: "#aa0000", size: 10, smooth: 0, a: 1, soft: 0, t: 1,
  pts: encodePoints(points.map(([x, y]) => ({ x: x!, y: y! }))), ...extra,
});
const square = (x: number, y: number, side: number) => [{ x, y }, { x: x + side, y }, { x: x + side, y: y + side }, { x, y: y + side }];
const seen = () => false;

describe("painting only inside an area", () => {
  it("leaves alone what is inside anyway", () => {
    const op = stroke([[50, 50], [60, 60]]);
    expect(confine(op, square(0, 0, 200), seen)).toBe(op);
  });

  it("cuts off the rest, also for the eraser", () => {
    for (const erase of [false, true]) {
      const op = confine(stroke([[-100, 50], [300, 50]], { erase }), square(0, 0, 100), seen)!;
      expect(op.cuts).toHaveLength(1);
      const { bounds } = prepareOp("a", op);
      expect(bounds.x).toBeGreaterThanOrEqual(-2);
      expect(bounds.x + bounds.w).toBeLessThanOrEqual(102);
    }
  });

  it("drops what is completely outside", () => {
    expect(confine(stroke([[500, 500], [600, 500]]), square(0, 0, 100), () => true)).toBeNull();
  });

  it("puts the cut where it belongs on something that was moved", () => {
    const op = confine(stroke([[0, 0], [100, 0]], { dx: 50, dy: 20 }), square(100, 0, 40), seen)!;
    expect(op.cuts![0]).toMatchObject({ dx: -50, dy: -20 });
  });

  it("finds the parts of a line that are inside", () => {
    const runs = runsInside([{ x: -50, y: 10 }, { x: 250, y: 10 }, { x: 250, y: 50 }, { x: -50, y: 50 }], square(0, 0, 100), 5);
    expect(runs).toHaveLength(2);
    for (const run of runs) expect(run.every((p) => p.x >= 0 && p.x <= 100)).toBe(true);
  });

  it("resizes the cuts of a cut along with everything else", () => {
    const mark = stroke([[0, 50], [100, 50]], { erase: true, dx: 10, cuts: [{ ...stroke([[20, 0], [20, 100]], { erase: true }), dx: 5 }] });
    const next = resizing({ x: 0, y: 0 }, 2, 2, 0)(stroke([[0, 0], [100, 100]], { cuts: [mark] }));
    const xs = (op: StrokeOp) => decodePoints(op.pts).map((p) => p.x + (op.dx ?? 0));
    expect(xs(next.cuts![0] as StrokeOp)).toEqual([20, 220]);
    // 20 + 5 of its own and 10 of the mark, twice as far.
    expect(xs(next.cuts![0]!.cuts![0] as StrokeOp)).toEqual([70, 70]);
  });
});

describe("the bucket", () => {
  const items = (...times: number[]) => times.map((t) => prepareOp(String(t), stroke([[0, 0], [1, 1]], { t })));

  it("finds a time between two things", () => {
    expect(timeAt(items(10, 20), 1)).toBe(15);
    expect(timeAt(items(10, 20), 0)).toBeLessThan(10);
    expect(timeAt(items(10, 20), 2)).toBe(Infinity);
    // No room between the first two, so it goes on top of the second.
    expect(timeAt(items(10, 10 + 2 ** -49, 30), 1)).toBeCloseTo(20);
  });

  it("repaints only what had the old paint", () => {
    const shape: ShapeOp = { k: "shape", shape: "rect", fill: "a", line: "b", width: 1, a: 1, soft: 0, t: 1, pts: "" };
    expect(painted(shape, "a", "c")).toMatchObject({ fill: "c", line: "b" });
    expect(painted(shape, "b", "c")).toMatchObject({ fill: "a", line: "c" });
  });
});

describe("stamps as a file", () => {
  const op = stroke([[0, 0], [50, 50]], { paint: "img:worlds/a/x.webp" });
  const stamp = { name: "Table", thumb: "data:image/webp;base64,AAAA", clip: { grid: 100, ops: [op] } };

  it("survives the trip", () => {
    const files = { "worlds/a/x.webp": "data:image/webp;base64,BBBB" };
    expect(unpackStamps(JSON.stringify(packStamps([stamp], files)))).toEqual({ stamps: [stamp], files });
  });

  it("knows its pictures and can give them another place", () => {
    expect(filesIn(op)).toEqual(["worlds/a/x.webp"]);
    expect(filesIn({ ...op, paint: "mat:grass" })).toEqual([]);
    expect(withFiles(op, new Map([["worlds/a/x.webp", "worlds/b/y.webp"]])).paint).toBe("img:worlds/b/y.webp");
  });

  it("turns away anything else", () => {
    const pack = (change: object) => JSON.stringify(packStamps([{ ...stamp, ...change }], {}));
    for (const text of ["", "[]", "{}", pack({ name: 3 }), pack({ clip: { grid: 0, ops: [op] } }), pack({ clip: { grid: 9, ops: [{ ...op, size: "x" }] } }), pack({ clip: { grid: 9, ops: [] } })]) {
      expect(unpackStamps(text)).toBeNull();
    }
    expect(unpackStamps(pack({ thumb: "https://example.com/x.png" }))!.stamps[0]!.thumb).toBe("");
  });
});

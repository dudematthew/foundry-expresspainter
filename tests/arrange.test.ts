import { describe, expect, it } from "vitest";
import { enclosed, erases, keepInReach, planCopy, planMove, planShift } from "../src/core/arrange";
import { PatchQueue, setOp } from "../src/core/patch";
import { sameOp, shifted, type PreparedOp } from "../src/core/prepare";
import { boundsOf, pad } from "../src/core/rect";
import type { Op, Point } from "../src/core/types";

/** A prepared op without the drawing part, which needs a browser. */
function make(id: string, t: number, spine: Point[], more: Partial<Op> & { size?: number; erase?: boolean } = {}): PreparedOp {
  const op = { k: "stroke", brush: "marker", paint: "#000000", size: 10, a: 1, soft: 0, smooth: 0, pts: id, t, ...more } as Op;
  const reach = (op.k === "stroke" ? op.size : op.width) * 0.75 + 1;
  const closed = op.k === "shape";
  const drawn = { id, op, spine, closed, reach, bounds: pad(boundsOf(spine), reach), blur: 0, render: "stroke", lineWidth: 10 };
  return shifted({ ...drawn, dx: 0, dy: 0, cuts: [] } as unknown as PreparedOp, op.dx ?? 0, op.dy ?? 0);
}
const line = (id: string, t: number, x0: number, y0: number, x1: number, y1: number, more = {}) =>
  make(id, t, [{ x: x0, y: y0 }, { x: x1, y: y1 }], more);
const square = (id: string, t: number, x: number, y: number, s: number) =>
  make(id, t, [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }], {
    k: "shape", shape: "rect", fill: "#ffffff", width: 0,
  } as Partial<Op>);
const clock = (from = 1000) => () => from++;

describe("what an eraser touches", () => {
  const table = square("table", 1, 100, 100, 100);
  it("marks inside a filled shape", () => expect(erases(line("e", 2, 140, 140, 160, 160, { erase: true }), table)).toBe(true));
  it("a stroke straight across with no point inside", () => expect(erases(line("e", 2, 0, 150, 300, 150, { erase: true }), table)).toBe(true));
  it("not a near miss", () => expect(erases(line("e", 2, 100, 90, 200, 90, { erase: true }), table)).toBe(false));
  it("not a stroke that only shares the bounding box", () =>
    expect(erases(line("e", 2, 100, 0, 200, 100, { erase: true }), line("l", 1, 0, 0, 100, 100))).toBe(false));
});

describe("moving", () => {
  it("keeps the order when no eraser is involved", () => {
    const plan = planMove([square("rug", 1, 0, 0, 100), square("table", 2, 10, 10, 20)], new Set(["rug"]), 50, 0, clock());
    expect(plan.get("rug")).toMatchObject({ t: 1, dx: 50, dy: 0 });
  });
  it("takes eraser marks along and leaves the eraser stroke for the rest", () => {
    const ops = [square("floor", 1, 0, 0, 500), square("table", 2, 100, 100, 100), line("e", 3, 100, 100, 120, 120, { erase: true })];
    const plan = planMove(ops, new Set(["table"]), 300, 0, clock());
    expect([...plan.keys()]).toEqual(["table"]);
    expect(plan.get("table")!.cuts).toHaveLength(1);
    expect(plan.get("table")!.t).toBe(2);
  });
  it("comes to the top rather than vanish under an old eraser stroke", () => {
    const ops = [square("a", 1, 0, 0, 50), square("b", 2, 0, 60, 50), line("e", 3, 300, 0, 400, 100, { erase: true, size: 80 })];
    const plan = planMove(ops, new Set(["a", "b"]), 320, 20, clock());
    expect(plan.get("a")!.t).toBe(1000);
    expect(plan.get("b")!.t).toBe(1001);
    expect(plan.get("a")!.cuts).toBeUndefined();
  });
  it("cuts are kept relative to where it was drawn, however often it moves", () => {
    const table = { ...square("table", 2, 100, 100, 100), ...{} };
    const once = planMove([table], new Set(["table"]), 300, 40, clock()).get("table")!;
    const there = make("table", 2, table.spine, once as Partial<Op>);
    const plan = planMove([there, line("e", 3, 400, 140, 420, 160, { erase: true })], new Set(["table"]), 7, 7, clock());
    expect(plan.get("table")).toMatchObject({ dx: 307, dy: 47 });
    expect(plan.get("table")!.cuts![0]).toMatchObject({ dx: -300, dy: -40 });
  });
  it("moves a whole layer with its eraser strokes, in the same order", () => {
    const plan = planShift([square("a", 1, 0, 0, 50), line("e", 2, 0, 0, 9, 9, { erase: true })], 5, 6);
    expect([...plan.values()].map((o) => [o.t, o.dx, o.dy])).toEqual([[1, 5, 6], [2, 5, 6]]);
  });
  it("there and back again is no change at all", () => {
    const a = square("a", 1, 0, 0, 50);
    const there = make("a", 1, a.spine, planShift([a], 33.33, -12.1).get("a") as Partial<Op>);
    expect(sameOp(planShift([there], -33.33, 12.1).get("a")!, a.op)).toBe(true);
  });
  it("copies are new, on top and in order", () => {
    let n = 0;
    const plan = planCopy([square("a", 1, 0, 0, 5), square("b", 2, 0, 0, 5)], new Set(["b", "a"]), 1, 1, clock(), () => `n${n++}`);
    expect([...plan].map(([id, op]) => [id, op.pts, op.t])).toEqual([["n0", "a", 1000], ["n1", "b", 1001]]);
  });
  it("never leaves the map", () => {
    const map = { x: 0, y: 0, w: 1000, h: 1000 };
    expect(keepInReach({ x: 100, y: 100, w: 50, h: 50 }, map, 25, { x: 5000, y: -5000 })).toEqual({ x: 875, y: -125 });
    expect(keepInReach({ x: 100, y: 100, w: 50, h: 50 }, map, 25, { x: 10, y: 10 })).toEqual({ x: 10, y: 10 });
  });
});

it("a box picks up what is inside it, not the floor it is on", () =>
  expect(enclosed([square("floor", 1, 0, 0, 500), square("table", 2, 100, 100, 50)], { x: 80, y: 80, w: 100, h: 100 }).map((o) => o.id)).toEqual(["table"]));

it("undoing the first move tells the server to forget the position", () => {
  const queue = new PatchQueue();
  queue.push(setOp("l", "a", square("a", 1, 0, 0, 5).op));
  expect(Object.values(queue.shift("f")!)[0]).toMatchObject({ dx: 0, dy: 0, cuts: [] });
});

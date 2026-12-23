import { describe, expect, it } from "vitest";
import {
  encircled, enclosed, erases, keepInReach, moving, planAll, planChange, planCopy, resizing, turning, type Change,
} from "../src/core/arrange";
import { encodePoints } from "../src/core/codec";
import { frameFor, gripsOf, heldBy, resizeTo } from "../src/core/frame";
import { PatchQueue, setOp } from "../src/core/patch";
import { prepareOp, sameOp, type PreparedOp } from "../src/core/prepare";
import { boundsOf } from "../src/core/rect";
import type { Op, Point, ShapeOp, StrokeOp } from "../src/core/types";

const SQUARE = Math.PI / 2;
const line = (id: string, t: number, x0: number, y0: number, x1: number, y1: number, more: Partial<StrokeOp> = {}): PreparedOp =>
  prepareOp(id, {
    k: "stroke", brush: "marker", paint: "#000000", size: 10, a: 1, soft: 0, smooth: 0, t,
    pts: encodePoints([{ x: x0, y: y0 }, { x: x1, y: y1 }]), ...more,
  });
const room = (id: string, t: number, x: number, y: number, w: number, h = w, more: Partial<ShapeOp> = {}): PreparedOp =>
  prepareOp(id, {
    k: "shape", shape: "rect", fill: "#ffffff", width: 0, a: 1, soft: 0, t,
    pts: encodePoints([{ x, y }, { x: x + w, y: y + h }]), ...more,
  });
const after = (item: PreparedOp, ...changes: Change[]) => prepareOp(item.id, changes.reduce((op, change) => change(op), item.op));
const clock = (from = 1000) => () => from++;
const erase = { erase: true };
const near = (a: Point, x: number, y: number) => {
  expect(a.x).toBeCloseTo(x, 0);
  expect(a.y).toBeCloseTo(y, 0);
};

describe("what an eraser touches", () => {
  const table = room("table", 1, 100, 100, 100);
  it("marks inside a filled shape", () => expect(erases(line("e", 2, 140, 140, 160, 160, erase), table)).toBe(true));
  it("a stroke straight across with no point inside", () => expect(erases(line("e", 2, 0, 150, 300, 150, erase), table)).toBe(true));
  it("not a near miss", () => expect(erases(line("e", 2, 100, 90, 200, 90, erase), table)).toBe(false));
  it("not a stroke that only shares the bounding box", () =>
    expect(erases(line("e", 2, 100, 0, 200, 100, erase), line("l", 1, 0, 0, 100, 100))).toBe(false));
});

describe("moving", () => {
  it("keeps the order when no eraser is involved", () => {
    const plan = planChange([room("rug", 1, 0, 0, 100), room("table", 2, 10, 10, 20)], new Set(["rug"]), moving(50, 0), clock());
    expect(plan.get("rug")).toMatchObject({ t: 1, dx: 50, dy: 0 });
  });
  it("takes eraser marks along and leaves the eraser stroke for the rest", () => {
    const ops = [room("floor", 1, 0, 0, 500), room("table", 2, 100, 100, 100), line("e", 3, 100, 100, 120, 120, erase)];
    const plan = planChange(ops, new Set(["table"]), moving(300, 0), clock());
    expect([...plan.keys()]).toEqual(["table"]);
    expect(plan.get("table")!.cuts).toHaveLength(1);
    expect(plan.get("table")!.t).toBe(2);
  });
  it("comes to the top rather than vanish under an old eraser stroke", () => {
    const ops = [room("a", 1, 0, 0, 50), room("b", 2, 0, 60, 50), line("e", 3, 300, 0, 400, 100, { erase: true, size: 80 })];
    const plan = planChange(ops, new Set(["a", "b"]), moving(320, 20), clock());
    expect(plan.get("a")!.t).toBe(1000);
    expect(plan.get("b")!.t).toBe(1001);
    expect(plan.get("a")!.cuts).toBeUndefined();
  });
  it("moves a whole layer with its eraser strokes, in the same order", () => {
    const plan = planAll([room("a", 1, 0, 0, 50), line("e", 2, 0, 0, 9, 9, erase)], moving(5, 6));
    expect([...plan.values()].map((o) => [o.t, o.dx, o.dy])).toEqual([[1, 5, 6], [2, 5, 6]]);
  });
  it("copies are new, on top and in order", () => {
    let n = 0;
    const plan = planCopy([room("a", 1, 0, 0, 5), room("b", 2, 9, 0, 5)], new Set(["b", "a"]), moving(1, 1), clock(), () => `n${n++}`);
    expect([...plan].map(([id, op]) => [id, op.t])).toEqual([["n0", 1000], ["n1", 1001]]);
  });
  it("never leaves the map", () => {
    const map = { x: 0, y: 0, w: 1000, h: 1000 };
    expect(keepInReach({ x: 100, y: 100, w: 50, h: 50 }, map, 25, { x: 5000, y: -5000 })).toEqual({ x: 875, y: -125 });
    expect(keepInReach({ x: 100, y: 100, w: 50, h: 50 }, map, 25, { x: 10, y: 10 })).toEqual({ x: 10, y: 10 });
  });
});

describe("turning", () => {
  const table = room("table", 1, 100, 100, 200, 100);
  const pivot = { x: 200, y: 150 };
  it("a quarter turn swaps the sides", () => {
    const { x, y, w, h } = boundsOf(after(table, turning(pivot, SQUARE)).spine);
    expect([x, y, w, h].map(Math.round)).toEqual([150, 50, 100, 200]);
  });
  it("24 steps all the way round is no change at all", () => {
    const steps = Array.from({ length: 24 }, () => turning(pivot, Math.PI / 12));
    const { op } = after(table, ...steps);
    expect(Math.abs(op.r ?? 0)).toBeLessThan(1e-4);
    near(prepareOp("x", op).spine[0]!, 100, 100);
  });
  it("many small turns and moves don't drift", () => {
    let item = table;
    for (let i = 0; i < 500; i++) item = after(item, turning(frameFor([item])!.pivot, 0.123), moving(3, -2), moving(-3, 2));
    near(frameFor([item])!.pivot, 200, 150);
  });
  it("eraser marks turn with the thing they are on", () => {
    const mark = line("e", 2, 100, 100, 120, 100, erase);
    const op = planChange([table, mark], new Set(["table"]), turning(pivot, SQUARE), clock()).get("table")!;
    // Its top-left corner is now at the top right, and the mark is still on it.
    const turned = prepareOp("table", op);
    near(turned.spine[0]!, 250, 50);
    expect(op.cuts![0]).toMatchObject({ dx: 0, dy: 0, r: 0 });
  });
  it("marks made on something already turned end up in the right place", () => {
    const turned = after(table, turning(pivot, 1));
    const mark = line("e", 2, 190, 140, 210, 160, erase);
    const op = planChange([turned, mark], new Set(["table"]), moving(0, 0), clock()).get("table")!;
    // Seen from outside, the mark must not have moved.
    const back = prepareOp("cut", { ...op.cuts![0]!, dx: 0, dy: 0, r: 0 });
    const at = prepareOp("cut", op.cuts![0]!);
    const outside = at.spine.map((p) => {
      const [cos, sin] = [Math.cos(op.r!), Math.sin(op.r!)];
      return { x: cos * p.x - sin * p.y + op.dx!, y: sin * p.x + cos * p.y + op.dy! };
    });
    near(outside[0]!, 190, 140);
    near(outside[1]!, 210, 160);
    expect(back.spine).toHaveLength(2);
  });
});

describe("resizing", () => {
  const table = room("table", 1, 100, 100, 200, 100, { line: "#000000", width: 10 });
  it("keeps the far corner, the outline and the placement of the texture", () => {
    const { op, spine } = after(table, resizing({ x: 100, y: 100 }, 2, 3, 0));
    near(spine[0]!, 100, 100);
    near(spine[2]!, 500, 400);
    expect(op).toMatchObject({ width: 10 });
    expect([op.dx ?? 0, op.dy ?? 0, op.r ?? 0]).toEqual([0, 0, 0]);
  });
  it("freehand lines get thicker along with their size", () =>
    expect(after(line("l", 1, 0, 0, 10, 10), resizing({ x: 0, y: 0 }, 3, 3, 0)).op).toMatchObject({ size: 30 }));
  it("something turned is stretched along its own sides and stays a rectangle", () => {
    const turned = after(table, turning({ x: 200, y: 150 }, 0.5));
    const frame = frameFor([turned])!;
    const right = heldBy(frame, { hx: 1, hy: 0 });
    const to = { x: right.x + 100 * Math.cos(0.5), y: right.y + 100 * Math.sin(0.5) };
    const { anchor, sx, sy } = resizeTo(frame, { hx: 1, hy: 0 }, to, false, 1e5);
    expect(sx).toBeCloseTo(1.5);
    expect(sy).toBe(1);
    const { box } = frameFor([after(turned, resizing(anchor, sx, sy, frame.angle))])!;
    expect(box.w).toBeCloseTo(300, 0);
    expect(box.h).toBeCloseTo(100, 0);
  });
  it("works on something turned by a square, together with something straight", () => {
    const upright = after(table, turning({ x: 200, y: 150 }, SQUARE));
    expect(frameFor([upright, room("b", 2, 0, 0, 10)])!.even).toBe(false);
    const { x, y, w, h } = boundsOf(after(upright, resizing({ x: 150, y: 50 }, 2, 1, 0)).spine);
    expect([x, y, w, h].map(Math.round)).toEqual([150, 50, 200, 200]);
  });
  it("things askew in a group only grow evenly", () => {
    const frame = frameFor([after(table, turning({ x: 200, y: 150 }, 0.5)), room("b", 2, 0, 0, 50)])!;
    expect(frame.even).toBe(true);
    expect(gripsOf(frame, 1).filter(({ grip }) => grip.kind === "resize")).toHaveLength(4);
    const { sx, sy } = resizeTo(frame, { hx: 1, hy: 1 }, { x: 2000, y: 300 }, false, 1e5);
    expect(sx).toBe(sy);
  });
  it("never turns inside out", () => {
    const { sx, sy } = resizeTo(frameFor([table])!, { hx: 1, hy: 1 }, { x: -900, y: -900 }, false, 1e5);
    expect(sx).toBeGreaterThan(0);
    expect(sy).toBeGreaterThan(0);
  });
  it("a straight line can be made longer but has no height to stretch", () => {
    const grips = gripsOf(frameFor([line("l", 1, 0, 50, 300, 50)])!, 1).map(({ grip }) => grip);
    expect(grips).toEqual([{ kind: "turn" }, { kind: "resize", hx: -1, hy: 0 }, { kind: "resize", hx: 1, hy: 0 }]);
  });
  it("eraser marks grow along", () => {
    const op = planChange([table, line("e", 2, 200, 100, 300, 100, erase)], new Set(["table"]), resizing({ x: 100, y: 100 }, 2, 2, 0), clock()).get("table")!;
    const cut = prepareOp("cut", op.cuts![0]!);
    near(cut.spine[0]!, 300, 100);
    near(cut.spine[1]!, 500, 100);
    expect((op.cuts![0] as StrokeOp).size).toBe(20);
  });
});

it("a box picks up what is inside it, not the floor it is on", () =>
  expect(enclosed([room("floor", 1, 0, 0, 500), room("table", 2, 100, 100, 50)], { x: 80, y: 80, w: 100, h: 100 }).map((o) => o.id)).toEqual(["table"]));

it("undoing the first change tells the server to forget the placement", () => {
  const queue = new PatchQueue();
  const { op } = room("a", 1, 0, 0, 5);
  queue.push(setOp("l", "a", op));
  const saved = Object.values(queue.shift("f")!)[0] as Op;
  expect(saved).toMatchObject({ dx: 0, dy: 0, r: 0, cuts: [] });
  expect(sameOp(saved, op)).toBe(true);
});

describe("the lasso", () => {
  const loop = [{ x: 90, y: 90 }, { x: 320, y: 95 }, { x: 310, y: 230 }, { x: 80, y: 210 }];
  const take = (...ops: PreparedOp[]) => encircled(ops, loop).map((o) => o.id);
  it("takes what is inside, not the floor under it", () =>
    expect(take(room("floor", 1, 0, 0, 800), room("table", 2, 100, 100, 200, 100), line("e", 3, 120, 120, 150, 150, erase))).toEqual(["table"]));
  it("forgives a loop that clips a corner", () => expect(take(room("table", 1, 100, 100, 230, 100))).toEqual(["table"]));
  it("leaves what is mostly outside", () => expect(take(room("rug", 1, 250, 100, 300, 100))).toEqual([]));
  it("judges by length, not by the number of points", () => {
    const points = [...Array.from({ length: 50 }, (_, i) => ({ x: 100 + i, y: 100 })), { x: 900, y: 100 }];
    const { op } = line("l", 1, 0, 0, 1, 1);
    expect(take(prepareOp("l", { ...op, pts: encodePoints(points) }))).toEqual([]);
  });
  it("a dot is in or out", () => expect(take(line("in", 1, 150, 150, 150, 150), line("out", 2, 10, 10, 10, 10))).toEqual(["in"]));
});

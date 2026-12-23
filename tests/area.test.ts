import { describe, expect, it } from "vitest";
import { carve, holeIn } from "../src/core/area";
import { encodePoints } from "../src/core/codec";
import { frameFor } from "../src/core/frame";
import { prepareOp, touches, type PreparedOp } from "../src/core/prepare";
import { inPolygon } from "../src/core/rect";
import type { Op, ShapeOp, StrokeOp } from "../src/core/types";

const box = (x: number, y: number, w: number, h = w) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
const line = (id: string, t: number, x0: number, y0: number, x1: number, y1: number, more: Partial<StrokeOp> = {}) =>
  prepareOp(id, {
    k: "stroke", brush: "marker", paint: "#000000", size: 10, a: 1, soft: 0, smooth: 0, t,
    pts: encodePoints([{ x: x0, y: y0 }, { x: x1, y: y1 }]), ...more,
  });
const floor = (id: string, t: number, x: number, y: number, w: number, more: Partial<ShapeOp> = {}) =>
  prepareOp(id, { k: "shape", shape: "rect", fill: "#ffffff", width: 0, a: 1, soft: 0, t, pts: encodePoints([{ x, y }, { x: x + w, y: y + w }]), ...more });
const hole = (x: number, y: number, w: number) => prepareOp("hole", holeIn(box(x, y, w), 1000));
/** Whether something is erased is a question of pixels, which the browser tests look at. Here nothing ever is. */
const never = () => false;
const piece = (op: Op): PreparedOp => prepareOp("piece", op);

describe("cutting an area out of a layer", () => {
  it("divides a floor and leaves the rest of it alone", () => {
    const { pieces, gone, needed } = carve([floor("f", 1, 0, 0, 1000)], hole(100, 100, 200), 200, never);
    expect(gone).toEqual([]);
    expect(needed).toBe(true);
    expect(piece(pieces[0]!).bounds).toEqual({ x: 99, y: 99, w: 202, h: 202 });
    expect(frameFor([piece(pieces[0]!)])!.box).toEqual({ x: 100, y: 100, w: 200, h: 200 });
  });
  it("takes a whole thing without cutting it, and needs no hole then", () => {
    const table = floor("table", 1, 150, 150, 50);
    const { pieces, gone, needed } = carve([table], hole(100, 100, 200), 200, never);
    expect(pieces).toEqual([table.op]);
    expect([gone, needed]).toEqual([["table"], false]);
  });
  it("leaves out what is elsewhere", () =>
    expect(carve([floor("f", 1, 500, 500, 50)], hole(100, 100, 200), 200, never)).toEqual({ pieces: [], gone: [], needed: false }));
  it("keeps the order, and eraser marks go along", () => {
    const ops = [floor("f", 1, 0, 0, 1000), line("e", 2, 0, 200, 1000, 200, { erase: true }), line("l", 3, 0, 150, 1000, 150)];
    const { pieces } = carve(ops, hole(100, 100, 200), 200, never);
    expect(pieces.map((p) => [p.k, p.cuts!.length])).toEqual([["shape", 2], ["stroke", 1]]);
  });
  it("cuts something that was moved and turned in the right place", () => {
    const { pieces } = carve([floor("f", 1, 0, 0, 1000, { dx: 1000, dy: 0, r: Math.PI / 2 })], hole(200, 200, 100), 200, never);
    const { bounds } = piece(pieces[0]!);
    expect(bounds.x).toBeCloseTo(199, 0);
    expect(bounds.y).toBeCloseTo(199, 0);
    expect(bounds.w).toBeCloseTo(102, 0);
  });
  it("a piece only claims the canvas where it is", () => {
    const [op] = carve([floor("f", 1, 0, 0, 4000)], hole(100, 100, 200), 200, never).pieces;
    expect(touches(piece(op!), { x: 120, y: 120, w: 20, h: 20 })).toBe(true);
    expect(touches(piece(op!), { x: 1000, y: 1000, w: 500, h: 500 })).toBe(false);
  });
  it("a piece can be cut again", () => {
    const [first] = carve([floor("f", 1, 0, 0, 1000)], hole(100, 100, 200), 200, never).pieces;
    const { pieces } = carve([piece(first!)], hole(200, 200, 500), 200, never);
    expect(piece(pieces[0]!).bounds).toEqual({ x: 199, y: 199, w: 102, h: 102 });
  });
});

it("an outline that goes around twice is still inside", () => {
  const twice = [...box(0, 0, 100), ...box(10, 10, 80)];
  expect(inPolygon({ x: 50, y: 50 }, twice)).toBe(true);
  expect(inPolygon({ x: 150, y: 50 }, twice)).toBe(false);
});

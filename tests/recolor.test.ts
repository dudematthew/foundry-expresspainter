import { describe, expect, it } from "vitest";
import { encodePoints } from "../src/core/codec";
import { PatchQueue, setOp } from "../src/core/patch";
import { prepareOp, sameOp } from "../src/core/prepare";
import { lookOf, painting } from "../src/core/recolor";
import type { Op, ShapeOp } from "../src/core/types";

const pts = encodePoints([{ x: 0, y: 0 }, { x: 100, y: 100 }]);
const shape = (more: Partial<ShapeOp>): Op => ({ k: "shape", shape: "rect", width: 8, a: 1, soft: 0, t: 1, pts, ...more });
const stroke: Op = { k: "stroke", brush: "ink", paint: "#111111", size: 5, smooth: 0, a: 1, soft: 0, t: 2, pts };
const look = (...ops: Op[]) => lookOf(ops.map((op, i) => prepareOp(String(i), op)));

describe("what a selection looks like", () => {
  it("of one shape", () =>
    expect(look(shape({ fill: "mat:grass", line: "#000000" }))).toEqual({ fillable: true, fill: "mat:grass", line: "#000000", fillCanGo: true, lineCanGo: true }));
  it("of a shape with only a fill, which has to keep it", () =>
    expect(look(shape({ fill: "mat:grass", line: "" }))).toMatchObject({ line: null, fillCanGo: false }));
  it("of different things", () =>
    expect(look(shape({ fill: "mat:grass", line: "#000000" }), stroke)).toMatchObject({ fill: "mat:grass", line: "mixed" }));
  it("of lines and strokes, which can't be filled", () =>
    expect(look(stroke, shape({ shape: "line", line: "#111111" }))).toMatchObject({ fillable: false, fill: null, line: "#111111" }));
});

describe("repainting", () => {
  it("strokes and outlines together", () => {
    const change = painting("line", "#ff0000");
    expect(change(stroke)).toMatchObject({ paint: "#ff0000" });
    expect(change(shape({ fill: "mat:grass" }))).toMatchObject({ fill: "mat:grass", line: "#ff0000" });
  });
  it("fills leave strokes, lines and erasers alone", () => {
    const eraser: Op = { ...stroke, erase: true } as Op;
    expect(painting("fill", "#ff0000")(stroke)).toBe(stroke);
    expect(painting("line", "#ff0000")(eraser)).toBe(eraser);
    const line = shape({ shape: "line", line: "#111111" });
    expect(painting("fill", "#ff0000")(line)).toBe(line);
  });
  it("never makes something invisible", () => {
    const only = shape({ fill: "mat:grass" });
    expect(painting("fill", null)(only)).toBe(only);
    expect(painting("fill", null)(shape({ fill: "mat:grass", line: "#000000" }))).toMatchObject({ fill: "", line: "#000000" });
  });
});

it("undoing a new outline tells the server to forget it", () => {
  const before = shape({ fill: "mat:grass" });
  const queue = new PatchQueue();
  queue.push(setOp("l", "a", before));
  const saved = Object.values(queue.shift("f")!)[0] as Op;
  expect(saved).toMatchObject({ fill: "mat:grass", line: "" });
  expect(sameOp(saved, before)).toBe(true);
  expect(sameOp(saved, painting("line", "#000000")(before))).toBe(false);
});

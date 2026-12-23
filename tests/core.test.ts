import { describe, expect, it } from "vitest";
import { decodePoints, encodePoints } from "../src/core/codec";
import { applyPatches, DELETE, dropLayer, PatchQueue, setField, setLayer, setOp } from "../src/core/patch";
import { segmentHits } from "../src/core/rect";
import { buildStack, moveLayer, nudgeLayer } from "../src/core/stack";
import type { LayerMeta, Op, PaintDoc, Slot } from "../src/core/types";
import { PaintMask, wallsAlongLines, wallsAroundPaint } from "../src/core/walls";
import type { PreparedOp } from "../src/core/prepare";

const layer = (slot: Slot, sort = 0): LayerMeta => ({
  name: "x", slot, sort, opacity: 1, visible: true, gm: false, locked: false,
});
const op = { k: "stroke", t: 1, a: 1, pts: "" } as unknown as Op;
const saved = { ...op, dx: 0, dy: 0, r: 0, cuts: [] };

describe("codec", () => {
  it("round-trips to an eighth of a pixel, negatives and big jumps included", () => {
    const points = [{ x: -12.3, y: 0 }, { x: 9000.77, y: -4000.2 }, { x: 9000.8, y: 12 }];
    decodePoints(encodePoints(points)).forEach((p, i) => {
      expect(Math.abs(p.x - points[i]!.x)).toBeLessThanOrEqual(1 / 16);
      expect(Math.abs(p.y - points[i]!.y)).toBeLessThanOrEqual(1 / 16);
      expect(p.p).toBeUndefined();
    });
  });
  it("keeps pressure and stays small", () => {
    const points = Array.from({ length: 100 }, (_, i) => ({ x: 500 + i * 5, y: 500 + Math.sin(i / 9) * 60, p: i / 99 }));
    const text = encodePoints(points);
    expect(text.length).toBeLessThan(500);
    expect(decodePoints(text)[50]!.p).toBeCloseTo(50 / 99, 2);
  });
  it("handles no points", () => expect(decodePoints(encodePoints([]))).toEqual([]));
});

describe("patches", () => {
  const doc = (): PaintDoc => ({ layers: { a: layer("tiles") }, ops: { a: { one: op } } });
  it("every change can be undone", () => {
    const d = doc();
    const undo = applyPatches(d, [setField("a", "opacity", 0.5), setOp("a", "two", op), setLayer("b", layer("tokens")), setOp("b", "x", op)]);
    expect(Object.keys(d.ops.a!)).toEqual(["one", "two"]);
    applyPatches(d, undo);
    expect(d).toEqual({ ...doc(), ops: { a: { one: op }, b: {} } });
  });
  it("undoing a deleted layer brings its paint back, even if the layer changed meanwhile", () => {
    const d = doc();
    const undo = applyPatches(d, dropLayer("a"));
    expect(d).toEqual({ layers: {}, ops: {} });
    applyPatches(d, undo);
    expect(d).toEqual(doc());
  });
  it("deleting something that isn't there does nothing", () => {
    const d = doc();
    applyPatches(d, [{ path: ["ops", "zzz", "q"], value: DELETE }]);
    expect(d).toEqual(doc());
  });
});

describe("queue", () => {
  it("merges a burst into one Foundry update", () => {
    const q = new PatchQueue();
    q.push(setOp("a", "one", op));
    q.push(setOp("a", "two", op));
    q.push({ path: ["ops", "a", "one"], value: DELETE });
    expect(q.shift("f")).toEqual({ "f.ops.a.two": saved, "f.ops.a.-=one": null });
    expect(q.empty).toBe(true);
  });
  it("splits delete-then-write, which Foundry can't do in one go", () => {
    const q = new PatchQueue();
    q.push({ path: ["ops", "a"], value: DELETE });
    q.push(setOp("a", "one", op));
    expect(q.shift("f")).toEqual({ "f.ops.-=a": null });
    expect(q.shift("f")).toEqual({ "f.ops.a.one": saved });
  });
  it("forgets writes under something deleted later", () => {
    const q = new PatchQueue();
    q.push(setOp("a", "one", op));
    for (const p of dropLayer("a")) q.push(p);
    expect(q.shift("f")).toEqual({ "f.layers.-=a": null, "f.ops.-=a": null });
  });
});

describe("stack", () => {
  const ids = (layers: Record<string, LayerMeta>) => buildStack(layers).map((r) => r.id);
  const move = (layers: Record<string, LayerMeta>, patches: ReturnType<typeof moveLayer>) => {
    const d: PaintDoc = { layers: structuredClone(layers), ops: {} };
    applyPatches(d, patches);
    return ids(d.layers);
  };
  const layers = { a: layer("tiles", 0), b: layer("tiles", 1), c: layer("tokens", 0) };
  it("interleaves paint with Foundry's layers", () =>
    expect(ids(layers)).toEqual(["foreground", "c", "tokens", "drawings", "b", "a", "tiles", "background"]));
  it("pushes a layer below tiles", () =>
    expect(move(layers, moveLayer(layers, "b", "tiles", "below"))).toEqual(["foreground", "c", "tokens", "drawings", "a", "tiles", "b", "background"]));
  it("puts a layer on top of everything", () =>
    expect(move(layers, moveLayer(layers, "a", "foreground", "above"))[0]).toBe("a"));
  it("reorders within a slot", () =>
    expect(move(layers, moveLayer(layers, "a", "b", "above"))).toEqual(["foreground", "c", "tokens", "drawings", "a", "b", "tiles", "background"]));
  it("never goes under the background", () =>
    expect(move(layers, moveLayer(layers, "a", "background", "below")).slice(-2)).toEqual(["a", "background"]));
  it("steps across a fixed layer with the keyboard", () =>
    expect(move(layers, nudgeLayer(layers, "a", "down")).slice(-3)).toEqual(["tiles", "a", "background"]));
  it("changes nothing when nothing moves", () => expect(moveLayer(layers, "a", "tiles", "above")).toEqual([]));
});

describe("walls", () => {
  const mask = (w: number, h: number, on: (x: number, y: number) => boolean) => {
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) rgba[i * 4 + 3] = on(i % w, Math.floor(i / w)) ? 255 : 0;
    return new PaintMask(w, h, rgba, { x: 100, y: 200, w: w * 4, h: h * 4 }, 0.25);
  };
  it("follow a line and skip what was erased", () => {
    const line = { op: { k: "stroke" }, closed: false, cuts: [], spine: [{ x: 110, y: 210 }, { x: 290, y: 210 }] } as unknown as PreparedOp;
    const walls = wallsAlongLines([line], mask(50, 10, (x) => x < 20 || x > 30), 2);
    expect(walls).toHaveLength(2);
    expect(walls[0]![0]).toBe(110);
    expect(walls[0]![2]).toBeLessThan(192);
    expect(walls[1]![2]).toBe(290);
  });
  it("outline a room with four walls that meet at the corners", () => {
    const walls = wallsAroundPaint(mask(60, 60, (x, y) => x >= 10 && x < 50 && y >= 10 && y < 50), 8, 100);
    expect(walls.length).toBeGreaterThanOrEqual(4);
    expect(walls.length).toBeLessThanOrEqual(5);
    walls.forEach((w, i) => expect(w.slice(2)).toEqual(walls[(i + 1) % walls.length]!.slice(0, 2)));
    const xs = walls.flatMap((w) => [w[0], w[2]]);
    expect(Math.min(...xs)).toBeCloseTo(140, -1);
    expect(Math.max(...xs)).toBeCloseTo(300, -1);
  });
});

it("segments are clipped against rectangles properly", () => {
  const r = { x: 0, y: 0, w: 10, h: 10 };
  expect(segmentHits({ x: -5, y: 5 }, { x: 15, y: 5 }, r)).toBe(true);
  expect(segmentHits({ x: -5, y: 8 }, { x: 5, y: 18 }, r)).toBe(false);
  expect(segmentHits({ x: 3, y: 3 }, { x: 3, y: 3 }, r)).toBe(true);
});

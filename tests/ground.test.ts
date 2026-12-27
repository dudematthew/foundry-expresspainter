import { describe, expect, it } from "vitest";
import { between, copiesIn, copyOf, fitting, isCopy, matrixOf, originalOf, periodOf, travelled, windowBehind, type Trip } from "../src/core/ground";
import { encodePoints } from "../src/core/codec";
import { applyPatches, PatchQueue, setPlace } from "../src/core/patch";
import { apply } from "../src/core/placement";
import { prepareOp } from "../src/core/prepare";
import type { Op, PaintDoc } from "../src/core/types";

const map = { x: 0, y: 0, w: 1000, h: 600 };
const square = (x: number, y: number, size = 100): Op => ({
  k: "shape", shape: "rect", fill: "#00ff00", width: 0, a: 1, soft: 0, t: 1, pts: encodePoints([{ x, y }, { x: x + size, y: y + size }]),
});
const trip = (x: number, y: number, angle = 0, pivot = { x: 0, y: 0 }): Trip => ({ x, y, angle, pivot });

describe("a layer that repeats", () => {
  it("shows a copy of what crosses an edge on the other side", () => {
    expect(copiesIn({ x: 950, y: 100, w: 100, h: 100 }, map, periodOf(map, 0))).toEqual([{ key: "-1,0", by: { x: -1000, y: 0 } }]);
    expect(copiesIn({ x: 400, y: 200, w: 100, h: 100 }, map, periodOf(map, 0))).toEqual([]);
    expect(copiesIn({ x: 950, y: 550, w: 100, h: 100 }, map, periodOf(map, 0)).map(({ key }) => key).sort()).toEqual(["-1,-1", "-1,0", "0,-1"]);
  });

  it("covers every point of any area, at any angle", () => {
    for (const angle of [0, 0.4, Math.PI / 2, 2.5, -1]) {
      const period = periodOf(map, angle);
      // A floor as large as the map, turned along with everything.
      const item = prepareOp("a", { ...square(0, 0), pts: encodePoints([{ x: 0, y: 0 }, { x: 1000, y: 600 }]), r: angle });
      const all = [item, ...copiesIn(item.bounds, map, period).map(({ key, by }) => copyOf(item, key, by))];
      for (let x = 5; x < 1000; x += 90) {
        for (let y = 5; y < 600; y += 90) {
          const inside = all.filter(({ dx, dy }) => {
            const [p, q] = [x - dx, y - dy];
            const [u, v] = [p * Math.cos(angle) + q * Math.sin(angle), q * Math.cos(angle) - p * Math.sin(angle)];
            return u >= 0 && u < 1000 && v >= 0 && v < 600;
          });
          expect(inside).toHaveLength(1);
        }
      }
    }
  });

  it("knows copies by their id", () => {
    const copy = copyOf(prepareOp("abc", square(0, 0)), "1,-2", { x: 10, y: 20 });
    expect([isCopy(copy.id), isCopy("abc"), originalOf(copy.id), originalOf("abc")]).toEqual([true, false, "abc", "abc"]);
    expect(copy.bounds.x).toBe(prepareOp("x", square(10, 20)).bounds.x);
    expect(copy.op).toMatchObject({ dx: 10, dy: 20 });
  });

  it("stays on the map however far it travels, and looks as if it had gone all the way", () => {
    for (const angle of [0, Math.PI / 2, 0.7]) {
      const item = prepareOp("a", square(300, 200));
      const far = trip(12345, -6789, angle, { x: 500, y: 300 });
      const period = periodOf(map, angle);
      const there = prepareOp("a", travelled(item, far, map, period));
      const gone = prepareOp("a", travelled(item, far, map, null));
      const [dx, dy] = [gone.dx - there.dx, gone.dy - there.dy];
      const [i, j] = [(dx * Math.cos(angle) + dy * Math.sin(angle)) / 1000, (dy * Math.cos(angle) - dx * Math.sin(angle)) / 600];
      expect(i).toBeCloseTo(Math.round(i), 3);
      expect(j).toBeCloseTo(Math.round(j), 3);
      expect(Math.hypot(there.bounds.x + 50 - 500, there.bounds.y + 50 - 300)).toBeLessThan(650);
    }
  });

  it("stretches textures only a little to make them fit", () => {
    expect(fitting(3000, 500)).toBe(1);
    expect(fitting(2800, 500)).toBeCloseTo(2800 / 6 / 500);
    expect(fitting(100, 500)).toBeCloseTo(0.2);
  });
});

describe("a trip", () => {
  it("first turns, then moves", () => {
    const p = apply(matrixOf(trip(10, 0, Math.PI / 2, { x: 100, y: 100 })), { x: 200, y: 100 });
    expect(p.x).toBeCloseTo(110);
    expect(p.y).toBeCloseTo(200);
    const item = prepareOp("a", { ...square(100, 100), dx: 5, r: 0.3 });
    const moved = prepareOp("a", travelled(item, trip(10, 0, Math.PI / 2, { x: 100, y: 100 }), map, null));
    item.spine.forEach((q, i) => {
      const to = apply(matrixOf(trip(10, 0, Math.PI / 2, { x: 100, y: 100 })), q);
      expect(Math.hypot(moved.spine[i]!.x - to.x, moved.spine[i]!.y - to.y)).toBeLessThan(0.05);
    });
  });

  it("can be seen halfway", () => expect(between(trip(0, 0), trip(100, 50, 1), 0.5)).toMatchObject({ x: 50, y: 25, angle: 0.5 }));

  it("shows another part of the picture through the same window", () => {
    expect(windowBehind(map, matrixOf(trip(100, 50)))).toEqual({ x: -100, y: -50, w: 1000, h: 600 });
    const turned = windowBehind(map, matrixOf(trip(0, 0, Math.PI / 2, { x: 500, y: 300 })));
    expect([turned.x, turned.y, turned.w, turned.h].map(Math.round)).toEqual([200, -200, 600, 1000]);
  });
});

describe("saving only the place of something", () => {
  it("replaces the op instead of changing it, and can be undone", () => {
    const op = square(0, 0);
    const doc = { layers: {}, ops: { l: { a: op } } } as unknown as PaintDoc;
    const inverse = applyPatches(doc, setPlace("l", "a", { ...op, dx: 5, dy: 6, r: 0 }));
    expect(doc.ops.l!.a).toMatchObject({ dx: 5, dy: 6 });
    expect(op.dx).toBeUndefined();
    applyPatches(doc, inverse);
    expect(doc.ops.l!.a!.dx ?? 0).toBe(0);
    expect(applyPatches(doc, setPlace("l", "gone", op))).toEqual([]);
  });

  it("sends just that", () => {
    const queue = new PatchQueue();
    for (const patch of setPlace("l", "a", { ...square(0, 0), dx: 5 })) queue.push(patch);
    expect(queue.shift("f")).toEqual({ "f.ops.l.a.dx": 5, "f.ops.l.a.dy": 0, "f.ops.l.a.r": 0 });
  });
});


import { describe, expect, it } from "vitest";
import { decodePoints, encodePoints } from "../src/core/codec";
import { alongEdge, enclosed, erases, resizing } from "../src/core/arrange";
import { prepareOp, touches } from "../src/core/prepare";
import { randomFrom, Scattering } from "../src/core/scatter";
import type { Point, StrokeOp } from "../src/core/types";
import { zonesOf } from "../src/core/wallcut";

const map = { x: 0, y: 0, w: 2000, h: 1000 };
const closest = (points: readonly Point[]) =>
  Math.min(...points.flatMap((p, i) => points.slice(i + 1).map((q) => Math.hypot(p.x - q.x, p.y - q.y))));
const op = (points: Point[], size = 50): StrokeOp => ({
  k: "stroke", brush: "scatter", thing: "tree", seed: 5, paint: "#00ff00", size, smooth: 0, soft: 0, a: 1, t: 1, pts: encodePoints(points),
});

describe("scattering", () => {
  it("puts one exactly where you click", () => {
    expect(new Scattering({ size: 50, spread: 3, density: 0.5, map }, { x: 100, y: 200 }).points).toEqual([{ x: 100, y: 200 }]);
  });

  it("keeps things apart and within reach, and stops when a place is full", () => {
    const some = new Scattering({ size: 50, spread: 2, density: 1, map }, { x: 300, y: 500 }, randomFrom(1));
    for (let i = 0; i < 40; i++) some.to({ x: i % 2 ? 300 : 700, y: 500 });
    const full = some.points.length;
    for (let i = 0; i < 10; i++) some.to({ x: i % 2 ? 300 : 700, y: 500 });
    expect(some.points.length - full).toBeLessThan(full * 0.05);
    expect(closest(some.points)).toBeGreaterThanOrEqual(25);
    expect(some.points.every(({ x, y }) => Math.abs(y - 500) <= 100 && x >= 200 && x <= 800)).toBe(true);
  });

  it("gives the same amount however fast the pointer moves", () => {
    const count = (steps: number) => {
      const some = new Scattering({ size: 20, spread: 3, density: 0.5, map }, { x: 100, y: 500 }, randomFrom(3));
      for (let i = 1; i <= steps; i++) some.to({ x: 100 + (1800 * i) / steps, y: 500 });
      return some.points.length;
    };
    expect(Math.abs(count(1) - count(900)) / count(1)).toBeLessThan(0.15);
  });

  it("stays on the map, unless it was started beside it", () => {
    const near = new Scattering({ size: 50, spread: 4, density: 1, map }, { x: 10, y: 10 }, randomFrom(2));
    near.to({ x: 900, y: 10 });
    expect(near.points.every(({ x, y }) => x >= 0 && y >= 0)).toBe(true);
    const beside = new Scattering({ size: 50, spread: 0, density: 1, map }, { x: -200, y: 10 });
    beside.to({ x: -50, y: 10 });
    expect(beside.points.length).toBeGreaterThan(3);
  });

  it("has nothing between the things", () => {
    const two = prepareOp("a", op([{ x: 100, y: 100 }, { x: 900, y: 100 }]));
    expect(touches(two, { x: 450, y: 50, w: 100, h: 100 })).toBe(false);
    expect(touches(two, { x: 880, y: 50, w: 100, h: 100 })).toBe(true);
    const eraser = (x: number) => prepareOp("e", { ...op([{ x, y: 0 }, { x, y: 300 }]), brush: "marker", erase: true });
    expect(erases(eraser(500), two)).toBe(false);
    expect(erases(eraser(120), two)).toBe(true);
    expect(zonesOf(two, 4)).toEqual([]);
    expect(alongEdge(two, 24)).toHaveLength(2);
    expect(enclosed([two], { x: 0, y: 0, w: 1000, h: 200 })).toHaveLength(1);
  });

  it("grows as a whole", () => {
    const bigger = resizing({ x: 0, y: 0 }, 2, 2, 0)(op([{ x: 100, y: 100 }, { x: 200, y: 100 }]));
    expect(bigger).toMatchObject({ size: 100, seed: 5, thing: "tree" });
    expect(decodePoints(bigger.pts)).toEqual([{ x: 200, y: 200 }, { x: 400, y: 200 }]);
  });
});

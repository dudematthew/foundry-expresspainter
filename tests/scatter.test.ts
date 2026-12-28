import { describe, expect, it } from "vitest";
import { alongEdge, enclosed, erases, resizing } from "../src/core/arrange";
import { fitClip } from "../src/core/clip";
import { decodePoints, encodePoints } from "../src/core/codec";
import { acrossOf, itemAt, itemsOf, randomFrom, roomFor, Scattering, type Piece, type ScatterOp, type Spreading } from "../src/core/mix";
import { paintsOf, prepareOp, touches } from "../src/core/prepare";
import { lookOf, painting } from "../src/core/recolor";
import { naturalClip } from "../src/core/scatter";
import { filesIn, readStamp, withFiles } from "../src/core/stampfile";
import type { Op, Point, ShapeOp, StrokeOp } from "../src/core/types";
import { zonesOf } from "../src/core/wallcut";

const map = { x: 0, y: 0, w: 2000, h: 1000 };
const closest = (points: readonly Point[]) =>
  Math.min(...points.flatMap((p, i) => points.slice(i + 1).map((q) => Math.hypot(p.x - q.x, p.y - q.y))));
const tree: Piece = { thing: "tree", paint: "#00ff00", w: 50, h: 50, share: 1 };
const crate: ShapeOp = { k: "shape", shape: "rect", fill: "img:a/crate.png", width: 0, soft: 0, a: 1, t: 0, pts: encodePoints([{ x: -20, y: -10 }, { x: 20, y: 10 }]) };
const stamp: Piece = { ops: [crate], w: 40, h: 20, share: 1 };
const op = (points: Point[], mix: Piece[] = [tree], more: Partial<ScatterOp> = {}): ScatterOp => ({
  k: "stroke", brush: "scatter", seed: 5, paint: "", smooth: 0, soft: 0, a: 1, t: 1, pts: encodePoints(points), mix, size: acrossOf({ mix, vary: more.vary }), ...more,
});
const spreading = (more: Partial<Spreading> = {}): Spreading => ({ width: 0, density: 1, room: () => 50, most: 50, map, ...more });

describe("finding places", () => {
  it("puts one exactly where you click", () => {
    expect(new Scattering(spreading({ width: 350 }), { x: 100, y: 200 }).points).toEqual([{ x: 100, y: 200 }]);
  });

  it("keeps things apart and within reach, and stops when a place is full", () => {
    const some = new Scattering(spreading({ width: 250 }), { x: 300, y: 500 }, randomFrom(1));
    for (let i = 0; i < 40; i++) some.to({ x: i % 2 ? 300 : 700, y: 500 });
    const full = some.points.length;
    for (let i = 0; i < 10; i++) some.to({ x: i % 2 ? 300 : 700, y: 500 });
    expect(some.points.length - full).toBeLessThan(full * 0.05);
    expect(closest(some.points)).toBeGreaterThanOrEqual(25);
    expect(some.points.every(({ x, y }) => Math.abs(y - 500) <= 100 && x >= 200 && x <= 800)).toBe(true);
  });

  it("gives small things less room than large ones", () => {
    const room = (i: number) => (i % 2 ? 20 : 100);
    const some = new Scattering(spreading({ width: 350, room, most: 100 }), { x: 300, y: 500 }, randomFrom(1));
    for (let i = 0; i < 20; i++) some.to({ x: i % 2 ? 300 : 900, y: 500 });
    some.points.forEach((p, i) =>
      some.points.slice(i + 1).forEach((q, j) => expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual((room(i) + room(i + 1 + j)) / 4)));
    expect(closest(some.points)).toBeLessThan(40);
  });

  it("gives the same amount however fast the pointer moves", () => {
    const count = (steps: number) => {
      const some = new Scattering(spreading({ width: 140, density: 0.5, room: () => 20, most: 20 }), { x: 100, y: 500 }, randomFrom(3));
      for (let i = 1; i <= steps; i++) some.to({ x: 100 + (1800 * i) / steps, y: 500 });
      return some.points.length;
    };
    expect(Math.abs(count(1) - count(900)) / count(1)).toBeLessThan(0.15);
  });

  it("goes in single file at even distances if the brush is narrow", () => {
    const some = new Scattering(spreading(), { x: 100, y: 500 });
    for (let x = 107; x <= 900; x += 7) some.to({ x, y: 500 });
    const steps = some.points.slice(1).map((p, i) => p.x - some.points[i]!.x);
    expect(some.points.length).toBeGreaterThan(28);
    expect(steps.every((step) => step >= 25 && step < 27.5)).toBe(true);
  });

  it("knows which way the line goes, for the first one too", () => {
    const some = new Scattering(spreading({ follow: true }), { x: 500, y: 100 });
    expect(some.points[0]!.p).toBe(0);
    const changed = some.to({ x: 500, y: 120 });
    expect(changed[0]).toMatchObject({ x: 500, y: 100, p: 0.25 });
    some.to({ x: 500, y: 600 });
    some.to({ x: 100, y: 600 });
    expect(some.points.at(-1)!.p).toBeCloseTo(0.5, 1);
    expect(decodePoints(encodePoints(some.points))[3]!.p).toBeCloseTo(0.25, 2);
  });

  it("stays on the map, unless it was started beside it", () => {
    const near = new Scattering(spreading({ width: 450 }), { x: 10, y: 10 }, randomFrom(2));
    near.to({ x: 900, y: 10 });
    expect(near.points.every(({ x, y }) => x >= 0 && y >= 0)).toBe(true);
    const beside = new Scattering(spreading(), { x: -200, y: 10 });
    beside.to({ x: -50, y: 10 });
    expect(beside.points.length).toBeGreaterThan(3);
  });
});

describe("a scatter stroke", () => {
  const many = Array.from({ length: 2000 }, () => ({ x: 0, y: 0 }));

  it("mixes stamps as often as they should come up, the same for everyone", () => {
    const mixed = op(many, [{ ...tree, share: 0.25 }, stamp]);
    const items = itemsOf(mixed);
    const trees = items.filter(({ item }) => "thing" in item.piece).length;
    expect(trees / 2000).toBeCloseTo(0.2, 1);
    expect(itemsOf(JSON.parse(JSON.stringify(mixed)) as ScatterOp)).toEqual(items);
    expect(itemAt(op([], []), 0)).toBeNull();
  });

  it("varies size and angle only as far as told", () => {
    const plain = itemsOf(op(many, [stamp], { angle: 0.5 }));
    expect(plain.every(({ item }) => item.angle === 0.5 && Math.abs(item.scale - 1) < 0.001)).toBe(true);
    const wild = itemsOf(op(many, [stamp], { vary: 1, turn: 0.25 }));
    const scales = wild.map(({ item }) => item.scale);
    expect([Math.min(...scales), Math.max(...scales)].map((v) => v.toFixed(1))).toEqual(["0.5", "2.0"]);
    expect(Math.max(...wild.map(({ item }) => Math.abs(item.angle)))).toBeCloseTo(Math.PI / 4, 1);
    const all = op(many, [stamp], { vary: 1 });
    expect(Math.max(...many.map((_, i) => roomFor(all, i)))).toBeLessThanOrEqual(all.size);
  });

  it("has nothing between the things", () => {
    const two = prepareOp("a", op([{ x: 100, y: 100 }, { x: 900, y: 100 }]));
    expect(touches(two, { x: 450, y: 50, w: 100, h: 100 })).toBe(false);
    expect(touches(two, { x: 880, y: 50, w: 100, h: 100 })).toBe(true);
    const line = (x: number): StrokeOp => ({ k: "stroke", brush: "marker", paint: "", size: 50, a: 1, t: 2, soft: 0, smooth: 0, erase: true, pts: encodePoints([{ x, y: 0 }, { x, y: 300 }]) });
    expect(erases(prepareOp("e", line(500)), two)).toBe(false);
    expect(erases(prepareOp("e", line(120)), two)).toBe(true);
    expect(zonesOf(two, 4)).toEqual([]);
    expect(alongEdge(two, 24)).toHaveLength(2);
    expect(enclosed([two], { x: 0, y: 0, w: 1000, h: 200 })).toHaveLength(1);
  });

  it("grows as a whole", () => {
    const before = op([{ x: 100, y: 100 }, { x: 200, y: 100 }], [stamp]);
    const [bigger, fitted] = [resizing({ x: 0, y: 0 }, 2, 2, 0)(before), fitClip({ ops: [before], grid: 50 }, 100).ops[0]!];
    for (const op of [bigger, fitted] as ScatterOp[]) {
      expect(decodePoints(op.pts)).toEqual([{ x: 200, y: 200 }, { x: 400, y: 200 }]);
      expect(itemsOf(op)[0]!.item.scale).toBeCloseTo(2, 2);
    }
  });

  it("carries the walls that stand on its stamps", () => {
    const [zone] = zonesOf(prepareOp("a", op([{ x: 100, y: 100 }], [{ ...stamp, walled: true }], { angle: Math.PI / 2 })), 0);
    const { outline } = zone as { outline: Point[] };
    expect(Math.max(...outline.map((p) => p.x))).toBeCloseTo(110, 1);
    expect(Math.max(...outline.map((p) => p.y))).toBeCloseTo(120, 1);
  });

  it("knows its paints and pictures", () => {
    const both = op([{ x: 0, y: 0 }], [tree, stamp]);
    expect(paintsOf(both)).toEqual(["#00ff00", "img:a/crate.png"]);
    expect(filesIn(both)).toEqual(["a/crate.png"]);
    expect(filesIn(withFiles(both, new Map([["a/crate.png", "b.png"]])))).toEqual(["b.png"]);
  });

  it("can be repainted if all of it is one kind of thing", () => {
    const [trees, both] = [op([{ x: 0, y: 0 }]), op([{ x: 0, y: 0 }], [tree, stamp])];
    expect(lookOf([prepareOp("a", trees)])).toMatchObject({ fillable: false, line: "#00ff00" });
    expect(paintsOf(painting("line", "#ff0000")(trees))).toEqual(["#ff0000"]);
    expect(lookOf([prepareOp("a", both)])).toBeNull();
    expect(painting("line", "#ff0000")(both)).toBe(both);
  });

  it("can be a stamp itself, but nothing broken gets in", () => {
    const pack = (op: Op) => readStamp({ name: "Wood", thumb: "", clip: { grid: 100, ops: [op] } });
    const both = op([{ x: 0, y: 0 }], [tree, stamp]);
    expect(pack(both)?.clip.ops).toEqual([both]);
    expect(pack(naturalClip("rock", "#888888", 3).ops[0]!)).not.toBeNull();
    expect(pack({ ...both, mix: undefined } as unknown as Op)).toBeNull();
    expect(pack({ ...both, mix: [{ ...stamp, ops: [{ k: "stroke" }] }] } as unknown as Op)).toBeNull();
    expect(pack({ ...both, mix: [{ ...tree, w: null }] } as unknown as Op)).toBeNull();
  });
});

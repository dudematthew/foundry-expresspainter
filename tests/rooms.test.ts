import { describe, expect, it } from "vitest";
import { inPolygon, isIn } from "../src/core/rect";
import { Lattice, outlinesOf, ringThrough } from "../src/core/lattice";
import { prepareOp, touches, type PreparedOp } from "../src/core/prepare";
import { put } from "../src/core/placement";
import { changedArea, dig, edgesOf, encodeRects, fillIn, floorOf, Tunnel, type Dug, type RoomLook } from "../src/core/rooms";
import type { Op, Rect, ShapeOp } from "../src/core/types";
import { clearFloor, edgesWithout, gapAt, type Wall } from "../src/core/wallcut";
import { ALL_PAINTED, wallsAlongLines, type Segment } from "../src/core/walls";

const S = 100;
const box = (x: number, y: number, w = 1, h = 1): Rect => ({ x: x * S, y: y * S, w: w * S, h: h * S });
const look: RoomLook = { fill: "#888888", line: "#000000", width: 8, a: 1, soft: 0 };
const floor = (rects: Rect[], id = "a", t = 1, more: Partial<ShapeOp> = {}): PreparedOp =>
  prepareOp(id, { k: "shape", shape: "rooms", ...look, t, pts: encodeRects(rects), ...more } as Op);
const only = (changes: Map<string, Op | null>): PreparedOp[] => [...changes].flatMap(([id, op]) => (op ? [prepareOp(id, op)] : []));
const size = (rects: readonly Rect[]) => Lattice.around(rects).rects.reduce((sum, r) => sum + r.w * r.h, 0) / S / S;
const around = (segments: readonly Segment[]) => segments.reduce((sum, [a, b, c, d]) => sum + Math.hypot(c - a, d - b), 0) / S;
let n = 0;
const newId = () => `n${n++}`;

describe("areas made of rectangles", () => {
  it("has one outline around rooms that meet, without a line in between", () => {
    const [outline, ...others] = outlinesOf([box(0, 0, 3, 3), box(3, 1, 4, 1)]);
    expect(others).toEqual([]);
    expect(outline).toHaveLength(8);
    expect(around(edgesOf([box(0, 0, 3, 3), box(3, 1, 4, 1)]))).toBe(20);
  });

  it("goes around holes the other way, so that they stay empty", () => {
    const ring = [box(0, 0, 3, 1), box(0, 2, 3, 1), box(0, 1), box(2, 1)];
    expect(outlinesOf(ring)).toHaveLength(2);
    const line = ringThrough(outlinesOf(ring));
    expect(inPolygon({ x: 150, y: 150 }, line)).toBe(false);
    expect(inPolygon({ x: 50, y: 150 }, line)).toBe(true);
  });

  it("agrees with a simple count, whatever is thrown at it", () => {
    let seed = 7;
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    for (let round = 0; round < 200; round++) {
      const rects = Array.from({ length: 1 + random(9) }, () => box(random(8), random(8), 1 + random(4), 1 + random(4)));
      const without = Array.from({ length: random(4) }, () => box(random(8), random(8), 1 + random(3), 1 + random(3)));
      const area = Lattice.around(rects, without);
      const line = ringThrough(outlinesOf(area.rects));
      const parts = area.parts;
      let count = 0;
      for (let y = 0; y < 12; y++) {
        for (let x = 0; x < 12; x++) {
          const p = { x: x * S + 50, y: y * S + 50 };
          const there = isIn(p, rects) && !isIn(p, without);
          count += there ? 1 : 0;
          expect(isIn(p, area.rects)).toBe(there);
          expect(inPolygon(p, line)).toBe(there);
          expect(parts.filter((part) => isIn(p, part))).toHaveLength(there ? 1 : 0);
        }
      }
      expect(area.rects.reduce((sum, r) => sum + r.w * r.h, 0)).toBe(count * S * S);
    }
  });

  it("doesn't mind points that were rounded", () => {
    expect(outlinesOf([box(0, 0, 2, 2), { x: 200.3, y: 0.2, w: 100, h: 199.9 }])).toHaveLength(1);
    expect(outlinesOf([box(0, 0, 2, 2), { x: 200.3, y: 0.2, w: 100, h: 199.9 }])[0]).toHaveLength(4);
  });
});

describe("digging", () => {
  it("starts a floor of its own, and joins the ones it touches", () => {
    const first = dig([], [box(0, 0, 3, 3)], look, "a", 1);
    expect([...first.changes.keys()]).toEqual(["a"]);
    const two = [...only(first.changes), floor([box(6, 0, 3, 3)], "b", 2)];
    const joined = dig(two, [box(3, 1, 3, 1)], look, "c", 3);
    expect([...joined.changes].map(([id, op]) => [id, !!op])).toEqual([["a", true], ["b", false]]);
    expect(size(floorOf(only(joined.changes)[0]!)!)).toBe(21);
    expect(outlinesOf(floorOf(only(joined.changes)[0]!)!)).toHaveLength(1);
  });

  it("leaves floors alone that look different or only share a corner", () => {
    const ops = [floor([box(0, 0, 2, 2)], "a", 1, { fill: "#ff0000" }), floor([box(3, 3)], "b", 2)];
    expect([...dig(ops, [box(2, 0), box(2, 1), box(2, 2)], look, "c", 3).changes.keys()]).toEqual(["c"]);
  });

  it("joins a room from the rectangle tool, and one that was moved or turned", () => {
    const rect = prepareOp("r", { k: "shape", shape: "rect", ...look, t: 1, pts: encodeRects([box(0, 0, 2, 2)]) } as Op);
    expect([...dig([rect], [box(2, 0)], look, "c", 3).changes.keys()]).toEqual(["r"]);
    const turned = prepareOp("t", put(rect.op, { dx: 500, dy: 100, r: Math.PI / 2 }));
    expect(Lattice.difference(floorOf(turned)!, [box(3, 1, 2, 2)])).toBeNull();
    const [op] = only(dig([turned], [box(5, 1)], look, "c", 3).changes);
    expect(op!.op).toMatchObject({ dx: 500, dy: 100 });
    expect(size(floorOf(op!)!)).toBeCloseTo(5);
    expect(floorOf(prepareOp("t", put(rect.op, { dx: 0, dy: 0, r: 0.4 })))).toBeNull();
  });

  it("keeps new floor clear of old eraser strokes, and what they erased stays erased", () => {
    const eraser = prepareOp("e", { k: "shape", shape: "polygon", erase: true, fill: "#000000", width: 0, a: 1, soft: 0, t: 5, pts: encodeRects([box(1, 0, 2, 1)]).slice(0) } as Op);
    const real = prepareOp("e", { ...eraser.op, shape: "rect" } as Op);
    const table = floor([box(2, 0)], "table", 3, { fill: "#553311" });
    const { changes } = dig([floor([box(0, 0, 2, 1)]), table, real], [box(2, 0, 2, 1)], look, "n", 9);
    expect(changes.get("e")!.cuts).toHaveLength(1);
    expect(changes.get("table")!.cuts).toHaveLength(1);
    expect(changes.get("table")!.cuts![0]!.cuts).toHaveLength(1);
    expect(changes.get("a")!.cuts).toBeUndefined();
  });

  it("removes doors that end up inside, but not where a corridor arrives", () => {
    const door = (x: number, y: number) => ({ k: "shape", shape: "rect", opening: true, fill: "#fff", width: 0, a: 1, soft: 0, t: 2, dx: x, dy: y, pts: encodeRects([{ x: -50, y: -10, w: 100, h: 20 }]) }) as Op;
    const ops = [floor([box(0, 0, 2, 2)]), prepareOp("in", door(250, 100)), prepareOp("edge", door(200, 50))];
    const { changes } = dig(ops, [box(2, 0, 3, 3)], look, "c", 3);
    expect(changes.get("in")).toBeNull();
    expect(changes.has("edge")).toBe(false);
  });
});

describe("filling in", () => {
  it("takes floor away and divides what falls apart", () => {
    const { changes } = fillIn([floor([box(0, 0, 5, 1)])], [box(2, 0)], newId);
    expect(only(changes).map((item) => size(floorOf(item)!))).toEqual([2, 2]);
    expect([...fillIn([floor([box(0, 0)])], [box(0, 0, 2, 2)], newId).changes.values()]).toEqual([null]);
    expect(fillIn([floor([box(0, 0)])], [box(1, 0)], newId).changes.size).toBe(0);
  });

  it("can leave a pillar", () => {
    const [item] = only(fillIn([floor([box(0, 0, 3, 3)])], [box(1, 1)], newId).changes);
    expect(outlinesOf(floorOf(item!)!)).toHaveLength(2);
    expect(wallsAlongLines([item!], ALL_PAINTED, 5)).toHaveLength(8);
  });
});

describe("walls of a floor", () => {
  const walls = (segments: Segment[]): Wall[] => segments.map((c, i) => ({ _id: `w${i}`, c }));
  const isDoor = (wall: Wall) => !!wall.door;
  /** As the module does it: clear the way, then build along the new edges. */
  const build = (there: Wall[], dug: Dug, area: Rect[], filled = false) => {
    const cut = clearFloor(there, area, dug, filled, isDoor, newId);
    const gone = new Set(cut.before.map(({ _id }) => _id));
    const standing = [...there.filter(({ _id }) => !gone.has(_id)), ...cut.left];
    return [...standing, ...edgesWithout(edgesWithout(dug.after, dug.before), standing.map(({ c }) => c)).map((c) => ({ _id: newId(), c }))];
  };

  it("are around the outside only, however it was dug", () => {
    let seed = 99;
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    for (let round = 0; round < 60; round++) {
      let ops: PreparedOp[] = [];
      let there: Wall[] = [];
      for (let step = 0; step < 8; step++) {
        const area = [box(random(8), random(8), 1 + random(4), 1 + random(4))];
        const filled = random(4) === 0;
        const dug = filled ? fillIn(ops, area, newId) : dig(ops, area, look, newId(), step);
        there = build(there, dug, area, filled);
        ops = [...ops.filter(({ id }) => !dug.changes.has(id)), ...only(dug.changes)];
      }
      const edges = ops.flatMap((item) => edgesOf(floorOf(item)!));
      expect(around(there.map(({ c }) => c))).toBeCloseTo(around(edges), 1);
      expect(edgesWithout(edges, there.map(({ c }) => c))).toEqual([]);
    }
  });

  it("keep a door where a corridor arrives, and lose one inside a room", () => {
    const room = [box(0, 0, 3, 3)];
    const door: Wall = { _id: "door", c: [300, 100, 300, 200], door: 1 };
    const there = [...walls([[0, 0, 300, 0], [300, 0, 300, 100], [300, 200, 300, 300], [300, 300, 0, 300], [0, 300, 0, 0]]), door];
    const corridor = [box(3, 1, 3, 1)];
    const with1 = build(there, dig([floor(room)], corridor, look, "c", 2), corridor);
    expect(with1).toContain(door);
    expect(with1).toHaveLength(9);
    const hall = [box(1, 0, 5, 3)];
    expect(build(there, dig([floor(room)], hall, look, "c", 2), hall)).not.toContain(door);
  });
});

describe("an opening between walls", () => {
  const corridor = ([[0, 0, 500, 0], [0, 100, 300, 100]] as Segment[]).map((c, i): Wall => ({ _id: `${i}`, c }));

  it("is where a corridor is, up to where one of its walls ends", () => {
    expect(gapAt(corridor, { x: 200, y: 40 }, true, 210)).toEqual([200, 0, 200, 100]);
    expect(gapAt(corridor, { x: 300, y: 40 }, true, 210)).toEqual([300, 0, 300, 100]);
    expect(gapAt(corridor, { x: 400, y: 40 }, true, 210)).toBeNull();
    expect(gapAt(corridor, { x: 200, y: 40 }, false, 210)).toBeNull();
    expect(gapAt([...corridor, { _id: "x", c: [200, 0, 200, 100] }], { x: 200, y: 40 }, true, 210)).toBeNull();
  });
});

describe("a tunnel", () => {
  it("never crosses a corner and ignores a shaky hand", () => {
    const tunnel = new Tunnel(1, { x: 0.5, y: 0.5 });
    expect(tunnel.to({ x: 1.05, y: 0.5 })).toBe(false);
    expect(tunnel.to({ x: 3.5, y: 2.5 })).toBe(true);
    expect(tunnel.squares.at(-1)).toEqual({ x: 3, y: 2 });
    tunnel.squares.slice(1).forEach((p, i) => expect(Math.abs(p.x - tunnel.squares[i]!.x) + Math.abs(p.y - tunnel.squares[i]!.y)).toBe(1));
  });

  it("can be wider", () => expect(new Tunnel(2, { x: 5, y: 5 }).squares).toEqual([{ x: 4, y: 4 }, { x: 5, y: 4 }, { x: 4, y: 5 }, { x: 5, y: 5 }]));
});

it("only redraws what is new", () => {
  const [a, b] = [floor([box(0, 0, 3, 3)]), floor([box(0, 0, 3, 3), box(3, 1)])];
  expect(changedArea(a, b)).toMatchObject({ x: expect.closeTo(293 - 1, 0), w: expect.closeTo(116, 0) });
  expect(touches(b, { x: 420, y: 0, w: 50, h: 50 })).toBe(false);
});

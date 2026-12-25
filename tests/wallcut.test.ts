import { describe, expect, it } from "vitest";
import { rotation, translation } from "../src/core/placement";
import { chainOf, cutWalls, distanceOn, following, moveWall, openWall, partsIn, pointOn, wallAt, wallsOn, withoutDoubles, type Wall } from "../src/core/wallcut";
import type { Segment } from "../src/core/walls";

let n = 0;
const newId = () => `new${++n}`;
const wall = (_id: string, c: Segment, more = {}): Wall => ({ _id, c, ...more });
const box = (x: number, y: number, w: number, h = w) => ({ outline: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] });
const room = [wall("n", [0, 0, 400, 0]), wall("e", [400, 0, 400, 300]), wall("s", [400, 300, 0, 300]), wall("w", [0, 300, 0, 0])];

describe("cutting walls", () => {
  it("divides a wall at the edge of a selection, and its pieces keep what they are", () => {
    const { before, left, taken } = cutWalls([wall("a", [0, 50, 300, 50], { door: 1, ds: 2 })], [box(100, 0, 100)], newId);
    expect(before.map((w) => w._id)).toEqual(["a"]);
    expect(left.map((w) => w.c)).toEqual([[0, 50, 100, 50], [200, 50, 300, 50]]);
    expect(left[0]!._id).toBe("a");
    expect(left[1]!._id).not.toBe("a");
    expect(taken).toMatchObject([{ c: [100, 50, 200, 50], door: 1, ds: 2 }]);
  });
  it("takes a whole wall as it is", () => {
    const a = wall("a", [120, 50, 180, 50]);
    expect(cutWalls([a], [box(100, 0, 100)], newId)).toEqual({ before: [a], left: [], taken: [a] });
  });
  it("leaves alone what is elsewhere", () =>
    expect(cutWalls([wall("a", [0, 500, 300, 500])], [box(100, 0, 100)], newId).before).toEqual([]));
  it("takes a room by a selection that is exactly as large", () => {
    const { left, taken } = cutWalls(room, [box(0, 0, 400, 300)], newId);
    expect(left).toEqual([]);
    expect(taken).toHaveLength(4);
  });
  it("takes a quarter of a room with half of two walls", () => {
    const { left, taken } = cutWalls(room, [box(0, 0, 200, 150)], newId);
    expect(taken.map((w) => w.c)).toEqual([[0, 0, 200, 0], [0, 150, 0, 0]]);
    expect(left.map((w) => w.c)).toEqual([[200, 0, 400, 0], [0, 300, 0, 150]]);
  });
  it("works with an outline that is dented", () => {
    const u = { outline: [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 30 }, { x: 100, y: 30 }, { x: 100, y: 100 }, { x: 0, y: 100 }] };
    expect(cutWalls([wall("a", [-50, 60, 350, 60])], [u], newId).taken.map((w) => w.c)).toEqual([[0, 60, 100, 60], [200, 60, 300, 60]]);
  });
  it("cuts what an eraser stroke passes over, as wide as the eraser", () => {
    const stroke = { line: [{ x: 150, y: -100 }, { x: 150, y: 200 }], reach: 30 };
    expect(cutWalls([wall("a", [0, 50, 300, 50])], [stroke], newId).left.map((w) => w.c)).toEqual([[0, 50, 120, 50], [180, 50, 300, 50]]);
  });
  it("a round end takes less further from its middle", () => {
    const [part] = partsIn([0, 40, 300, 40], { line: [{ x: 150, y: 0 }], reach: 50 });
    expect(part![0] * 300).toBeCloseTo(120);
    expect(part![1] * 300).toBeCloseTo(180);
  });
  it("joins what a wobbly stroke does in many small parts", () => {
    const line = Array.from({ length: 40 }, (_, i) => ({ x: 100 + i * 3, y: 50 + (i % 2) * 4 }));
    expect(partsIn([0, 50, 300, 50], { line, reach: 10 })).toHaveLength(1);
  });
  it("leaves no crumbs", () => {
    expect(cutWalls([wall("a", [98, 50, 202, 50])], [box(100, 0, 100)], newId).left).toEqual([]);
    expect(cutWalls([wall("a", [0, 50, 101, 50])], [box(100, 0, 100)], newId).before).toEqual([]);
  });
  it("cut and put together again has the same length", () => {
    for (let i = 0; i < 300; i++) {
      const r = (k: number) => Math.round(Math.abs(Math.sin(i * 12.9898 + k * 78.233)) * 500);
      const c: Segment = [r(1), r(2), r(3), r(4)];
      const length = ([a, b, d, e]: Segment) => Math.hypot(d - a, e - b);
      if (length(c) < 10) continue;
      const { before, left, taken } = cutWalls([wall("a", c)], [{ outline: [5, 6, 7, 8].map((k) => ({ x: r(k), y: r(k + 10) })) }], newId);
      if (before.length) expect(Math.abs([...left, ...taken].reduce((sum, w) => sum + length(w.c), 0) - length(c))).toBeLessThan(4);
    }
  });
  it("moves and turns", () => {
    expect(moveWall(room[0]!, translation(10, 20)).c).toEqual([10, 20, 410, 20]);
    expect(moveWall(room[0]!, rotation({ x: 0, y: 0 }, Math.PI / 2)).c).toEqual([0, 0, 0, 400]);
  });
});

describe("not building twice", () => {
  it("leaves out what is there", () => expect(withoutDoubles(room.map((w) => w.c), room)).toEqual([]));
  it("builds only the missing part of a shared wall", () =>
    expect(withoutDoubles([[400, 0, 400, 500]], room)).toEqual([[400, 300, 400, 500]]));
  it("is not disturbed by walls that cross", () => expect(withoutDoubles([[200, -100, 200, 400]], room)).toEqual([[200, -100, 200, 400]]));
});

describe("two rooms that nearly touch", () => {
  // `room` is 400 by 300, and this one starts 5 pixels away from it.
  const next: Segment[] = [[405, 0, 800, 0], [800, 0, 800, 300], [800, 300, 405, 300], [405, 300, 405, 0]];
  it("share the wall between them, without a gap at its ends", () => {
    expect(withoutDoubles(next, room, 6)).toEqual([[400, 0, 800, 0], [800, 0, 800, 300], [800, 300, 400, 300]]);
    expect(withoutDoubles(next, room)).toHaveLength(4);
  });
  it("also when they overlap a little, or one is longer", () => {
    expect(withoutDoubles([[396, -100, 396, 400], [396, -100, 700, -100]], room, 6)).toEqual([[396, -100, 396, 0], [396, 300, 396, 400], [396, -100, 700, -100]]);
  });
  it("but not walls that only meet", () => {
    expect(withoutDoubles([[405, 100, 800, 100]], room, 6)).toEqual([[405, 100, 800, 100]]);
  });
});

describe("a wall that was edited in between", () => {
  it("makes the same move from where it is", () => {
    expect(following([0, -50, 400, -50], [0, 0, 400, 0], [100, 200, 500, 200])).toEqual([100, 150, 500, 150]);
  });
  it("turns and grows along", () => {
    // Twice as large and turned by a quarter.
    expect(following([0, 10, 100, 10], [0, 0, 100, 0], [0, 0, 0, 200])).toEqual([-20, 0, -20, 200]);
    const [from, to]: Segment[] = [[30, 40, 260, 90], [500, 20, 380, 270]] as Segment[];
    expect(following(to!, to!, from!)).toEqual(from);
  });
});

it("tells which walls are on something", () => {
  expect(wallsOn(room, [box(0, -50, 400, 100)])).toEqual([room[0]]);
  expect(wallsOn(room, [box(0, -50, 200, 100)])).toEqual([]);
});

describe("openings", () => {
  it("finds the wall under the pointer", () => {
    expect(wallAt(room, { x: 200, y: 8 }, 10)!._id).toBe("n");
    expect(wallAt(room, { x: 200, y: 80 }, 10)).toBeNull();
  });
  it("a chain ends at the corner of a room", () => expect(chainOf(room, room[0]!).links).toHaveLength(1));
  it("puts a door into a wall", () => {
    const { before, after, opening } = openWall(chainOf(room, room[0]!), 100, 200, { door: 1 }, newId)!;
    expect(before.map((w) => w._id)).toEqual(["n"]);
    expect(after.map((w) => w.c)).toEqual([[0, 0, 100, 0], [200, 0, 400, 0], [100, 0, 200, 0]]);
    expect(opening).toMatchObject({ door: 1 });
    expect(new Set(after.map((w) => w._id)).size).toBe(3);
  });
  it("goes over the joints of a wall that was divided before, whichever way its pieces run", () => {
    const pieces = [wall("a", [100, 0, 0, 0]), wall("b", [100, 0, 200, 0], { door: 1 }), wall("c", [300, 0, 200, 0])];
    const chain = chainOf(pieces, pieces[1]!);
    expect(chain.length).toBe(300);
    const from = distanceOn(chain, { x: 50, y: 5 });
    const to = distanceOn(chain, { x: 250, y: -5 });
    const { after, opening } = openWall(chain, Math.min(from, to), Math.max(from, to), { door: 0 }, newId)!;
    expect(opening).toMatchObject({ _id: "b", door: 0 });
    expect(after).toHaveLength(3);
    expect(after.map((w) => Math.abs(w.c[2] - w.c[0])).sort((a, b) => a - b)).toEqual([50, 50, 200]);
  });
  it("cuts a straight door into a cave wall made of short pieces", () => {
    const points = Array.from({ length: 21 }, (_, i) => [Math.round(Math.cos(i / 10) * 500), Math.round(Math.sin(i / 10) * 500)]);
    const cave = points.slice(1).map((p, i) => wall(`c${i}`, [points[i]![0]!, points[i]![1]!, p[0]!, p[1]!]));
    const chain = chainOf(cave, cave[10]!);
    expect(chain.links).toHaveLength(20);
    const { before, after, opening } = openWall(chain, 420, 540, { door: 1 }, newId)!;
    expect(before.length).toBeGreaterThan(1);
    expect(Math.hypot(opening.c[2] - opening.c[0], opening.c[3] - opening.c[1])).toBeGreaterThan(110);
    expect(new Set(after.map((w) => w._id)).size).toBe(after.length);
    const middle = pointOn(chain, 480);
    expect(distanceOn(chain, middle)).toBeCloseTo(480, 0);
  });
  it("a ring of walls ends somewhere", () => {
    const ring = Array.from({ length: 12 }, (_, i) => {
      const p = (k: number) => [Math.round(Math.cos((k * Math.PI) / 6) * 300), Math.round(Math.sin((k * Math.PI) / 6) * 300)] as const;
      return wall(`r${i}`, [...p(i), ...p(i + 1)]);
    });
    expect(chainOf(ring, ring[3]!)).toMatchObject({ closed: true });
    expect(chainOf(ring, ring[3]!).links).toHaveLength(12);
  });
});

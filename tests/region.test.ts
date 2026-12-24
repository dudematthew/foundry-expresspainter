import { describe, expect, it } from "vitest";
import { closeHoles, growUnder, outlineOf, regionAt, touchesEdge } from "../src/core/region";

/** `#` is a line, everything else is free. */
function picture(rows: string[]) {
  const [width, height] = [rows[0]!.length, rows.length];
  const text = rows.join("");
  const free = Uint8Array.from(text, (c) => (c === "#" ? 0 : 1));
  const at = (x: number, y: number) => y * width + x;
  const draw = (region: Uint8Array) => rows.map((row, y) => [...row].map((c, x) => (region[at(x, y)] ? "o" : c)).join(""));
  return { free, size: { width, height }, at, draw, none: new Uint8Array(free.length) };
}
const count = (region: Uint8Array) => region.reduce((sum, v) => sum + v, 0);

/** A room of 40 by 30 in the middle of a map, with an opening in its right side. */
function room(opening: number) {
  return picture(
    Array.from({ length: 80 }, (_, y) =>
      Array.from({ length: 120 }, (_, x) => {
        const onEdge = ((x === 20 || x === 61) && y >= 20 && y <= 51) || ((y === 20 || y === 51) && x >= 20 && x <= 61);
        return onEdge && !(x === 61 && y >= 30 && y < 30 + opening) ? "#" : ".";
      }).join(""),
    ),
  );
}

describe("finding what to fill", () => {
  it("stays inside an outline", () => {
    const { free, size, at } = room(0);
    const region = regionAt(free, size, at(40, 35), 0);
    expect(count(region)).toBe(40 * 30);
    expect(touchesEdge(region, size)).toBe(false);
    expect(touchesEdge(regionAt(free, size, at(2, 2), 0), size)).toBe(true);
  });

  it("closes an opening that is narrow enough, right where it is", () => {
    const { free, size, at } = room(8);
    expect(touchesEdge(regionAt(free, size, at(40, 35), 0), size)).toBe(true);
    const region = regionAt(free, size, at(40, 35), 12);
    expect(touchesEdge(region, size)).toBe(false);
    expect(Math.abs(count(region) - 40 * 30)).toBeLessThan(40);
    // The corners belong to the room as well.
    for (const [x, y] of [[21, 21], [60, 21], [21, 50], [60, 50]]) expect(region[at(x!, y!)]).toBe(1);
    // And from the outside it is the other way round.
    const outside = regionAt(free, size, at(100, 35), 12);
    expect(outside[at(40, 35)]).toBe(0);
    expect(outside[at(5, 70)]).toBe(1);
  });

  it("goes through an opening that is wider", () => {
    const { free, size, at } = room(20);
    expect(touchesEdge(regionAt(free, size, at(40, 35), 12), size)).toBe(true);
  });

  it("fills a place that is narrower than the gap", () => {
    const { free, size, at, draw } = picture(["#########", "#.......#", "#.......#", "#########"]);
    expect(draw(regionAt(free, size, at(3, 1), 20))).toEqual(["#########", "#ooooooo#", "#ooooooo#", "#########"]);
  });

  it("doesn't slip through a diagonal line", () => {
    const { free, size, at, draw } = picture(["..#..", ".#...", "#....", ".....", "....."]);
    expect(draw(regionAt(free, size, at(0, 0), 0))[0]).toBe("oo#..");
  });

  it("does nothing on a line", () => {
    const { free, size, at } = room(0);
    expect(count(regionAt(free, size, at(20, 30), 0))).toBe(0);
  });
});

describe("the edge of a fill", () => {
  it("goes under a line but not across it", () => {
    const { free, size, at, draw } = picture(["..###..", "..###..", "..###.."]);
    const region = regionAt(free, size, at(0, 1), 0);
    const covered = Uint8Array.from(free, (v) => 1 - v);
    growUnder(region, free, covered, size, 9);
    expect(draw(region)[1]).toBe("ooooo..");
  });

  it("goes only a hair further where nothing covers it", () => {
    const { free, size, at, draw, none } = picture(["..###..", "..###.."]);
    const region = regionAt(free, size, at(0, 1), 0);
    growUnder(region, free, none, size, 9);
    expect(draw(region)[1]).toBe("ooo##..");
  });

  it("closes holes that nobody sees and keeps the others", () => {
    const { free, size, at, none } = picture(["........", ".##.....", ".##.###.", "....###.", "....###.", "........"]);
    const region = regionAt(free, size, at(0, 0), 0);
    const covered = new Uint8Array(none);
    for (const [x, y] of [[1, 1], [2, 1], [1, 2], [2, 2]]) covered[at(x!, y!)] = 1;
    closeHoles(region, covered, size, 0);
    expect(region[at(1, 1)]).toBe(1);
    expect(region[at(5, 3)]).toBe(0);
    closeHoles(region, none, size, 10);
    expect(region[at(5, 3)]).toBe(1);
  });

  it("gives the outline and the holes, exactly along the pixels", () => {
    const { free, size, at } = picture(["##########", "#........#", "#..##....#", "#..##....#", "#........#", "##########"]);
    const found = outlineOf(regionAt(free, size, at(1, 1), 0), size, 0.8)!;
    const xs = found.outline.map((p) => p.x);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([1, 9]);
    expect(found.holes).toHaveLength(1);
    expect(outlineOf(new Uint8Array(60), size, 1)).toBeNull();
  });
});

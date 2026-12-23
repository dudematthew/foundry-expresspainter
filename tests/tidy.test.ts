import { describe, expect, it, vi } from "vitest";
import { encodePoints } from "../src/core/codec";
import { prepareOp, type PreparedOp } from "../src/core/prepare";
import { tidy } from "../src/core/tidy";

const line = (id: string, t: number, y: number, erase = false): PreparedOp =>
  prepareOp(id, {
    k: "stroke", brush: "marker", paint: "#000000", size: 10, a: 1, soft: 0, smooth: 0, t, ...(erase && { erase }),
    pts: encodePoints([{ x: 0, y }, { x: 100, y }]),
  });
/** Whether something is erased is a question of pixels, which the browser tests look at. Here it is given. */
const erased = (...ids: string[]) => (item: PreparedOp) => ids.includes(item.id);

describe("tidying up after the eraser", () => {
  it("drops what is erased, and the stroke that did it if nothing else is there", () =>
    expect(tidy([line("a", 1, 0)], line("e", 2, 0, true), 80, erased("a"))).toEqual({ gone: ["a"], needed: false }));
  it("keeps the stroke while something else is still under it", () =>
    expect(tidy([line("a", 1, 0), line("b", 2, 8)], line("e", 3, 4, true), 80, erased("a"))).toEqual({ gone: ["a"], needed: true }));
  it("ignores an eraser stroke on empty paper", () =>
    expect(tidy([line("a", 1, 500)], line("e", 2, 0, true), 80, erased())).toEqual({ gone: [], needed: false }));
  it("clears older eraser strokes that have nothing left below them", () =>
    expect(tidy([line("a", 1, 0), line("old", 2, 0, true)], line("e", 3, 0, true), 80, erased("a"))).toEqual({ gone: ["a", "old"], needed: false }));
  it("doesn't keep an eraser stroke for something drawn after it", () =>
    expect(tidy([line("a", 1, 0), line("old", 2, 0, true), line("later", 3, 0)], line("e", 4, 300, true), 80, erased())).toEqual({ gone: [], needed: false }));
  it("only looks at what the new stroke reaches", () => {
    const look = vi.fn(() => false);
    tidy([line("far", 1, 500), line("near", 2, 5)], line("e", 3, 0, true), 80, look);
    expect(look).toHaveBeenCalledTimes(1);
  });
  it("shows each thing only the eraser strokes that came after it", () => {
    const look = vi.fn((_item: PreparedOp, _erasers: readonly PreparedOp[]) => false);
    tidy([line("old", 1, 0, true), line("a", 2, 0)], line("e", 3, 0, true), 80, look);
    expect(look.mock.calls[0]![1].map((o) => o.id)).toEqual(["e"]);
  });
  it("leaves things as they are when it runs out of time", () =>
    expect(tidy([line("a", 1, 0)], line("e", 2, 0, true), -1, erased("a"))).toEqual({ gone: [], needed: true }));
});

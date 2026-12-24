import { contours } from "d3-contour";
import simplify from "simplify-js";
import type { Point } from "./types";

/** Finding an area to fill in a small picture, pixel by pixel. */

export interface Grid {
  readonly width: number;
  readonly height: number;
}

/** `roomy` tells if there was room for the gap at all. If not, this is simply everything in reach. */
export type Region = Uint8Array & { roomy: boolean };

/** The pixels left, right, above and below. */
function eachSide(i: number, width: number, count: number, visit: (n: number) => void): void {
  const x = i % width;
  if (x > 0) visit(i - 1);
  if (x < width - 1) visit(i + 1);
  if (i >= width) visit(i - width);
  if (i + width < count) visit(i + width);
}

/** Distances are counted in thirds of a pixel, which is close to true for diagonals too. */
const STRAIGHT = 3;
const DIAGONAL = 4;

/**
 * The free pixels around a starting point, stopping at openings that are narrower than `gap`.
 *
 * Hand-drawn outlines rarely close, and rooms have doorways. So this first finds the places with some room to move,
 * then divides everything else among them by distance. The border between two of them ends up in the opening.
 * @param reach  How far to go from the open places, compared with the gap.
 */
export function regionAt(free: Uint8Array, { width, height }: Grid, start: number, gap: number, reach = Infinity, room = distances(free, { width, height })): Region {
  const region = new Uint8Array(free.length);
  if (!free[start]) return Object.assign(region, { roomy: false });
  const flood = (seeds: number[], open: (i: number) => boolean, visit: (i: number) => void) => {
    const stack = seeds;
    while (stack.length) {
      const i = stack.pop()!;
      eachSide(i, width, free.length, (n) => {
        if (!open(n)) return;
        visit(n);
        stack.push(n);
      });
    }
  };
  const everything = (): Region => {
    region[start] = 1;
    flood([start], (i) => !!free[i] && !region[i], (i) => (region[i] = 1));
    return Object.assign(region, { roomy: false });
  };
  if (gap < 2) return everything();

  const wide = (gap / 2) * STRAIGHT;
  const owner = new Int32Array(free.length);
  const taken = new Uint8Array(free.length);
  const far = reach * wide;
  const buckets: number[][] = [[], [], [], [], []];
  let owners = 0;
  for (let i = 0; i < free.length; i++) {
    if (room[i]! <= wide || owner[i]) continue;
    const claim = (n: number) => {
      owner[n] = owners;
      // From the middle of such a place there is nowhere to go.
      if (room[n]! > wide + 2 * DIAGONAL) taken[n] = 1;
      else buckets[0]!.push(n);
    };
    owners++;
    claim(i);
    flood([i], (n) => room[n]! > wide && !owner[n], claim);
  }
  // Everything grows at the same speed until it meets something else.
  for (let distance = 0, idle = 0; idle < 5 && distance <= far; distance++) {
    const now = buckets[distance % 5]!;
    buckets[distance % 5] = [];
    idle = now.length ? 0 : idle + 1;
    for (const i of now) {
      if (taken[i]) continue;
      taken[i] = 1;
      const x = i % width;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const n = i + dy * width + dx;
          if ((!dx && !dy) || x + dx < 0 || x + dx >= width || n < 0 || n >= free.length || !free[n] || taken[n]) continue;
          // Not through the crack between two pixels that touch at a corner.
          if (dx && dy && !free[i + dx] && !free[i + dy * width]) continue;
          if (owner[n]) continue;
          const next = distance + (dx && dy ? DIAGONAL : STRAIGHT);
          owner[n] = owner[i]!;
          buckets[next % 5]!.push(n);
        }
      }
    }
  }
  const mine = owner[start];
  // There was no room to move at all, as inside a narrow outline.
  if (!mine || !taken[start]) return everything();
  for (let i = 0; i < free.length; i++) region[i] = owner[i] === mine && taken[i] ? 1 : 0;
  return Object.assign(region, { roomy: true });
}

/**
 * How far each free pixel is from the nearest one that isn't.
 * The edge of the picture is no obstacle, or a road along it would count as narrow.
 */
export function distances(free: Uint8Array, { width, height }: Grid): Uint16Array {
  const out = new Uint16Array(free.length);
  const FAR = 60_000;
  const pass = (from: number, to: number, step: number) => {
    for (let i = from; i !== to; i += step) {
      if (!free[i]) continue;
      const x = i % width;
      const [first, last] = [step > 0 ? x === 0 : x === width - 1, step > 0 ? x === width - 1 : x === 0];
      const back = i - step * width;
      const inside = back >= 0 && back < free.length;
      let best = step > 0 ? FAR : out[i]!;
      if (!first) best = Math.min(best, out[i - step]! + STRAIGHT);
      if (inside) {
        best = Math.min(best, out[back]! + STRAIGHT);
        if (!first) best = Math.min(best, out[back - step]! + DIAGONAL);
        if (!last) best = Math.min(best, out[back + step]! + DIAGONAL);
      }
      out[i] = Math.min(best, FAR);
    }
  };
  pass(0, width * height, 1);
  pass(width * height - 1, -1, -1);
  return out;
}

export function touchesEdge(region: Uint8Array, { width, height }: Grid): boolean {
  for (let x = 0; x < width; x++) if (region[x] || region[(height - 1) * width + x]) return true;
  for (let y = 0; y < height; y++) if (region[y * width] || region[y * width + width - 1]) return true;
  return false;
}

/**
 * Let a region reach a little under the lines around it, so that no gap shows along their soft edges.
 * It never crosses a line into more of the same, and goes further than one pixel only where something covers it.
 */
export function growUnder(region: Uint8Array, free: Uint8Array, covered: Uint8Array, { width }: Grid, steps: number): void {
  let edge: number[] = [];
  for (let i = 0; i < region.length; i++) {
    if (region[i] && !(region[i - 1] && region[i + 1] && region[i - width] && region[i + width])) edge.push(i);
  }
  for (let step = 0; step < steps && edge.length; step++) {
    const next: number[] = [];
    for (const i of edge) {
      eachSide(i, width, region.length, (n) => {
        if (region[n] || free[n] || (step && !covered[n])) return;
        region[n] = 1;
        next.push(n);
      });
    }
    edge = next;
  }
}

/** Fill up holes that nobody would see, because something covers them or because they are tiny. */
export function closeHoles(region: Uint8Array, covered: Uint8Array, { width, height }: Grid, smallest: number): void {
  const seen = new Uint8Array(region);
  const collect = (start: number): { pixels: number[]; open: boolean; hidden: boolean } => {
    const pixels = [start];
    let [open, hidden] = [false, true];
    seen[start] = 1;
    for (let at = 0; at < pixels.length; at++) {
      const i = pixels[at]!;
      const x = i % width;
      const y = (i - x) / width;
      if (!x || !y || x === width - 1 || y === height - 1) open = true;
      if (!covered[i]) hidden = false;
      eachSide(i, width, region.length, (n) => {
        if (seen[n]) return;
        seen[n] = 1;
        pixels.push(n);
      });
    }
    return { pixels, open, hidden };
  };
  for (let i = 0; i < region.length; i++) {
    if (seen[i]) continue;
    const { pixels, open, hidden } = collect(i);
    if (!open && (hidden || pixels.length < smallest)) for (const n of pixels) region[n] = 1;
  }
}

/** The outline of a region and of its holes, in pixels, with no more corners than needed. */
export function outlineOf(region: Uint8Array, { width, height }: Grid, tolerance: number): { outline: Point[]; holes: Point[][] } | null {
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let i = 0; i < region.length; i++) {
    if (!region[i]) continue;
    const x = i % width;
    const y = (i - x) / width;
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  if (x1 < 0) return null;
  // One empty pixel all around makes every outline close.
  const [w, h] = [x1 - x0 + 3, y1 - y0 + 3];
  const values = new Array<number>(w * h).fill(0);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (region[y * width + x]) values[(y - y0 + 1) * w + x - x0 + 1] = 1;
  const [shape] = contours().size([w, h]).smooth(false).thresholds([0.5])(values);
  const rings = (shape?.coordinates ?? []).map((polygon) => polygon.map((ring) => ring.map(([x, y]) => ({ x: x! - 1 + x0, y: y! - 1 + y0 }))));
  const [largest] = rings.sort(([a], [b]) => Math.abs(areaOf(b!)) - Math.abs(areaOf(a!)));
  if (!largest) return null;
  const [outline, ...holes] = largest.map((ring) => reduced(ring, tolerance));
  return { outline: outline!, holes: holes.filter((hole) => hole.length > 2) };
}

/** Simplifying keeps the ends, so start at two corners that are far apart. */
function reduced(ring: Point[], tolerance: number): Point[] {
  const open = ring.slice(0, -1);
  const farthest = (from: Point) => open.reduce((best, p, i) => (Math.hypot(p.x - from.x, p.y - from.y) > Math.hypot(open[best]!.x - from.x, open[best]!.y - from.y) ? i : best), 0);
  const a = farthest(open[0]!);
  const b = farthest(open[a]!);
  const [first, second] = a < b ? [a, b] : [b, a];
  const there = simplify(open.slice(first, second + 1), tolerance, true);
  const back = simplify([...open.slice(second), ...open.slice(0, first + 1)], tolerance, true);
  return [...there, ...back.slice(1, -1)];
}

function areaOf(ring: Point[]): number {
  let sum = 0;
  for (let i = 1; i < ring.length; i++) sum += ring[i - 1]!.x * ring[i]!.y - ring[i]!.x * ring[i - 1]!.y;
  return sum / 2;
}

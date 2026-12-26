import type { Point, Rect } from "./types";

/** Closer than this, two edges are meant to be the same. Saved points are rounded, and things get moved by hand. */
const SAME = 0.6;

/** The different values among some numbers, in order. */
export function distinct(values: readonly number[]): number[] {
  const found: number[] = [];
  for (const v of [...values].sort((a, b) => a - b)) if (!found.length || v - found.at(-1)! > SAME) found.push(v);
  return found;
}

const indexIn = (stops: readonly number[], v: number): number => {
  let [low, high] = [0, stops.length - 1];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (stops[middle]! < v - SAME) low = middle + 1;
    else high = middle;
  }
  return low;
};

/** An area made of rectangles, divided along all of their edges. That makes it easy to put together or take apart. */
export class Lattice {
  readonly #width: number;
  readonly #height: number;

  private constructor(
    private readonly xs: readonly number[],
    private readonly ys: readonly number[],
    private readonly on: Uint8Array,
  ) {
    this.#width = Math.max(0, xs.length - 1);
    this.#height = Math.max(0, ys.length - 1);
  }

  static #stops(rects: readonly Rect[]): [number[], number[]] {
    return [distinct(rects.flatMap(({ x, w }) => [x, x + w])), distinct(rects.flatMap(({ y, h }) => [y, y + h]))];
  }

  /** Everything in some rectangles, except what is in others. */
  static around(rects: readonly Rect[], without: readonly Rect[] = []): Lattice {
    const [xs, ys] = Lattice.#stops([...rects, ...without]);
    const on = new Uint8Array(Math.max(0, (xs.length - 1) * (ys.length - 1)));
    const set = (list: readonly Rect[], value: number) => {
      for (const { x, y, w, h } of list) {
        const [i0, i1, j0, j1] = [indexIn(xs, x), indexIn(xs, x + w), indexIn(ys, y), indexIn(ys, y + h)];
        for (let j = j0; j < j1; j++) on.fill(value, j * (xs.length - 1) + i0, j * (xs.length - 1) + i1);
      }
    };
    set(rects, 1);
    set(without, 0);
    return new Lattice(xs, ys, on);
  }

  /** The box around everything that is in only one of two areas, or null if they are the same. */
  static difference(a: readonly Rect[], b: readonly Rect[]): Rect | null {
    const parts = [...Lattice.around(a, b).rects, ...Lattice.around(b, a).rects];
    if (!parts.length) return null;
    const x = Math.min(...parts.map((r) => r.x));
    const y = Math.min(...parts.map((r) => r.y));
    return { x, y, w: Math.max(...parts.map((r) => r.x + r.w)) - x, h: Math.max(...parts.map((r) => r.y + r.h)) - y };
  }

  #at(i: number, j: number): boolean {
    return i >= 0 && j >= 0 && i < this.#width && j < this.#height && !!this.on[j * this.#width + i];
  }

  /** The same area with as few rectangles as is easily done, none of them overlapping. */
  get rects(): Rect[] {
    const found: Rect[] = [];
    /** Runs in the row above, by where they start and end. */
    let open = new Map<string, Rect>();
    for (let j = 0; j < this.#height; j++) {
      const row = new Map<string, Rect>();
      const [y, h] = [this.ys[j]!, this.ys[j + 1]! - this.ys[j]!];
      for (let i = 0; i < this.#width; i++) {
        if (!this.#at(i, j)) continue;
        const from = i;
        while (this.#at(i + 1, j)) i++;
        const key = `${from},${i}`;
        const above = open.get(key);
        const run = above ?? { x: this.xs[from]!, y, w: this.xs[i + 1]! - this.xs[from]!, h: 0 };
        run.h += h;
        if (!above) found.push(run);
        row.set(key, run);
      }
      open = row;
    }
    return found;
  }

  /** The rectangles of each part that hangs together, the largest part first. */
  get parts(): Rect[][] {
    const label = new Int32Array(this.on.length);
    const parts: Array<{ on: Uint8Array; size: number }> = [];
    for (let start = 0; start < this.on.length; start++) {
      if (!this.on[start] || label[start]) continue;
      const on = new Uint8Array(this.on.length);
      const stack = [start];
      label[start] = parts.length + 1;
      let size = 0;
      while (stack.length) {
        const at = stack.pop()!;
        on[at] = 1;
        const [i, j] = [at % this.#width, Math.floor(at / this.#width)];
        size += (this.xs[i + 1]! - this.xs[i]!) * (this.ys[j + 1]! - this.ys[j]!);
        for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
          const next = b * this.#width + a;
          if (!this.#at(a, b) || label[next]) continue;
          label[next] = parts.length + 1;
          stack.push(next);
        }
      }
      parts.push({ on, size });
    }
    return parts.sort((a, b) => b.size - a.size).map(({ on }) => new Lattice(this.xs, this.ys, on).rects);
  }

  /** The lines around it, clockwise, and counterclockwise around holes. Only corners, no points in between. */
  get outlines(): Point[][] {
    // Every edge between inside and outside, with the inside on its right.
    const next = new Map<number, number[]>();
    const columns = this.#width + 1;
    const add = (i0: number, j0: number, i1: number, j1: number) => {
      const from = j0 * columns + i0;
      next.set(from, [...(next.get(from) ?? []), j1 * columns + i1]);
    };
    for (let j = 0; j < this.#height; j++) {
      for (let i = 0; i < this.#width; i++) {
        if (!this.#at(i, j)) continue;
        if (!this.#at(i, j - 1)) add(i, j, i + 1, j);
        if (!this.#at(i + 1, j)) add(i + 1, j, i + 1, j + 1);
        if (!this.#at(i, j + 1)) add(i + 1, j + 1, i, j + 1);
        if (!this.#at(i - 1, j)) add(i, j + 1, i, j);
      }
    }
    const step = (from: number, to: number): Point => ({ x: Math.sign((to % columns) - (from % columns)), y: Math.sign(Math.floor(to / columns) - Math.floor(from / columns)) });
    const rings: Point[][] = [];
    for (const start of next.keys()) {
      while (next.get(start)?.length) {
        const ring: Point[] = [];
        let at = start;
        let heading: Point | null = null;
        let first: Point | null = null;
        do {
          const ways = next.get(at)!;
          // Where two corners touch, turning right stays with the one that this line goes around.
          const pick: number = ways.length > 1 && heading ? Math.max(0, ways.findIndex((to) => { const s = step(at, to); return heading!.x * s.y - heading!.y * s.x > 0; })) : 0;
          const to: number = ways.splice(pick, 1)[0]!;
          const s = step(at, to);
          if (!heading || heading.x !== s.x || heading.y !== s.y) ring.push({ x: this.xs[at % columns]!, y: this.ys[Math.floor(at / columns)]! });
          first ??= s;
          heading = s;
          at = to;
        } while (at !== start);
        // The start may lie in the middle of an edge.
        if (heading!.x === first!.x && heading!.y === first!.y) ring.shift();
        rings.push(ring);
      }
    }
    return rings;
  }
}

/** The outlines of an area made of rectangles, the largest first. */
export const outlinesOf = (rects: readonly Rect[]): Point[][] =>
  Lattice.around(rects).outlines.map((ring) => ({ ring, size: Math.abs(sizeOf(ring)) })).sort((a, b) => b.size - a.size).map(({ ring }) => ring);

function sizeOf(ring: readonly Point[]): number {
  let sum = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    sum += p.x * q.y - q.x * p.y;
  });
  return sum / 2;
}

/** One line through all the outlines, going to each and back the same way. It has the same inside. */
export function ringThrough(rings: readonly Point[][]): Point[] {
  const all = [...(rings[0] ?? [])];
  for (const ring of rings.slice(1)) {
    let [from, to, least] = [0, 0, Infinity];
    all.forEach((p, i) => ring.forEach((q, j) => {
      const distance = (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
      if (distance < least) [from, to, least] = [i, j, distance];
    }));
    all.splice(from + 1, 0, ...ring.slice(to), ...ring.slice(0, to + 1), all[from]!);
  }
  return all;
}

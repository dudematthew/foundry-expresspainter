import type { Point, Rect } from "./types";

/**
 * The scatter brush: many small drawings of the same kind, each a little different. A stroke stores only where they
 * are and a seed. Everything else follows from those, so it looks the same for every player.
 */

export const THINGS = ["tree", "pine", "bush", "grass", "rock", "rubble"] as const;
export type Thing = (typeof THINGS)[number];

interface Kind {
  /** Sizes from here to there, compared with the size of the brush. */
  sizes: readonly [number, number];
  /** How far it can be turned from upright. */
  turn: number;
  /** How far its shadow falls. */
  shadow: number;
  /** Width of its outline, and how dark that is. */
  line: number;
  dark: number;
  draw(random: () => number): Sketch;
}

/** One drawing, about one unit wide, around the origin. */
interface Sketch {
  outline: Path2D;
  /** Lighter and darker parts. `lift` moves them toward the light, which comes from the same side for all. */
  shades: Array<{ path: Path2D; light: number; lift: number; line?: boolean }>;
  /** Details drawn with a thin line. */
  lines?: Path2D;
}

/** A drawing and where it goes. */
export interface Scattered {
  x: number;
  y: number;
  scale: number;
  angle: number;
  /** Lighter than the others if above zero, darker below. */
  tint: number;
  sketch: Sketch;
  kind: Kind;
}

/** How much larger than the brush size one of them can be. */
export const LARGEST = 1.3;
const VARIANTS = 10;
const TURN = Math.PI * 2;

/** The same row of numbers in 0..1 for the same seed. */
export function randomFrom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const around = (angle: number, radius: number): [number, number] => [Math.cos(angle) * radius, Math.sin(angle) * radius];

/** A closed line around the middle, through a radius for each step. */
function ring(radii: readonly number[], path = new Path2D(), start = 0): Path2D {
  radii.forEach((radius, i) => path[i ? "lineTo" : "moveTo"](...around(start + (i / radii.length) * TURN, radius)));
  path.closePath();
  return path;
}

/** Bulges side by side, like a crown of leaves. */
function crown(random: () => number, bulges: number, radius: number): Path2D {
  const path = new Path2D();
  const joints = Array.from({ length: bulges }, (_, i) => ({
    angle: ((i + (random() - 0.5) * 0.45) / bulges) * TURN,
    radius: radius * (0.76 + random() * 0.14),
  }));
  path.moveTo(...around(joints[0]!.angle, joints[0]!.radius));
  joints.forEach((from, i) => {
    const to = joints[(i + 1) % bulges]!;
    const next = to.angle + (i === bulges - 1 ? TURN : 0);
    const out = radius * (1.12 + random() * 0.14);
    path.bezierCurveTo(...around(from.angle + 0.02, out), ...around(next - 0.02, out), ...around(to.angle, to.radius));
  });
  path.closePath();
  return path;
}

/** Short bent strokes, as an illustrator would hint at leaves. */
function leaves(random: () => number, count: number, reach: number, size: number): Path2D {
  const path = new Path2D();
  for (let i = 0; i < count; i++) {
    const [x, y] = around(((i + random() * 0.7) / count) * TURN, reach * (0.35 + random() * 0.65));
    const angle = Math.atan2(y, x) + (random() - 0.5) * 0.8;
    const half = 0.8 + random() * 0.3;
    path.moveTo(x + Math.cos(angle - half) * size, y + Math.sin(angle - half) * size);
    path.arc(x, y, size, angle - half, angle + half);
  }
  return path;
}

function spikes(random: () => number, count: number, outer: number, inner: number, start: number): Path2D {
  return ring(Array.from({ length: count * 2 }, (_, i) => (i % 2 ? inner : outer) * (0.9 + random() * 0.18)), undefined, start);
}

/** Corners of a stone, a little longer than wide. */
function stone(random: () => number, corners: number, flat: number): Array<[number, number]> {
  return Array.from({ length: corners }, (_, i) => {
    const [x, y] = around(((i + (random() - 0.5) * 0.55) / corners) * TURN, 0.42 + random() * 0.09);
    return [x, y * flat];
  });
}

const through = (points: ReadonlyArray<readonly [number, number]>, scale = 1): Path2D => {
  const path = new Path2D();
  points.forEach(([x, y], i) => path[i ? "lineTo" : "moveTo"](x * scale, y * scale));
  path.closePath();
  return path;
};

const KINDS: Record<Thing, Kind> = {
  tree: {
    sizes: [0.72, 1.25], turn: Math.PI, shadow: 0.07, line: 0.03, dark: 0.75,
    draw(random) {
      return {
        outline: crown(random, 9 + Math.floor(random() * 4), 0.44),
        shades: [
          { path: crown(random, 8, 0.31), light: 0.13, lift: 0.055 },
          { path: crown(random, 6, 0.17), light: 0.14, lift: 0.1 },
        ],
        lines: leaves(random, 9, 0.33, 0.06),
      };
    },
  },
  pine: {
    sizes: [0.72, 1.2], turn: Math.PI, shadow: 0.08, line: 0.028, dark: 0.75,
    draw(random) {
      const count = 10 + Math.floor(random() * 3);
      const start = random();
      const tier = (i: number, outer: number, inner: number) => spikes(random, count - i, outer, inner, start + i * 0.17);
      return {
        outline: tier(0, 0.48, 0.32),
        shades: [
          { path: tier(1, 0.34, 0.21), light: 0.12, lift: 0.015, line: true },
          { path: tier(2, 0.2, 0.11), light: 0.13, lift: 0.03, line: true },
        ],
      };
    },
  },
  bush: {
    sizes: [0.65, 1.25], turn: Math.PI, shadow: 0.04, line: 0.04, dark: 0.7,
    draw(random) {
      const outline = new Path2D();
      const flat = 0.72 + random() * 0.25;
      outline.addPath(crown(random, 5 + Math.floor(random() * 3), 0.43), new DOMMatrix([1, 0, 0, flat, 0, 0]));
      const top = new Path2D();
      top.addPath(crown(random, 5, 0.25), new DOMMatrix([1, 0, 0, flat, 0, 0]));
      return { outline, shades: [{ path: top, light: 0.15, lift: 0.05 }], lines: leaves(random, 5, 0.24, 0.07) };
    },
  },
  grass: {
    sizes: [0.7, 1.25], turn: 0.35, shadow: 0, line: 0.03, dark: 0.45,
    draw(random) {
      const outline = new Path2D();
      const count = 5 + Math.floor(random() * 3);
      for (let i = 0; i < count; i++) {
        const lean = (i / (count - 1) - 0.5) * 2;
        const foot = lean * 0.13;
        const height = 0.92 - Math.abs(lean) * 0.38 - random() * 0.16;
        const [tipX, tipY] = [lean * (0.38 + random() * 0.1), 0.45 - height];
        const [midX, midY] = [foot + lean * 0.06, 0.45 - height * 0.6];
        outline.moveTo(foot - 0.045, 0.45);
        outline.quadraticCurveTo(midX - 0.045, midY, tipX, tipY);
        outline.quadraticCurveTo(midX + 0.045, midY, foot + 0.045, 0.45);
        outline.closePath();
      }
      return { outline, shades: [] };
    },
  },
  rock: {
    sizes: [0.5, 1.3], turn: Math.PI, shadow: 0.06, line: 0.035, dark: 0.8,
    draw(random) {
      const points = stone(random, 7 + Math.floor(random() * 3), 0.72 + random() * 0.25);
      const lines = new Path2D();
      // Edges from the flat top down to some of the corners.
      points.forEach(([x, y], i) => {
        if (i % 3 !== 0) return;
        lines.moveTo(x * 0.98, y * 0.98);
        lines.lineTo(x * 0.62 + (random() - 0.5) * 0.05, y * 0.62 + (random() - 0.5) * 0.05);
      });
      return { outline: through(points), shades: [{ path: through(points, 0.62), light: 0.2, lift: 0.045 }], lines };
    },
  },
  rubble: {
    sizes: [0.35, 1.3], turn: Math.PI, shadow: 0.07, line: 0.06, dark: 0.7,
    draw(random) {
      const points = stone(random, 5 + Math.floor(random() * 2), 0.65 + random() * 0.3);
      return { outline: through(points), shades: [{ path: through(points, 0.5), light: 0.2, lift: 0.07 }] };
    },
  },
};

const sketches = new Map<string, Sketch>();

/** What is at a point of a scatter stroke. The same index and seed always give the same drawing. */
export function scatteredAt({ x, y }: Point, index: number, seed: number, thing: Thing | undefined, size: number): Scattered {
  // A newer version may know things that this one doesn't.
  const name = thing && KINDS[thing] ? thing : "rock";
  const kind = KINDS[name];
  const random = randomFrom(Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b));
  random(); // Neighboring seeds start out alike.
  const variant = Math.floor(random() * VARIANTS);
  const key = `${name}${variant}`;
  let sketch = sketches.get(key);
  if (!sketch) sketches.set(key, (sketch = kind.draw(randomFrom(variant * 7919 + 17))));
  const [small, large] = kind.sizes;
  return {
    x, y, kind, sketch,
    scale: size * (small + (large - small) * random()),
    angle: (random() * 2 - 1) * kind.turn,
    tint: (random() - 0.5) * 0.24,
  };
}

/** Its outline where it goes. */
export function outlineAt({ x, y, scale, angle, sketch }: Scattered, path = new Path2D()): Path2D {
  path.addPath(sketch.outline, placed(x, y, scale, angle));
  return path;
}

const placed = (x: number, y: number, scale: number, angle: number): DOMMatrix => {
  const [c, s] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
  return new DOMMatrix([c, s, -s, c, x, y]);
};

/**
 * Draw one. A texture stays where it is on the map, however the things on it are turned.
 * @param turned  How far the canvas is turned already, so that the light can still come from the same side.
 */
export function drawScattered(ctx: CanvasRenderingContext2D, item: Scattered, style: string | CanvasPattern, turned: number): void {
  const { x, y, scale, angle, tint, sketch, kind } = item;
  // From the top left.
  const light = (by: number) => {
    const [dx, dy] = around(-Math.PI * 0.75 - turned, by * scale);
    return [x + dx, y + dy] as const;
  };
  const at = (path: Path2D, lift: number) => {
    const moved = new Path2D();
    moved.addPath(path, placed(...light(lift), scale, angle));
    return moved;
  };
  const shade = (amount: number) => (amount > 0 ? `rgb(255 255 255 / ${amount})` : `rgb(0 0 0 / ${-amount})`);
  const outline = at(sketch.outline, 0);
  if (kind.shadow) {
    ctx.fillStyle = shade(-0.28);
    ctx.fill(at(sketch.outline, -kind.shadow));
  }
  ctx.fillStyle = style;
  ctx.fill(outline);
  ctx.fillStyle = shade(tint);
  ctx.fill(outline);
  ctx.lineWidth = kind.line * scale * 0.7;
  for (const { path, light: amount, lift, line } of sketch.shades) {
    const part = at(path, lift);
    ctx.fillStyle = shade(amount);
    ctx.fill(part);
    if (!line) continue;
    ctx.strokeStyle = shade(-0.4);
    ctx.stroke(part);
  }
  if (sketch.lines) {
    ctx.strokeStyle = shade(-0.38);
    ctx.stroke(at(sketch.lines, 0));
  }
  ctx.lineWidth = kind.line * scale;
  ctx.strokeStyle = shade(-kind.dark);
  ctx.stroke(outline);
}

export interface Spreading {
  /** The size of the brush. */
  size: number;
  /** How far things land from the pointer, compared with their size. */
  spread: number;
  /** From 0 for a few to 1 for a thicket. */
  density: number;
  /** Nothing lands outside of this, unless the pointer started there. */
  map: Rect;
}

const isOn = ({ x, y, w, h }: Rect, p: Point): boolean => p.x >= x && p.y >= y && p.x <= x + w && p.y <= y + h;

/** How close two of them can get, compared with their size. */
const gapOf = (density: number): number => 0.5 * 6 ** (1 - density);

/**
 * Finds places for things while the pointer moves. None land closer together than the density allows, so going over
 * the same spot again fills what is still empty and then stops.
 */
export class Scattering {
  readonly points: Point[] = [];
  readonly #gap: number;
  readonly #reach: number;
  readonly #cells = new Map<string, Point[]>();
  readonly #map: Rect | null;
  #at: Point;
  /** How far the pointer moved since something was last tried. */
  #moved = 0;

  constructor({ size, spread, density, map }: Spreading, start: Point, private readonly random: () => number = Math.random) {
    this.#gap = Math.max(size * gapOf(density), 2);
    this.#reach = size * spread;
    this.#at = start;
    this.#map = isOn(map, start) ? map : null;
    // A click puts one exactly where it points.
    this.#place(start);
  }

  /** Move the pointer there. Returns what is new. */
  to(point: Point): Point[] {
    const before = this.points.length;
    const from = this.#at;
    const length = Math.hypot(point.x - from.x, point.y - from.y);
    // Enough tries at each step to fill the whole width in one go.
    const step = this.#gap / 4;
    const tries = Math.ceil((this.#reach / this.#gap) * 1.5) + 1;
    for (let done = step - this.#moved; done <= length; done += step) {
      const [x, y] = [from.x + ((point.x - from.x) * done) / length, from.y + ((point.y - from.y) * done) / length];
      for (let i = 0; i < tries; i++) {
        const [dx, dy] = around(this.random() * TURN, Math.sqrt(this.random()) * this.#reach);
        this.#place({ x: x + dx, y: y + dy });
      }
    }
    this.#moved = (this.#moved + length) % step;
    this.#at = point;
    return this.points.slice(before);
  }

  #place(point: Point): void {
    if (this.#map && !isOn(this.#map, point)) return;
    const { x, y } = point;
    const [i, j] = [Math.floor(x / this.#gap), Math.floor(y / this.#gap)];
    for (let a = i - 1; a <= i + 1; a++) {
      for (let b = j - 1; b <= j + 1; b++) {
        if (this.#cells.get(`${a},${b}`)?.some((p) => Math.hypot(p.x - x, p.y - y) < this.#gap)) return;
      }
    }
    const cell = `${i},${j}`;
    this.#cells.set(cell, [...(this.#cells.get(cell) ?? []), { x, y }]);
    this.points.push({ x, y });
  }
}

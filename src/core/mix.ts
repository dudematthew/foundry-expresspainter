import { decodePoints } from "./codec";
import { chained, rotation, round, translation, type Matrix } from "./placement";
import type { Thing } from "./scatter";
import type { Op, Paint, Point, StrokeOp } from "./types";

/**
 * What a scatter stroke leaves behind. The stroke keeps every stamp once and otherwise only the places, however many
 * there are. Which stamp goes where, how large and how far turned all follow from its seed, so it's the same for
 * every player.
 */

interface Sized {
  /** How large it is, in the pixels of the scene it was made for. */
  w: number;
  h: number;
  /** How often it comes up, compared with the others. */
  share: number;
}
/** One of the built-in drawings. No two look the same. */
export interface ThingPiece extends Sized {
  thing: Thing;
  paint: Paint;
}
/** A stamp, drawn around the origin. */
export interface StampPiece extends Sized {
  ops: Op[];
  /** Does it have walls? Then it counts as something that walls stand on. */
  walled?: boolean;
}
export type Piece = ThingPiece | StampPiece;

export type ScatterOp = StrokeOp & { brush: "scatter"; mix: Piece[] };

export const isScatter = (op: Op): op is ScatterOp => op.k === "stroke" && op.brush === "scatter";
/** Was it scattered before there was a mix? No version was released with that, so it is only kept from doing harm. */
export const isOutdated = (op: Op): boolean => isScatter(op) && !Array.isArray(op.mix);
export const isThing = (piece: Piece): piece is ThingPiece => "thing" in piece;

export interface Item {
  piece: Piece;
  scale: number;
  angle: number;
  seed: number;
}

/** The same row of numbers in 0..1 for the same seed. */
export function randomFrom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FULL = Math.PI * 2;
/** Grass and the like would look odd lying on its side. */
const UPRIGHT: Partial<Record<Thing, number>> = { grass: 0.35 };

const sizeOf = ({ w, h }: Piece): number => Math.max(w, h);

/** How far across the largest can get, from corner to corner. That is the `size` of the stroke. */
export const acrossOf = ({ mix, vary = 0 }: Pick<ScatterOp, "mix" | "vary">): number =>
  round(Math.max(1, ...mix.map(sizeOf)) * Math.SQRT2 * (1 + vary), 100);

/** What is at one of its points. Null if there is nothing to scatter. */
export function itemAt(op: Omit<ScatterOp, "pts" | "t">, index: number, heading = 0): Item | null {
  const { mix, seed = 0, vary = 0, turn = 0, angle = 0 } = op;
  const random = randomFrom(Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b));
  random(); // Neighboring seeds start out alike.
  let left = random() * mix.reduce((sum, { share }) => sum + share, 0);
  const piece = mix.find(({ share }) => (left -= share) < 0) ?? mix.at(-1);
  if (!piece) return null;
  const scale = (op.size / acrossOf(op)) * (1 + vary) ** (random() * 2 - 1);
  const most = Math.min(turn * Math.PI, (isThing(piece) && UPRIGHT[piece.thing]) || Math.PI);
  return { piece, scale, angle: angle + heading * FULL + (random() * 2 - 1) * most, seed: Math.floor(random() * 1e6) };
}

/** How much room something needs. */
export const roomFor = (op: Omit<ScatterOp, "pts" | "t">, index: number): number => {
  const item = itemAt(op, index);
  return item ? sizeOf(item.piece) * item.scale : 1;
};

/** From a stamp around the origin to where it is on the map. A point's `p` is which way the line went there. */
export const matrixOf = ({ scale, angle }: Item, { x, y }: Point): Matrix =>
  chained(chained([scale, 0, 0, scale, 0, 0], rotation({ x: 0, y: 0 }, angle)), translation(x, y));

/** Everything a scatter stroke puts down. */
export const itemsOf = (op: ScatterOp, points = decodePoints(op.pts)): Array<{ item: Item; at: Point }> =>
  points.flatMap((at, i) => {
    const item = itemAt(op, i, at.p);
    return item ? [{ item, at }] : [];
  });

/* ---------------------------------------- Places ---------------------------------------- */

export interface Spreading {
  /** How wide the brush is. Things stay inside, so large ones land closer to the middle. */
  width: number;
  /** From 0 for a few to 1 for a thicket. */
  density: number;
  /** How much room the first, second, third … thing needs, and the most that any can need. */
  room: (index: number) => number;
  most: number;
  /** Remember which way the line goes. */
  follow?: boolean;
  /** Nothing lands outside of this, unless the pointer started there. */
  map: { x: number; y: number; w: number; h: number };
}

const isOn = ({ x, y, w, h }: Spreading["map"], p: Point): boolean => p.x >= x && p.y >= y && p.x <= x + w && p.y <= y + h;

/**
 * Finds places for things while the pointer moves. None land closer together than the density allows, so going over
 * the same spot again fills what is still empty and then stops.
 */
export class Scattering {
  readonly points: Point[] = [];
  readonly #rooms: number[] = [];
  /** The room for the one that is looking for a place. */
  #next: number | null = null;
  readonly #cells = new Map<string, number[]>();
  readonly #cell: number;
  /** How close two things can get, compared with the room they need. */
  readonly #close: number;
  readonly #map: Spreading["map"] | null;
  /** The pointer drags this along like something on a rope, which gives a steady direction. */
  #tail: Point;
  #heading: number | undefined;
  #at: Point;
  /** How far the pointer moved since something was last tried. */
  #moved = 0;

  constructor(private readonly how: Spreading, start: Point, private readonly random: () => number = Math.random) {
    this.#close = 0.5 * 6 ** (1 - how.density);
    this.#cell = Math.max(how.most * this.#close, 2);
    this.#at = this.#tail = start;
    this.#heading = how.follow ? 0 : undefined;
    this.#map = isOn(how.map, start) ? how.map : null;
    // A click puts one exactly where it points.
    this.#place(start);
  }

  /** Move the pointer there. Returns what is new. */
  to(point: Point): Point[] {
    const before = this.points.length;
    const from = this.#at;
    const length = Math.hypot(point.x - from.x, point.y - from.y);
    const turned = this.#pull(point);
    const last = this.#rooms.at(-1) ?? this.how.most;
    const gap = Math.max(last * this.#close, 2);
    const reach = Math.max(0, (this.how.width - last) / 2);
    // Enough tries at each step to fill the whole width in one go. In single file, the distances should be even.
    const step = gap / (reach ? 4 : 24);
    const tries = reach ? Math.ceil((reach / gap) * 1.5) + 1 : 1;
    for (let done = Math.max(0, step - this.#moved); done <= length; done += step) {
      const [x, y] = [from.x + ((point.x - from.x) * done) / length, from.y + ((point.y - from.y) * done) / length];
      for (let i = 0; i < tries; i++) {
        const own = Math.max(0, (this.how.width - this.#room) / 2);
        const [angle, far] = [this.random() * FULL, Math.sqrt(this.random()) * own];
        this.#place({ x: x + Math.cos(angle) * far, y: y + Math.sin(angle) * far });
      }
    }
    this.#moved = (this.#moved + length) % step;
    this.#at = point;
    return [...turned, ...this.points.slice(before)];
  }

  /** Which way does it go? The first thing was put down before anyone could know, so it is turned later. */
  #pull(point: Point): Point[] {
    if (!this.how.follow) return [];
    const [dx, dy] = [point.x - this.#tail.x, point.y - this.#tail.y];
    const [distance, rope] = [Math.hypot(dx, dy), Math.max(this.how.most / 4, 4)];
    if (distance <= rope) return [];
    const isFirst = this.#tail === this.points[0] || this.#heading === 0;
    this.#tail = { x: point.x - (dx / distance) * rope, y: point.y - (dy / distance) * rope };
    // Just above zero, as zero stands for not knowing yet.
    this.#heading = Math.max((Math.atan2(dy, dx) / FULL + 1) % 1, 1e-6);
    if (!isFirst || !this.points[0]) return [];
    this.points[0] = { ...this.points[0], p: this.#heading };
    return [this.points[0]];
  }

  get #room(): number {
    return (this.#next ??= this.how.room(this.points.length));
  }

  #place({ x, y }: Point): void {
    if (this.#map && !isOn(this.#map, { x, y })) return;
    const index = this.points.length;
    const room = this.#room;
    const [i, j] = [Math.floor(x / this.#cell), Math.floor(y / this.#cell)];
    for (let a = i - 1; a <= i + 1; a++) {
      for (let b = j - 1; b <= j + 1; b++) {
        for (const other of this.#cells.get(`${a},${b}`) ?? []) {
          const p = this.points[other]!;
          if (Math.hypot(p.x - x, p.y - y) < Math.max(((room + this.#rooms[other]!) / 2) * this.#close, 2)) return;
        }
      }
    }
    const cell = `${i},${j}`;
    this.#cells.set(cell, [...(this.#cells.get(cell) ?? []), index]);
    this.#rooms.push(room);
    this.#next = null;
    this.points.push(this.#heading === undefined ? { x, y } : { x, y, p: this.#heading });
  }
}

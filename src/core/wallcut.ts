import { apply, toWorld, type Matrix } from "./placement";
import { isPicture } from "./materials";
import { isScatter, isThing, itemsOf, matrixOf } from "./mix";
import { halfWidth, isErase, isFrame, isText, type PreparedOp } from "./prepare";
import { boundsOf, inPolygon, isDeepIn, isIn, pad, segmentHits } from "./rect";
import type { Point, Rect } from "./types";
import type { Segment } from "./walls";

/**
 * Walls belong to nothing: they are things lying on the map. So a tool that touches walls asks only which parts
 * of them are in the way, and everything else a wall knows (door, lock, sound) stays with its pieces.
 */

/** A Foundry wall as plain data, seen from the top-left corner of the scene like all paint. */
export interface Wall {
  _id: string;
  c: Segment;
  [key: string]: unknown;
}

/** Part of a wall, from 0 at its start to 1 at its end. */
export type Interval = readonly [from: number, to: number];

/** A place on the map: everything within an outline, or everything close to a line. */
export type Zone = { outline: readonly Point[] } | { line: readonly Point[]; reach: number };

/** A wall along the very edge of a selection belongs to it, as the edge of a room does. */
const RIM = 2;
/** Shorter pieces than this are only trouble. */
const SHORTEST = 3;

const lengthOf = ([x1, y1, x2, y2]: Segment): number => Math.hypot(x2 - x1, y2 - y1);
const at = ([x1, y1, x2, y2]: Segment, t: number): Point => ({ x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t });

/** The parts of a wall that are in a zone. */
export function partsIn(c: Segment, zone: Zone): Interval[] {
  return "outline" in zone ? partsInside(c, zone.outline) : partsNear(c, zone.line, zone.reach);
}

function partsInside(c: Segment, outline: readonly Point[]): Interval[] {
  const [a, b] = [at(c, 0), at(c, 1)];
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const square = dx * dx + dy * dy;
  if (!square || !outline.length) return [];
  const cuts = new Set([0, 1]);
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length]!;
    const [ex, ey] = [q.x - p.x, q.y - p.y];
    const cross = dx * ey - dy * ex;
    if (Math.abs(cross) > 1e-9) {
      const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / cross;
      const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / cross;
      if (t > 0 && t < 1 && u >= -1e-6 && u <= 1 + 1e-6) cuts.add(t);
    }
    // Where an edge runs along the wall, its corners are what divides it.
    const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / square;
    const foot = at(c, along);
    if (along > 0 && along < 1 && Math.hypot(foot.x - p.x, foot.y - p.y) <= RIM) cuts.add(along);
  });
  const stops = [...cuts].sort((x, y) => x - y);
  const inside: Interval[] = [];
  for (let i = 1; i < stops.length; i++) {
    const middle = at(c, (stops[i - 1]! + stops[i]!) / 2);
    if (inPolygon(middle, outline) || distanceTo(middle, outline, true) <= RIM) inside.push([stops[i - 1]!, stops[i]!]);
  }
  return tidyParts(inside, Math.sqrt(square));
}

function partsNear(c: Segment, line: readonly Point[], reach: number): Interval[] {
  const parts: Interval[] = [];
  if (line.length === 1) line = [line[0]!, line[0]!];
  for (let i = 1; i < line.length; i++) {
    const part = partInCapsule(c, line[i - 1]!, line[i]!, reach);
    if (part) parts.push(part);
  }
  return tidyParts(parts, lengthOf(c));
}

/** Where a wall is within reach of one straight piece of a stroke. That is a single part, since the shape is convex. */
function partInCapsule(c: Segment, p: Point, q: Point, reach: number): Interval | null {
  const found: number[] = [];
  const add = (from: number, to: number) => {
    const [t0, t1] = [Math.max(0, from), Math.min(1, to)];
    if (t0 <= t1) found.push(t0, t1);
  };
  const [ax, ay, bx, by] = c;
  const [dx, dy] = [bx - ax, by - ay];
  const square = dx * dx + dy * dy;
  if (!square) return null;
  for (const { x, y } of [p, q]) {
    const half = ((x - ax) * dx + (y - ay) * dy) / square;
    const rest = half * half - ((x - ax) ** 2 + (y - ay) ** 2 - reach * reach) / square;
    if (rest >= 0) add(half - Math.sqrt(rest), half + Math.sqrt(rest));
  }
  const length = Math.hypot(q.x - p.x, q.y - p.y);
  if (length) {
    // The straight part in between: along the piece from 0 to its length, and across it within reach.
    const [ux, uy] = [(q.x - p.x) / length, (q.y - p.y) / length];
    let [t0, t1] = [0, 1];
    const clip = (start: number, speed: number, low: number, high: number) => {
      if (Math.abs(speed) < 1e-12) {
        if (start < low || start > high) t1 = -1;
        return;
      }
      const [s, e] = [(low - start) / speed, (high - start) / speed];
      t0 = Math.max(t0, Math.min(s, e));
      t1 = Math.min(t1, Math.max(s, e));
    };
    clip((ax - p.x) * ux + (ay - p.y) * uy, dx * ux + dy * uy, 0, length);
    clip((ay - p.y) * ux - (ax - p.x) * uy, dy * ux - dx * uy, -reach, reach);
    if (t0 <= t1) add(t0, t1);
  }
  return found.length ? [Math.min(...found), Math.max(...found)] : null;
}

function distanceTo(p: Point, line: readonly Point[], closed: boolean): number {
  let least = Infinity;
  for (let i = closed ? 0 : 1; i < line.length; i++) {
    const a = line[(i || line.length) - 1]!;
    const b = line[i]!;
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const square = dx * dx + dy * dy;
    const t = square ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / square)) : 0;
    least = Math.min(least, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return least;
}

/** Join parts that touch, and leave out crumbs: tiny parts, and tiny gaps between them or at the ends. */
function tidyParts(parts: Interval[], length: number): Interval[] {
  const crumb = SHORTEST / length;
  const joined: Array<[number, number]> = [];
  for (const [from, to] of [...parts].sort((a, b) => a[0] - b[0])) {
    const last = joined.at(-1);
    if (last && from - last[1] < crumb) last[1] = Math.max(last[1], to);
    else joined.push([from < crumb ? 0 : from, to]);
  }
  for (const part of joined) if (part[1] > 1 - crumb) part[1] = 1;
  return joined.filter(([from, to]) => to - from >= crumb || (from === 0 && to === 1));
}

const rest = (parts: readonly Interval[]): Interval[] => {
  const stops = [0, ...parts.flat(), 1];
  const left: Interval[] = [];
  for (let i = 0; i < stops.length; i += 2) if (stops[i + 1]! > stops[i]!) left.push([stops[i]!, stops[i + 1]!]);
  return left;
};

/** Foundry walls have whole-pixel coordinates. */
const whole = ([a, b, c, d]: readonly number[]): Segment => [Math.round(a!), Math.round(b!), Math.round(c!), Math.round(d!)];

function piece(c: Segment, [from, to]: Interval): Segment {
  const [a, b] = [at(c, from), at(c, to)];
  return whole([a.x, a.y, b.x, b.y]);
}

export interface CutWalls {
  /** The walls that were in the way, as they were. */
  before: Wall[];
  /** What is left of them outside. */
  left: Wall[];
  /** The parts inside. */
  taken: Wall[];
}

/**
 * Divide walls at the edge of some zones.
 * A wall that is completely inside keeps its id, and so does the first piece of one that is not.
 */
export function cutWalls(walls: Iterable<Wall>, zones: readonly Zone[], newId: () => string): CutWalls {
  const result: CutWalls = { before: [], left: [], taken: [] };
  const places = measured(zones);
  for (const wall of walls) {
    const parts = partsInAny(wall.c, places);
    if (!parts.length) continue;
    result.before.push(wall);
    const left = rest(parts);
    left.forEach((part, i) => result.left.push({ ...wall, _id: i ? newId() : wall._id, c: piece(wall.c, part) }));
    for (const part of parts) {
      result.taken.push(left.length ? { ...wall, _id: newId(), c: piece(wall.c, part) } : wall);
    }
  }
  return result;
}

export function moveWall(wall: Wall, matrix: Matrix): Wall {
  const [a, b] = [apply(matrix, at(wall.c, 0)), apply(matrix, at(wall.c, 1))];
  return { ...wall, c: whole([a.x, a.y, b.x, b.y]) };
}

/** How far apart two walls can be and still count as the same one, if they are exactly alike otherwise. */
const SAME = 1.5;

/**
 * The parts of new walls where none is yet, so that building twice changes nothing.
 * @param near  Walls that run side by side within this distance become one, as between two rooms that nearly touch.
 */
export function withoutDoubles(segments: readonly Segment[], walls: Iterable<Wall>, near = SAME): Segment[] {
  const there = [...walls];
  /** Where a new wall gives way to one that was there. */
  const ends: Point[] = [];
  const left = segments.flatMap((c) => {
    const length = lengthOf(c);
    const along = (p: Point) => ((p.x - c[0]) * (c[2] - c[0]) + (p.y - c[1]) * (c[3] - c[1])) / length ** 2;
    const doubles = there.flatMap((wall): Interval[] => {
      const [a, b] = [at(wall.c, 0), at(wall.c, 1)];
      const slant = Math.abs((b.x - a.x) * (c[3] - c[1]) - (b.y - a.y) * (c[2] - c[0])) / (lengthOf(wall.c) * length || 1);
      const part = partInCapsule(c, a, b, slant < 0.1 ? Math.max(near, SAME) : SAME);
      if (!part) return [];
      // No further than where the other wall ends.
      const reach = [along(a), along(b)];
      const [from, to] = [Math.max(part[0], Math.min(...reach)), Math.min(part[1], Math.max(...reach))];
      // Where two walls merely cross, they share a few pixels. That is not a double.
      return (to - from) * length > 8 || to - from > 0.9 ? [[from, to]] : [];
    });
    const parts = tidyParts(doubles, length);
    for (const part of parts) ends.push(at(c, part[0]), at(c, part[1]));
    return rest(parts).map((part) => piece(c, part)).filter((c) => lengthOf(c) >= 1);
  });
  if (near <= SAME) return left;
  // The walls that met it have to reach the one that is there instead, or light and tokens would slip through.
  const joined = (p: Point): Point => {
    if (!ends.some((end) => Math.hypot(end.x - p.x, end.y - p.y) < SAME)) return p;
    let [best, least] = [p, near + SAME];
    for (const { c } of there) {
      const square = (c[2] - c[0]) ** 2 + (c[3] - c[1]) ** 2;
      const t = square ? ((p.x - c[0]) * (c[2] - c[0]) + (p.y - c[1]) * (c[3] - c[1])) / square : 0;
      const foot = at(c, Math.min(1, Math.max(0, t)));
      const distance = Math.hypot(foot.x - p.x, foot.y - p.y);
      if (distance < least) [best, least] = [foot, distance];
    }
    return best;
  };
  return left
    .map((c) => {
      const [a, b] = [joined(at(c, 0)), joined(at(c, 1))];
      return whole([a.x, a.y, b.x, b.y]);
    })
    .filter((c) => lengthOf(c) >= 1);
}

/** Is one wall what is left of another, or the other way round? */
export const isPartOf = (part: Segment, all: Segment): boolean =>
  lengthOf(part) < lengthOf(all) && [at(part, 0), at(part, 1)].every((p) => partInCapsule(all, p, p, SAME) !== null);

/** Where a wall goes when it follows another change: whatever took `from` to `to` also happens to `c`. */
export function following(c: Segment, from: Segment, to: Segment): Segment {
  const [ux, uy] = [from[2] - from[0], from[3] - from[1]];
  const [vx, vy] = [to[2] - to[0], to[3] - to[1]];
  const square = ux * ux + uy * uy;
  if (!square) return c;
  // Turning and resizing, as one complex number.
  const [re, im] = [(vx * ux + vy * uy) / square, (vy * ux - vx * uy) / square];
  const place = (x: number, y: number) => [to[0] + (x - from[0]) * re - (y - from[1]) * im, to[1] + (x - from[0]) * im + (y - from[1]) * re] as const;
  return whole([...place(c[0], c[1]), ...place(c[2], c[3])]);
}

/** Where something painted is, for the walls on it. `slack` allows for walls that only roughly follow its edge. */
export function zonesOf(item: PreparedOp, slack: number): Zone[] {
  const { op, spine, closed, extent, cuts } = item;
  // Nobody thinks of a label or a bush as something that stands on a wall.
  if (isErase(op) || isText(op)) return [];
  if (isScatter(op)) {
    return itemsOf(op, item.local).flatMap(({ item: found, at: p }) => {
      const { piece } = found;
      if (isThing(piece) || !piece.walled) return [];
      const [x, y, matrix] = [piece.w / 2 + slack, piece.h / 2 + slack, matrixOf(found, p)];
      return [{ outline: [[-x, -y], [x, -y], [x, y], [-x, y]].map(([x, y]) => toWorld(apply(matrix, { x: x!, y: y! }), item)) }];
    });
  }
  if (cuts.some(isFrame) || (op.k === "shape" && isPicture(op.fill))) return [{ outline: extent }];
  const edge = { line: closed ? [...spine, spine[0]!] : spine, reach: halfWidth(item) + slack };
  return op.k === "shape" && closed && op.fill ? [{ outline: spine }, edge] : [edge];
}

/** Zones with the space they take up, since most walls are nowhere near most of them. */
const measured = (zones: readonly Zone[]) =>
  zones.map((zone) => ({ zone, box: "outline" in zone ? pad(boundsOf(zone.outline), RIM + 1) : pad(boundsOf(zone.line), zone.reach + 1) }));

const partsInAny = (c: Segment, zones: ReturnType<typeof measured>): Interval[] => {
  const near = zones.filter(({ box }) => segmentHits(at(c, 0), at(c, 1), box));
  return near.length ? tidyParts(near.flatMap(({ zone }) => partsIn(c, zone)), lengthOf(c)) : [];
};

/** The walls that are mostly in one of these zones. */
export function wallsOn(walls: Iterable<Wall>, zones: readonly Zone[]): Wall[] {
  const places = measured(zones);
  return [...walls].filter(({ c }) => partsInAny(c, places).reduce((sum, [from, to]) => sum + to - from, 0) >= 0.8);
}

/* ---------------------------------------- Openings ---------------------------------------- */

/** Walls joined end to end without a sharp corner, to be treated as one long wall. */
export interface Chain {
  /** In order, each with whether it runs against the direction of the chain. */
  links: Array<{ wall: Wall; reversed: boolean; from: number; to: number }>;
  length: number;
  closed: boolean;
}

/** A bend sharper than this ends a chain, because a door doesn't go around a corner. */
const SHARP = Math.PI / 5;

/** The wall under a point, if there is one within reach, and where on it that is. */
export function wallAt(walls: Iterable<Wall>, p: Point, reach: number): Wall | null {
  let [best, least]: [Wall | null, number] = [null, reach];
  for (const wall of walls) {
    const distance = distanceTo(p, [at(wall.c, 0), at(wall.c, 1)], false);
    if (distance < least) [best, least] = [wall, distance];
  }
  return best;
}

export function chainOf(walls: Iterable<Wall>, start: Wall): Chain {
  const all = [...walls];
  const used = new Set([start._id]);
  const ends = (wall: Wall, reversed: boolean) => (reversed ? [at(wall.c, 1), at(wall.c, 0)] : [at(wall.c, 0), at(wall.c, 1)]) as [Point, Point];
  const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) <= 1.5;
  let closed = false;
  /** The one wall that goes on from the end of another. With two of them, there is no telling which. */
  const next = (wall: Wall, reversed: boolean) => {
    const [from, end] = ends(wall, reversed);
    const joined = all.flatMap((other) => {
      if (other === wall) return [];
      const [a, b] = ends(other, false);
      return near(a, end) ? [{ wall: other, reversed: false }] : near(b, end) ? [{ wall: other, reversed: true }] : [];
    });
    if (joined.length !== 1) return null;
    const [a, b] = ends(joined[0]!.wall, joined[0]!.reversed);
    const bend = Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(end.y - from.y, end.x - from.x);
    if (Math.abs(Math.atan2(Math.sin(bend), Math.cos(bend))) > SHARP) return null;
    if (used.has(joined[0]!.wall._id)) {
      closed ||= joined[0]!.wall === start;
      return null;
    }
    used.add(joined[0]!.wall._id);
    return joined[0]!;
  };
  const links = [{ wall: start, reversed: false }];
  for (let link = next(start, false); link; link = next(link.wall, link.reversed)) links.push(link);
  // Backwards is forwards along the turned walls.
  if (!closed) for (let link = next(start, true); link; link = next(link.wall, link.reversed)) links.unshift({ wall: link.wall, reversed: !link.reversed });
  let length = 0;
  return {
    links: links.map((link) => ({ ...link, from: length, to: (length += lengthOf(link.wall.c)) })),
    closed,
    get length() {
      return length;
    },
  };
}

/** The point at some distance along a chain. */
export function pointOn({ links }: Chain, distance: number): Point {
  const link = links.find(({ to }) => distance <= to) ?? links.at(-1)!;
  const t = Math.min(1, Math.max(0, (distance - link.from) / (link.to - link.from)));
  return at(link.wall.c, link.reversed ? 1 - t : t);
}

/** How far along a chain the place closest to a point is. */
export function distanceOn({ links }: Chain, p: Point): number {
  let [best, least] = [0, Infinity];
  for (const { wall, reversed, from, to } of links) {
    const [x1, y1, x2, y2] = wall.c;
    const square = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    const t = square ? Math.min(1, Math.max(0, ((p.x - x1) * (x2 - x1) + (p.y - y1) * (y2 - y1)) / square)) : 0;
    const foot = at(wall.c, t);
    const distance = Math.hypot(foot.x - p.x, foot.y - p.y);
    if (distance < least) [best, least] = [from + (reversed ? 1 - t : t) * (to - from), distance];
  }
  return best;
}

/**
 * The way across an opening: a straight line through a point from one wall to another, if it isn't too long.
 * Null if there is a wall along that line already.
 */
export function gapAt(walls: Iterable<Wall>, p: Point, upright: boolean, widest: number): Segment | null {
  const [along, across] = upright ? (["y", "x"] as const) : (["x", "y"] as const);
  let [low, high] = [-Infinity, Infinity];
  for (const { c } of walls) {
    const [a, b] = [at(c, 0), at(c, 1)];
    // Ends count too, since the walls beside an opening often stop right there.
    if (Math.min(a[across], b[across]) > p[across] + RIM || Math.max(a[across], b[across]) < p[across] - RIM) continue;
    const run = b[across] - a[across];
    const hits = Math.abs(run) > RIM * 2 ? [a[along] + (b[along] - a[along]) * Math.min(1, Math.max(0, (p[across] - a[across]) / run))] : [a[along], b[along]];
    if (hits.length === 2 && Math.min(...hits) < p[along] && Math.max(...hits) > p[along]) return null;
    for (const hit of hits) {
      if (hit <= p[along]) low = Math.max(low, hit);
      if (hit >= p[along]) high = Math.min(high, hit);
    }
  }
  if (!(high - low <= widest && high - low > SHORTEST * 2)) return null;
  return whole(upright ? [p.x, low, p.x, high] : [low, p.y, high, p.y]);
}

/** Replace a stretch of a chain by one straight wall with other properties. */
export function openWall(chain: Chain, from: number, to: number, look: Record<string, unknown>, newId: () => string): { before: Wall[]; after: Wall[]; opening: Wall } | null {
  if (to - from < SHORTEST) return null;
  const before: Wall[] = [];
  const after: Wall[] = [];
  for (const link of chain.links) {
    const length = link.to - link.from;
    const inside: Interval = [Math.max(0, (from - link.from) / length), Math.min(1, (to - link.from) / length)];
    if (inside[1] - inside[0] <= 1e-6) continue;
    const { wall, reversed } = link;
    const [part] = tidyParts([reversed ? [1 - inside[1], 1 - inside[0]] : inside], length);
    if (!part) continue;
    before.push(wall);
    rest([part]).forEach((left, i) => after.push({ ...wall, _id: i ? newId() : wall._id, c: piece(wall.c, left) }));
  }
  if (!before.length) return null;
  const [a, b] = [pointOn(chain, from), pointOn(chain, to)];
  const kept = before.find((wall) => !after.some(({ _id }) => _id === wall._id));
  const opening: Wall = { ...(kept ?? before[0]!), ...look, _id: kept?._id ?? newId(), c: whole([a.x, a.y, b.x, b.y]) };
  return { before, after: [...after, opening], opening };
}

/* ----------------------------------------- Floors ----------------------------------------- */

/**
 * Make walls fit a floor that has changed: those in the changed area go, except along its new edges.
 * Doors stay in one piece. One that a corridor was led to is where it belongs, but one that ends up in the middle of
 * a room leads nowhere, and neither does one to a place that was filled in.
 */
export function clearFloor(
  walls: Iterable<Wall>, area: readonly Rect[], { after, others }: { after: readonly Segment[]; others: readonly Segment[] }, filled: boolean, isOpening: (wall: Wall) => boolean, newId: () => string,
): CutWalls {
  const result: CutWalls = { before: [], left: [], taken: [] };
  const edges = [...after, ...others];
  const places = measured(area.map(({ x, y, w, h }) => ({ outline: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] })));
  for (const wall of walls) {
    const parts = partsInAny(wall.c, places);
    if (!parts.length) continue;
    if (isOpening(wall)) {
      const middle = at(wall.c, 0.5);
      if (!(filled ? isIn(middle, area, RIM) && nearestOf(others, middle) > RIM : isDeepIn(middle, area))) continue;
      result.before.push(wall);
      result.taken.push(wall);
      continue;
    }
    const length = lengthOf(wall.c);
    const along = edges.flatMap((edge): Interval[] => {
      const slant = Math.abs((wall.c[2] - wall.c[0]) * (edge[3] - edge[1]) - (wall.c[3] - wall.c[1]) * (edge[2] - edge[0])) / (length * lengthOf(edge) || 1);
      const part = slant < 0.05 ? partInCapsule(wall.c, at(edge, 0), at(edge, 1), RIM) : null;
      // Not around the end of the edge, where only its corner is close.
      const inset = RIM / length;
      return part ? [[part[0] > 0 ? part[0] + inset : 0, part[1] < 1 ? part[1] - inset : 1]] : [];
    });
    const kept = tidyParts([...rest(parts), ...along.filter(([from, to]) => to > from)], length);
    const gone = rest(kept);
    if (!gone.length) continue;
    result.before.push(wall);
    kept.forEach((part, i) => result.left.push({ ...wall, _id: i ? newId() : wall._id, c: piece(wall.c, part) }));
    for (const part of gone) result.taken.push({ ...wall, _id: newId(), c: piece(wall.c, part) });
  }
  return result;
}

/** How far a point is from the nearest of some edges. */
export const nearestOf = (edges: readonly Segment[], p: Point): number =>
  Math.min(...edges.map((edge) => distanceTo(p, [at(edge, 0), at(edge, 1)], false)));

/** The parts of some edges that aren't along others. */
export const edgesWithout = (edges: readonly Segment[], others: readonly Segment[]): Segment[] =>
  withoutDoubles(edges, others.map((c) => ({ _id: "", c })));

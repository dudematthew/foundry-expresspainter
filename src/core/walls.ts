import { contours } from "d3-contour";
import simplify from "simplify-js";
import { isCut } from "./arrange";
import { isPicture } from "./materials";
import { toWorld } from "./placement";
import { isScatter } from "./mix";
import { isErase, isText, type PreparedOp } from "./prepare";
import type { Point, Rect } from "./types";

export type Segment = [x1: number, y1: number, x2: number, y2: number];

/** Answers one question: is there paint here? */
export interface PaintProbe {
  /** Probes per scene pixel. */
  readonly scale: number;
  painted(p: Point): boolean;
}

/** For something drawn a moment ago, which nothing can have erased yet. */
export const ALL_PAINTED: PaintProbe = { scale: 0.25, painted: () => true };

/** A small picture of a layer. */
export class PaintMask implements PaintProbe {
  readonly #alpha: Uint8ClampedArray;

  constructor(
    readonly width: number,
    readonly height: number,
    rgba: Uint8ClampedArray,
    readonly area: Rect,
    readonly scale: number,
  ) {
    this.#alpha = new Uint8ClampedArray(width * height);
    for (let i = 0; i < this.#alpha.length; i++) this.#alpha[i] = rgba[i * 4 + 3]!;
  }

  at(px: number, py: number): number {
    return px < 0 || py < 0 || px >= this.width || py >= this.height ? 0 : this.#alpha[py * this.width + px]!;
  }

  painted(p: Point): boolean {
    return this.at(Math.floor((p.x - this.area.x) * this.scale), Math.floor((p.y - this.area.y) * this.scale)) > 24;
  }
}

/** Walls along what was drawn: the middle of a stroke, the edge of a shape. Erased parts leave gaps. */
export function wallsAlongLines(ops: readonly PreparedOp[], mask: PaintProbe, tolerance: number): Segment[] {
  const walls: Segment[] = [];
  const step = 1 / mask.scale;
  for (const item of ops) {
    const { op, spine, closed } = item;
    if (isErase(op) || isText(op) || isScatter(op) || spine.length < 2 || (op.k === "shape" && isPicture(op.fill))) continue;
    const outlines = item.outlines?.map((ring) => ring.map((p) => toWorld(p, item))) ?? [spine];
    for (const line of outlines.map((ring) => simplify(closed ? [...ring, ring[0]!] : ring, tolerance, true))) for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!;
      const b = line[i]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
      const at = (s: number) => ({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps });
      let from = -1;
      for (let s = 0; s <= steps + 1; s++) {
        // An unfilled shape's edge, or a line at the mask's rim, can miss by a pixel. Look around a little.
        const painted = s <= steps && !isCut(item, at(s)) && nearPaint(mask, at(s), step);
        if (painted && from < 0) from = s;
        if (!painted && from >= 0) {
          push(walls, at(from), at(s - 1), step * 1.5);
          from = -1;
        }
      }
    }
  }
  return walls;
}

/** Walls around everything painted, as with a cave floor. Holes and pillars get walls too. */
export function wallsAroundPaint(mask: PaintMask, tolerance: number, smallest: number): Segment[] {
  // One empty cell all around makes every outline close.
  const width = mask.width + 2;
  const height = mask.height + 2;
  const values = Array.from({ length: width * height }, (_, i) => mask.at((i % width) - 1, Math.floor(i / width) - 1));
  const [shape] = contours().size([width, height]).thresholds([64])(values);
  const walls: Segment[] = [];
  for (const ring of shape?.coordinates.flat() ?? []) {
    const points = ring.map(([x, y]) => ({
      x: (x! - 1) / mask.scale + mask.area.x,
      y: (y! - 1) / mask.scale + mask.area.y,
    }));
    if (Math.abs(areaOf(points)) < smallest) continue;
    const line = simplifyRing(points, tolerance);
    for (let i = 1; i < line.length; i++) push(walls, line[i - 1]!, line[i]!, 0);
  }
  return walls;
}

function nearPaint(mask: PaintProbe, p: Point, d: number): boolean {
  return (
    mask.painted(p) ||
    mask.painted({ x: p.x + d, y: p.y }) ||
    mask.painted({ x: p.x - d, y: p.y }) ||
    mask.painted({ x: p.x, y: p.y + d }) ||
    mask.painted({ x: p.x, y: p.y - d })
  );
}

/** Simplifying keeps the end points, so a ring is started at a corner: the point farthest from its middle. */
function simplifyRing(ring: Point[], tolerance: number): Point[] {
  const open = ring.slice(0, -1);
  const cx = open.reduce((sum, p) => sum + p.x, 0) / open.length;
  const cy = open.reduce((sum, p) => sum + p.y, 0) / open.length;
  let far = 0;
  open.forEach((p, i) => {
    if (Math.hypot(p.x - cx, p.y - cy) > Math.hypot(open[far]!.x - cx, open[far]!.y - cy)) far = i;
  });
  return simplify([...open.slice(far), ...open.slice(0, far + 1)], tolerance, true);
}

function areaOf(ring: Point[]): number {
  let sum = 0;
  for (let i = 1; i < ring.length; i++) sum += ring[i - 1]!.x * ring[i]!.y - ring[i]!.x * ring[i - 1]!.y;
  return sum / 2;
}

/** Foundry walls have whole-pixel coordinates and must not have zero length. */
function push(walls: Segment[], a: Point, b: Point, shortest: number): void {
  if (Math.hypot(b.x - a.x, b.y - a.y) < shortest) return;
  const wall: Segment = [Math.round(a.x), Math.round(a.y), Math.round(b.x), Math.round(b.y)];
  if (wall[0] !== wall[2] || wall[1] !== wall[3]) walls.push(wall);
}

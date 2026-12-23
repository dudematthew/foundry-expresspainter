import { halfWidth } from "./arrange";
import { turn } from "./placement";
import type { PreparedOp } from "./prepare";
import { boundsOf } from "./rect";
import type { Point, Rect } from "./types";

/** The box with handles around a selection. A single thing that was turned gets a turned box. */
export interface Frame {
  /** The turn of the box. `box` is given in axes turned the same way. */
  angle: number;
  /** Around the lines themselves. This is what snaps to the grid. */
  box: Rect;
  /** How much further the paint reaches. */
  margin: number;
  /** What it turns around. It stays put when turning, so turning in steps doesn't wander off. */
  pivot: Point;
  /** Some of it is askew in this box, so it can only be resized evenly. */
  even: boolean;
}

/** -1 is left or top, 1 is right or bottom, 0 is the middle. */
export type Grip = { kind: "turn" } | { kind: "resize"; hx: -1 | 0 | 1; hy: -1 | 0 | 1 };

const SQUARE = Math.PI / 2;
/** Below this, a side is a line and can't be stretched. */
const FLAT = 1;

export function frameFor(items: readonly PreparedOp[]): Frame | null {
  if (!items.length) return null;
  const angle = items.length === 1 ? items[0]!.r : 0;
  const boxOf = (item: PreparedOp, r: number) => boundsOf(item.spine.map((p) => turn(p, -r)));
  const centers = items.map((item) => turn(middle(boxOf(item, item.r)), item.r));
  return {
    angle,
    box: items.length === 1 ? boxOf(items[0]!, angle) : boundsOf(items.flatMap((item) => item.spine)),
    margin: Math.max(...items.map(halfWidth)),
    pivot: {
      x: centers.reduce((sum, c) => sum + c.x, 0) / centers.length,
      y: centers.reduce((sum, c) => sum + c.y, 0) / centers.length,
    },
    even: items.some((item) => Math.abs(Math.sin(2 * (item.r - angle))) > 1e-4),
  };
}

/** The corners of the box, clockwise from the top left. */
export function cornersOf({ angle, box, margin }: Pick<Frame, "angle" | "box" | "margin">, extra = 0): Point[] {
  const by = margin + extra;
  const [x0, y0, x1, y1] = [box.x - by, box.y - by, box.x + box.w + by, box.y + box.h + by];
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => turn({ x: x!, y: y! }, angle));
}

export function isInside(frame: Frame, point: Point): boolean {
  const { x, y } = turn(point, -frame.angle);
  const { box, margin } = frame;
  return x >= box.x - margin && y >= box.y - margin && x <= box.x + box.w + margin && y <= box.y + box.h + margin;
}

/** Where the handles are. `pixel` is the size of a screen pixel on the map. */
export function gripsOf(frame: Frame, pixel: number): Array<{ grip: Grip; at: Point }> {
  const { box, margin, angle, even } = frame;
  const by = margin + 6 * pixel;
  const at = (hx: number, hy: number, further = 0) => {
    const { x, y } = middle(box);
    return turn({ x: x + hx * (box.w / 2 + by), y: y + hy * (box.h / 2 + by + further) }, angle);
  };
  const [wide, high] = [box.w >= FLAT, box.h >= FLAT];
  const roomy = (side: number) => side + 2 * by > 36 * pixel;
  const grips: Array<{ grip: Grip; at: Point }> = [{ grip: { kind: "turn" }, at: at(0, -1, 22 * pixel) }];
  const add = (hx: -1 | 0 | 1, hy: -1 | 0 | 1) => grips.push({ grip: { kind: "resize", hx, hy }, at: at(hx, hy) });
  if (wide && high) for (const hx of [-1, 1] as const) for (const hy of [-1, 1] as const) add(hx, hy);
  // The middle handles stretch one way only, and are left out where they would crowd the corners.
  if (!even && wide && (roomy(box.h) || !high)) (add(-1, 0), add(1, 0));
  if (!even && high && (roomy(box.w) || !wide)) (add(0, -1), add(0, 1));
  return grips;
}

/** The point of the box, on the lines themselves, that a handle holds. */
export function heldBy({ box, angle }: Frame, { hx, hy }: { hx: number; hy: number }): Point {
  const { x, y } = middle(box);
  return turn({ x: x + (hx * box.w) / 2, y: y + (hy * box.h) / 2 }, angle);
}

export interface Resize {
  anchor: Point;
  sx: number;
  sy: number;
}

/**
 * How to resize so that the point a handle holds gets to `to`. The opposite side stays where it is.
 * @param even  Keep the proportions.
 */
export function resizeTo(frame: Frame, grip: { hx: number; hy: number }, to: Point, even: boolean, largest: number): Resize {
  const { box, angle } = frame;
  const { hx, hy } = grip;
  const goal = turn(to, -angle);
  const center = middle(box);
  const fixed = { x: center.x - (hx * box.w) / 2, y: center.y - (hy * box.h) / 2 };
  // Never through zero: a mirrored room isn't what anyone meant by dragging a little too far.
  const limit = (size: number, old: number) => Math.min(Math.max(size, Math.min(4, old)), Math.max(largest, old)) / old;
  let sx = hx ? limit((goal.x - fixed.x) * hx, box.w) : 1;
  let sy = hy ? limit((goal.y - fixed.y) * hy, box.h) : 1;
  if (even || frame.even) {
    const s = hx && hy ? Math.max(sx, sy) : hx ? sx : sy;
    sx = sy = s;
  }
  return { anchor: turn(fixed, angle), sx, sy };
}

const middle = ({ x, y, w, h }: Rect): Point => ({ x: x + w / 2, y: y + h / 2 });

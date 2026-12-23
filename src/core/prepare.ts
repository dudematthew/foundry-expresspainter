import { getStroke, getStrokePoints } from "perfect-freehand";
import { decodePoints } from "./codec";
import { placementOf, toWorld, type Placement } from "./placement";
import { boundsOf, inPolygon, intersects, pad, segmentHits } from "./rect";
import type { BrushKind, Op, Paint, Point, Rect, ShapeOp, StrokeOp } from "./types";

/** The subset of CanvasPath we draw with. Path2D implements it, and so can a test double. */
export type PathSink = Pick<Path2D, "moveTo" | "lineTo" | "quadraticCurveTo" | "closePath" | "ellipse" | "rect">;

/** An op with its geometry worked out, ready to be drawn any number of times. */
export interface PreparedOp extends Placement {
  id: string;
  op: Op;
  /** The line the hand followed, or the outline of a shape, where it is now. Used for walls and for hit tests. */
  spine: Point[];
  /** The same where it was drawn, before it was moved or turned. */
  local: Point[];
  closed: boolean;
  /** How far paint reaches from the spine. */
  reach: number;
  /** Everything this op can touch. */
  bounds: Rect;
  /** Gaussian blur radius in world px. */
  blur: number;
  /** Is `path` an outline to be filled, or a centre line to be stroked at `lineWidth`? */
  render: "fill" | "stroke";
  lineWidth: number;
  /** What to draw, where it was drawn. Worked out when first needed, since much can be done without it. */
  path: () => Path2D;
  /** Eraser marks that belong to it, also where it was drawn. */
  cuts: PreparedOp[];
}

/** An op's own geometry, before it is put where it belongs. */
type Drawn = Pick<PreparedOp, "local" | "closed" | "reach" | "blur" | "render" | "lineWidth" | "path">;

/** perfect-freehand settings per brush. `thinning` is how much speed or pressure changes the width. */
const FEEL: Record<Exclude<BrushKind, "marker">, { thinning: number; taper: number; simulated: number }> = {
  pencil: { thinning: 0.45, taper: 0.6, simulated: 0.5 },
  ink: { thinning: 0.68, taper: 3, simulated: 0.5 },
  chalk: { thinning: 0.2, taper: 0, simulated: 0.5 },
};

export function prepareOp(id: string, op: Op, points = decodePoints(op.pts), finished = true): PreparedOp {
  const drawn = op.k === "stroke" ? prepareStroke(op, points, finished) : prepareShape(op, points);
  const cuts = (op.cuts ?? []).map((cut, i) => prepareOp(`${id}/${i}`, cut));
  const placement = placementOf(op);
  const { dx, dy, r } = placement;
  const spine = dx || dy || r ? drawn.local.map((p) => toWorld(p, placement)) : drawn.local;
  return { ...drawn, ...placement, id, op, cuts, spine, bounds: pad(boundsOf(spine), drawn.reach) };
}

const once = <T>(make: () => T): (() => T) => {
  let made: T | undefined;
  return () => (made ??= make());
};

function prepareStroke(op: StrokeOp, points: Point[], finished: boolean): Drawn {
  const blur = op.size * 0.22 * op.soft;
  const size = Math.max(op.size - blur * 2, 0.5);
  const reach = op.size * 0.75 + blur * 3 + 1;
  const options = { size, streamline: 0.15 + op.smooth * 0.65, smoothing: 0.5, last: finished };
  const input = points.map((p) => ({ x: p.x, y: p.y, pressure: p.p ?? 0.5 }));
  const base = { local: points, closed: false, reach, blur };
  const draw = (trace: typeof traceOpen, points: () => Point[]) =>
    once(() => {
      const path = new Path2D();
      trace(path, points());
      return path;
    });

  // A constant-width brush is a true stroked curve: no pinching, however tight the turn or fat the brush.
  if (op.brush === "marker") {
    const path = draw(traceOpen, () => getStrokePoints(input, options).map((p) => ({ x: p.point[0]!, y: p.point[1]! })));
    return { ...base, render: "stroke", lineWidth: size, path };
  }

  const feel = FEEL[op.brush];
  const path = draw(traceClosed, () =>
    getStroke(input, {
      ...options,
      thinning: feel.thinning,
      simulatePressure: points[0]?.p === undefined,
      start: { taper: feel.taper * size, cap: true },
      end: { taper: finished ? feel.taper * size : 0, cap: true },
    }).map(([x, y]) => ({ x: x!, y: y! })),
  );
  return { ...base, render: "fill", lineWidth: 0, path };
}

function prepareShape(op: ShapeOp, points: Point[]): Drawn {
  const blur = 30 * op.soft;
  const closed = op.shape !== "line";
  let local = points;
  let trace: (path: Path2D) => void;
  const a = points[0] ?? { x: 0, y: 0 };
  const b = points[1] ?? a;
  switch (op.shape) {
    case "rect":
      local = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
      trace = (path) => path.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      break;
    case "ellipse": {
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const rx = Math.abs(b.x - a.x) / 2;
      const ry = Math.abs(b.y - a.y) / 2;
      const steps = Math.min(64, Math.max(24, Math.round((rx + ry) / 12)));
      local = Array.from({ length: steps }, (_, i) => {
        const angle = (i / steps) * Math.PI * 2;
        return { x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry };
      });
      trace = (path) => path.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      break;
    }
    case "free":
      trace = (path) => traceClosed(path, points);
      break;
    default:
      trace = (path) => {
        points.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
        if (closed) path.closePath();
      };
  }
  // Mitred corners can poke out a little further than half the line width.
  const reach = (op.line ? op.width * 0.75 : 0) + blur * 3 + 1;
  const path = once(() => {
    const made = new Path2D();
    trace(made);
    return made;
  });
  return { local, closed, reach, blur, render: "fill", lineWidth: op.width, path };
}

/** Could this op leave paint inside the rectangle? Precise enough that a long diagonal doesn't claim the whole map. */
export function touches({ op, spine, closed, reach, bounds }: PreparedOp, rect: Rect): boolean {
  if (!intersects(bounds, rect)) return false;
  const zone = pad(rect, reach + 1);
  if (spine.length === 1) return true;
  // Either its edge passes through, or the rectangle lies entirely inside.
  if (op.k === "shape" && op.fill && inPolygon({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, spine)) return true;
  for (let i = 1; i < spine.length; i++) if (segmentHits(spine[i - 1]!, spine[i]!, zone)) return true;
  return closed && segmentHits(spine.at(-1)!, spine[0]!, zone);
}

/** Are these the same picture? Ids stay the same when something is moved, so ids alone can't tell. */
export function sameOp(a: Op, b: Op): boolean {
  if (a === b) return true;
  const plain = ({ dx = 0, dy = 0, r = 0, cuts = [], ...rest }: Op) =>
    JSON.stringify([dx, dy, r, cuts, Object.entries(rest).filter(([, value]) => value !== "").sort()]);
  // Nearly every difference shows in these, and comparing them is cheap.
  return a.t === b.t && (a.dx ?? 0) === (b.dx ?? 0) && a.pts === b.pts && plain(a) === plain(b);
}

export const isErase = (op: Op): boolean => op.k === "stroke" && !!op.erase;

export const paintsOf = (op: Op): Paint[] =>
  op.k === "stroke" ? (op.erase ? [] : [op.paint]) : [op.fill, op.line].filter((p) => !!p) as Paint[];

/** A smooth curve through the midpoints of a point list. */
function traceOpen(path: PathSink, pts: Point[]): void {
  const first = pts[0];
  if (!first) return;
  path.moveTo(first.x, first.y);
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const q = pts[i + 1]!;
    path.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
  }
  const last = pts.at(-1)!;
  // The nudge makes a single point a (round-capped) dot rather than an empty line.
  path.lineTo(last.x + 0.01, last.y);
}

function traceClosed(path: PathSink, pts: Point[]): void {
  if (pts.length < 3) return;
  const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const start = mid(pts.at(-1)!, pts[0]!);
  path.moveTo(start.x, start.y);
  pts.forEach((p, i) => {
    const m = mid(p, pts[(i + 1) % pts.length]!);
    path.quadraticCurveTo(p.x, p.y, m.x, m.y);
  });
  path.closePath();
}

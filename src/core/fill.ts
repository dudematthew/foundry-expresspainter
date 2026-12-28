import { holeIn } from "./area";
import { encodePoints } from "./codec";
import { isPicture, scratchContext, type Palette } from "./materials";
import { isScatter } from "./mix";
import { isErase, isText, type PreparedOp } from "./prepare";
import { drawOp } from "./rasterize";
import { intersects } from "./rect";
import { closeHoles, distances, growUnder, outlineOf, regionAt, touchesEdge } from "./region";
import type { Op, Paint, Point, Rect, ShapeOp } from "./types";
import type { Segment } from "./walls";

/**
 * The paint bucket. It fills what looks like one area, whatever that is made of: the inside of an outline, a floor
 * between two lines, the whole map. The result is a shape like any other, which goes under the lines around it.
 */

export interface FillPlace {
  /** What can be seen, bottom to top. */
  layers: ReadonlyArray<readonly PreparedOp[]>;
  /** Which of them gets the paint. */
  own: number;
  at: Point;
  /** Where to fill at most. */
  area: Rect;
  /** Lines that stop it although they aren't paint. */
  walls: readonly Segment[];
  /** Fill only in here, if given. */
  inside?: readonly Point[] | null | undefined;
  /** The size of a grid square. */
  square: number;
}

export type Filled =
  /** All that can be seen of these things gets the new paint, so there is no need for another shape on top. */
  | { ids: string[]; old: Paint; op?: undefined }
  | { ids?: undefined; op: ShapeOp };

/** Pixels to look at. More is slower, and lines hide small differences. */
const MOST = 1.8e6;
/** Beyond this many, telling things apart one by one takes too long. */
const MANY = 60;
/** Unlike any of the colors that stand for a paint. */
const WALL = "#19e619";

export function planFill(place: FillPlace, paint: Paint, opacity: number, box: Palette): Filled | null {
  // Trees and stones stand on the ground, and it's the ground that gets the paint.
  const layers = place.layers.map((items) => items.filter(({ op }) => !isScatter(op)));
  const { own, at, area, walls, inside, square } = place;
  const scale = Math.min(1, Math.sqrt(MOST / (area.w * area.h)));
  const size = { width: Math.max(1, Math.ceil(area.w * scale)), height: Math.max(1, Math.ceil(area.h * scale)) };
  const { width, height } = size;
  const x = Math.floor((at.x - area.x) * scale);
  const y = Math.floor((at.y - area.y) * scale);
  if (x < 0 || y < 0 || x >= width || y >= height) return null;

  const paper = scratchContext(width, height, { willReadFrequently: true });
  const sheet = scratchContext(width, height, { willReadFrequently: true });
  const reset = (ctx: CanvasRenderingContext2D) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(scale, 0, 0, scale, -area.x * scale, -area.y * scale);
  };
  const pixels = (ctx: CanvasRenderingContext2D) => new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
  const isThere = (pixel: number) => pixel >>> 24 > 100;
  const near = (item: PreparedOp) => intersects(item.bounds, area);
  const drawWalls = (ctx: CanvasRenderingContext2D) => {
    ctx.strokeStyle = WALL;
    ctx.lineWidth = 2.5 / scale;
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of walls) {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
  };

  // Every paint gets a plain color of its own, so that a floor of flagstones is one area and not a thousand.
  const flat = flatPalette(box);
  reset(paper);
  for (const layer of layers) {
    reset(sheet);
    for (const item of layer) if (near(item)) drawOp(sheet, { ...item, op: { ...item.op, a: 1 } }, flat);
    paper.setTransform(1, 0, 0, 1, 0, 0);
    paper.drawImage(sheet.canvas, 0, 0);
  }
  paper.setTransform(scale, 0, 0, scale, -area.x * scale, -area.y * scale);
  drawWalls(paper);

  const seen = pixels(paper);
  const start = clearPixel(seen, y * width + x, width, flat);
  const color = seen[start]!;
  const old = color >>> 24 ? flat.paintOf(color) : "";
  // A flattened layer has only its colors left, and those are never quite the same.
  const picture = old === undefined;
  const same = matcher(color, picture ? 40 : 6);
  const free = new Uint8Array(seen.length);
  for (let i = 0; i < seen.length; i++) if (same(seen[i]!)) free[i] = 1;
  if (inside) {
    const mask = maskOf(sheet, reset, inside);
    for (let i = 0; i < free.length; i++) if (!isThere(mask[i]!)) free[i] = 0;
  }

  // Outlines drawn by hand rarely close. And if it still runs out into the open, a doorway may be to blame.
  const room = distances(free, size);
  const closing = (squares: number, reach?: number) => regionAt(free, size, start, squares * square * scale, reach, room);
  let region = closing(0.14);
  if (!inside && touchesEdge(region, size)) {
    const wide = closing(1.3, 1.5);
    if (!touchesEdge(wide, size)) region = wide;
    // Where there is little room, a smaller opening is all that can be meant.
    else if (!wide.roomy) region = [0.35, 0.7].map((squares) => closing(squares, 1.5)).find((r) => !touchesEdge(r, size)) ?? region;
  }

  const items = layers[own]!;
  const hits = (item: PreparedOp): boolean => {
    reset(sheet);
    drawOp(sheet, { ...item, op: { ...item.op, a: 1 } }, INK(box), true);
    return pixels(sheet).some((pixel, i) => region[i] && pixel >>> 24 > 8);
  };
  const about = items.filter((item) => near(item) && (isErase(item.op) || (!!old && usesPaint(item.op, old))));
  const involved = about.length > MANY ? about : about.filter(hits);
  const members = involved.filter((item) => !isErase(item.op));

  // If all there is to see of something would be painted over, give it the new paint instead.
  if (old && old !== paint && opacity === 1 && !inside && members.length && about.length <= MANY) {
    reset(sheet);
    for (const { op, ...item } of members) drawOp(sheet, { ...item, op: painted(op, old, "", { ...op, a: 1 }) }, INK(box));
    const theirs = pixels(sheet);
    let [shared, elsewhere, foreign] = [0, 0, 0];
    for (let i = 0; i < region.length; i++) {
      if (isThere(theirs[i]!) && free[i]) region[i] ? shared++ : elsewhere++;
      else if (region[i]) foreign++;
    }
    const little = Math.max(12, shared * 0.01);
    if (members.every(({ op }) => isText(op)) || (shared && elsewhere < little && foreign < little)) return { ids: members.map(({ id }) => id), old };
  }
  if (old === paint && opacity === 1 && members.length) return null;

  // It goes on top of what it covers and of whatever was erased here, but under the lines drawn since.
  const position = involved.length ? items.lastIndexOf(involved.at(-1)!) + 1 : 0;
  reset(sheet);
  for (const item of items.slice(position)) if (near(item)) drawOp(sheet, { ...item, op: { ...item.op, a: 1 } }, INK(box));
  for (const layer of layers.slice(own + 1)) for (const item of layer) if (near(item) && !isErase(item.op)) drawOp(sheet, item, INK(box));
  drawWalls(sheet);
  const covered = Uint8Array.from(pixels(sheet), (pixel) => (isThere(pixel) ? 1 : 0));
  growUnder(region, free, covered, size, Math.max(2, Math.round((square / 14) * scale)));
  closeHoles(region, covered, size, picture ? (square * scale * 0.4) ** 2 : Math.max(6, (square * scale * 0.05) ** 2));

  // Something with a very ragged edge, like a color in a photo, needs a coarser outline.
  let found = outlineOf(region, size, 0.8, free);
  for (let tolerance = 1.6; found && found.outline.length > 4000 && tolerance < 20; tolerance *= 2) found = outlineOf(region, size, tolerance, free);
  if (!found || found.outline.length < 3) return null;
  const toScene = (p: Point): Point => ({ x: p.x / scale + area.x, y: p.y / scale + area.y });
  const holes = found.holes.sort((a, b) => b.length - a.length).slice(0, 200);
  const op: ShapeOp = {
    k: "shape", shape: "polygon", fill: paint, width: 0, a: opacity, soft: 0,
    t: timeAt(place.layers[own]!, position ? place.layers[own]!.indexOf(items[position - 1]!) + 1 : 0), pts: encodePoints(found.outline.map(toScene)),
    ...(holes.length && { cuts: holes.map((hole) => holeIn(hole.map(toScene), 0)) }),
  };
  return { op };
}

/** Repaint something wherever it has a certain paint. */
export const painted = <T extends Op>(op: Op, from: Paint, to: Paint, base: T = op as T): T =>
  op.k === "stroke"
    ? { ...base, ...(to && { paint: to }) }
    : { ...base, ...(op.fill === from ? to && { fill: to } : to ? {} : { fill: "" }), ...(op.line === from ? to && { line: to } : to ? {} : { line: "" }) };

const usesPaint = (op: Op, paint: Paint): boolean => (op.k === "stroke" ? op.paint === paint : op.fill === paint || op.line === paint);

/** Solid black for everything, except that letters stay letters and a picture keeps its clear parts. */
const INK = (box: Palette): Palette => ({
  style: (paint, brush, frame) => (paint.startsWith("font:") || isPicture(paint) ? box.style(paint, brush, frame) : "#000000"),
});

/** A time between two things on a layer, or as close to that as numbers allow. */
export function timeAt(items: readonly PreparedOp[], position: number): number {
  for (let i = position; i < items.length; i++) {
    const above = items[i]!.op.t;
    const below = i ? items[i - 1]!.op.t : above - 1000;
    const middle = (above + below) / 2;
    if (middle > below && middle < above) return middle;
  }
  return Infinity;
}

function flatPalette(box: Palette): Palette & { paintOf(pixel: number): Paint | undefined } {
  const colors = new Map<Paint, string>();
  const paints = new Map<number, Paint>();
  return {
    style(paint, brush, frame) {
      if (paint.startsWith("font:") || isPicture(paint)) return box.style(paint, brush, frame);
      let color = colors.get(paint);
      if (!color) {
        // 215 colors that are far enough apart to be told from a mix of two others at an edge.
        const n = (colors.size * 89) % 215;
        const [r, g, b] = [n % 6, Math.floor(n / 6) % 6, Math.floor(n / 36)].map((v) => v * 51) as [number, number, number];
        colors.set(paint, (color = `rgb(${r}, ${g}, ${b})`));
        paints.set(((255 << 24) | (b << 16) | (g << 8) | r) >>> 0, paint);
      }
      return color;
    },
    paintOf: (pixel) => paints.get(pixel),
  };
}

/** The pixel that was clicked, or one right next to it that isn't on the soft edge of something. */
function clearPixel(pixels: Uint32Array, at: number, width: number, flat: ReturnType<typeof flatPalette>): number {
  const clear = (i: number) => i >= 0 && i < pixels.length && (!pixels[i] || flat.paintOf(pixels[i]!) !== undefined);
  for (const reach of [0, 1, 2]) {
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) if (clear(at + dy * width + dx)) return at + dy * width + dx;
  }
  return at;
}

function matcher(color: number, tolerance: number): (pixel: number) => boolean {
  if (color >>> 24 < 8) return (pixel) => pixel >>> 24 < 8;
  const parts = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24] as const;
  const [r, g, b, a] = parts(color);
  let [last, result] = [color, true];
  return (pixel) => {
    if (pixel === last) return result;
    last = pixel;
    return (result =
      Math.abs((pixel & 255) - r) <= tolerance && Math.abs(((pixel >>> 8) & 255) - g) <= tolerance &&
      Math.abs(((pixel >>> 16) & 255) - b) <= tolerance && Math.abs((pixel >>> 24) - a) <= tolerance);
  };
}

function maskOf(ctx: CanvasRenderingContext2D, reset: (ctx: CanvasRenderingContext2D) => void, outline: readonly Point[]): Uint32Array {
  reset(ctx);
  ctx.fillStyle = "#000";
  ctx.beginPath();
  outline.forEach(({ x, y }, i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fill();
  return new Uint32Array(ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data.buffer);
}

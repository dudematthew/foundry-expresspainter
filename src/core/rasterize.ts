import { fontOf, scratchContext, type Palette } from "./materials";
import { isErase, isFrame, isScatter, isText, type PreparedOp } from "./prepare";
import { drawScattered, LARGEST, scatteredAt } from "./scatter";
import { boundsOf, overlap, pad } from "./rect";
import type { Rect } from "./types";

const scratches: Record<string, CanvasRenderingContext2D> = {};
/** Something that is cut off can have been cut itself, and each level needs a canvas of its own. */
let depth = 0;

/** The part of a canvas, in whole pixels, that an area of the scene covers. */
function pixelsOf({ canvas }: CanvasRenderingContext2D, { a, b, c, d, e, f }: DOMMatrix, area: Rect): Rect | null {
  const corners = [[area.x, area.y], [area.x + area.w, area.y], [area.x, area.y + area.h], [area.x + area.w, area.y + area.h]];
  const seen = boundsOf(corners.map(([x, y]) => ({ x: x! * a + y! * c + e, y: x! * b + y! * d + f })));
  const x = Math.floor(seen.x) - 1;
  const y = Math.floor(seen.y) - 1;
  const w = Math.ceil(seen.x + seen.w) + 1 - x;
  const h = Math.ceil(seen.y + seen.h) + 1 - y;
  return overlap({ x, y, w, h }, { x: 0, y: 0, w: canvas.width, h: canvas.height });
}

/** A canvas the size of the target, with the same transform. Only the part in `pixels` is sure to be empty. */
function scratchFor(use: string, { canvas: { width, height } }: CanvasRenderingContext2D, transform: DOMMatrix, pixels: Rect) {
  const scratch = (scratches[use] ??= scratchContext(width, height));
  if (scratch.canvas.width !== width || scratch.canvas.height !== height) {
    scratch.canvas.width = width;
    scratch.canvas.height = height;
  }
  scratch.save();
  scratch.setTransform(1, 0, 0, 1, 0, 0);
  scratch.beginPath();
  scratch.rect(pixels.x, pixels.y, pixels.w, pixels.h);
  scratch.clip();
  scratch.clearRect(pixels.x, pixels.y, pixels.w, pixels.h);
  scratch.setTransform(transform);
  return scratch;
}

/** Lay part of a scratch canvas over the target, pixel on pixel. */
function layOver(ctx: CanvasRenderingContext2D, scratch: CanvasRenderingContext2D, { x, y, w, h }: Rect, mode: GlobalCompositeOperation = "source-over"): void {
  scratch.restore();
  const transform = ctx.getTransform();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = mode;
  ctx.drawImage(scratch.canvas, x, y, w, h, x, y, w, h);
  ctx.globalCompositeOperation = "source-over";
  ctx.setTransform(transform);
}

/**
 * Draw one op. The context's transform must map scene pixels to canvas pixels.
 * Each op is drawn in one go, so a half-transparent stroke that crosses itself doesn't get darker.
 * @param solid  Draw an eraser stroke itself instead of what it does.
 */
export function drawOp(ctx: CanvasRenderingContext2D, prepared: PreparedOp, box: Palette, solid = false): void {
  const { op, cuts, bounds, dx, dy, r } = prepared;
  if (cuts.length) {
    // What is cut off it must not touch anything else, so it is put together on its own first.
    const transform = ctx.getTransform();
    const pixels = pixelsOf(ctx, transform, bounds);
    if (!pixels) return;
    const group = scratchFor(`group${depth++}`, ctx, transform, pixels);
    drawOp(group, { ...prepared, cuts: [] }, box, true);
    group.translate(dx, dy);
    group.rotate(r);
    for (const cut of cuts) drawOp(group, cut, box);
    depth--;
    return layOver(ctx, group, pixels, isErase(op) && !solid ? "destination-out" : "source-over");
  }
  // This has to be known before the canvas is turned.
  const pixels = prepared.blur || isText(op) || isScatter(op) ? pixelsOf(ctx, ctx.getTransform(), bounds) : null;
  ctx.save();
  ctx.translate(dx, dy);
  if (r) ctx.rotate(r);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.globalAlpha = op.a;
  if (isErase(op)) {
    if (!solid) ctx.globalCompositeOperation = isFrame(prepared) ? "destination-in" : "destination-out";
    paint(ctx, prepared, "#000", prepared.render, pixels);
  } else if (isText(op)) {
    write(ctx, prepared, box, pixels);
  } else if (isScatter(op) && !box.flat) {
    scatter(ctx, prepared, box, pixels);
  } else if (op.k === "stroke") {
    paint(ctx, prepared, box.style(op.paint, op.brush), prepared.render, pixels);
  } else {
    if (op.fill && prepared.closed) paint(ctx, prepared, box.style(op.fill, undefined, boundsOf(prepared.local)), "fill", pixels);
    if (op.fill && box.bleed && prepared.closed && !op.line && !op.soft && op.a === 1) {
      paint(ctx, { ...prepared, lineWidth: 1 }, box.style(op.fill, undefined, boundsOf(prepared.local)), "stroke", pixels);
    }
    if (op.shape === "rect" || op.shape === "polygon" || op.shape === "rooms") ctx.lineJoin = "miter";
    if (op.line) paint(ctx, prepared, box.style(op.line), "stroke", pixels);
  }
  ctx.restore();
}

/** Draw the things of a scatter stroke, as far as they are on this canvas. */
function scatter(ctx: CanvasRenderingContext2D, { op, local }: PreparedOp, box: Palette, pixels: Rect | null): void {
  if (!isScatter(op) || !pixels) return;
  const style = box.style(op.paint, op.brush);
  if (!style) return; // Still loading.
  const transform = ctx.getTransform();
  const { a, b, c, d, e, f } = transform;
  const reach = op.size * LARGEST * Math.hypot(a, b) * 0.65;
  // They overlap, so something half-transparent has to be put together first.
  const target = op.a < 1 ? scratchFor("mask", ctx, transform, pixels) : ctx;
  target.lineJoin = target.lineCap = "round";
  local.forEach((point, i) => {
    const [x, y] = [a * point.x + c * point.y + e, b * point.x + d * point.y + f];
    if (x < pixels.x - reach || y < pixels.y - reach || x > pixels.x + pixels.w + reach || y > pixels.y + pixels.h + reach) return;
    drawScattered(target, scatteredAt(point, i, op.seed ?? 0, op.thing, op.size), style, Math.atan2(b, a));
  });
  if (target !== ctx) layOver(ctx, target, pixels);
}

/** Lines of text, compared with the size of the letters. */
export const LEADING = 1.2;

/** Fill a rectangle with text. */
function write(ctx: CanvasRenderingContext2D, { op, local, reach }: PreparedOp, box: Palette, pixels: Rect | null): void {
  if (!isText(op)) return;
  const family = box.style(`font:${op.font}`);
  if (typeof family !== "string") return; // Still loading.
  const area = boundsOf(local);
  const lines = op.text.split("\n");
  const size = area.h / lines.length / LEADING;
  if (!(size > 0.01) || !(area.w > 0.01)) return;

  const letters = (target: CanvasRenderingContext2D, style: string, around: boolean) => {
    target.save();
    target.font = fontOf(family, size);
    target.textAlign = "center";
    target.lineJoin = "round";
    target.lineWidth = op.width * 2;
    // On another computer the font may turn out a little wider. The rectangle is what counts.
    const stretch = area.w / Math.max(...lines.map((line) => target.measureText(line).width), 0.01);
    target.translate(area.x + area.w / 2, area.y);
    target.scale(stretch, 1);
    target[around ? "strokeStyle" : "fillStyle"] = style;
    lines.forEach((line, i) => target[around ? "strokeText" : "fillText"](line, 0, (i * LEADING + 0.93) * size));
    target.restore();
  };
  for (const around of [true, false]) {
    const paint = around ? op.line : op.fill;
    const style = paint && box.style(paint, undefined, area);
    if (!style) continue;
    if (typeof style === "string") letters(ctx, style, around);
    else if (pixels) {
      const scratch = scratchFor("mask", ctx, ctx.getTransform(), pixels);
      letters(scratch, "#000", around);
      scratch.globalCompositeOperation = "source-in";
      scratch.fillStyle = style;
      const { x, y, w, h } = pad(area, reach);
      scratch.fillRect(x, y, w, h);
      layOver(ctx, scratch, pixels);
    }
  }
}

function paint(
  ctx: CanvasRenderingContext2D,
  prepared: PreparedOp,
  style: string | CanvasPattern | null,
  mode: "fill" | "stroke",
  /** For soft things, the part of the canvas they can touch. */
  pixels: Rect | null,
): void {
  if (!style) return; // Still loading; the surface repaints when it arrives.
  const { blur, lineWidth } = prepared;
  const path = prepared.path();
  const put = (target: CanvasRenderingContext2D, fill: string | CanvasPattern) => {
    target.lineWidth = lineWidth;
    if (mode === "fill") {
      target.fillStyle = fill;
      target.fill(path);
    } else {
      target.strokeStyle = fill;
      target.stroke(path);
    }
  };
  if (!blur) return put(ctx, style);

  // Filters work in canvas pixels, so the radius has to follow the scale.
  const transform = ctx.getTransform();
  const filter = `blur(${blur * Math.hypot(transform.a, transform.b)}px)`;
  if (typeof style === "string") {
    ctx.filter = filter;
    put(ctx, style);
    ctx.filter = "none";
    return;
  }

  // Soft texture: blur the shape, not the texture. Draw a soft mask, then pour the texture into it.
  if (!pixels) return;
  const scratch = scratchFor("mask", ctx, transform, pixels);
  scratch.lineCap = ctx.lineCap;
  scratch.lineJoin = ctx.lineJoin;
  scratch.filter = filter;
  put(scratch, "#000");
  scratch.filter = "none";
  scratch.globalCompositeOperation = "source-in";
  scratch.fillStyle = style;
  const area = pad(boundsOf(prepared.local), prepared.reach);
  scratch.fillRect(area.x, area.y, area.w, area.h);
  layOver(ctx, scratch, pixels);
}

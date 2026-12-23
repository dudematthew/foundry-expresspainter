import { scratchContext, type Palette } from "./materials";
import { isErase, isFrame, type PreparedOp } from "./prepare";
import { boundsOf, overlap, pad } from "./rect";
import type { Rect } from "./types";

const scratches: Partial<Record<"mask" | "group", CanvasRenderingContext2D>> = {};

/** The part of a canvas, in whole pixels, that an area of the scene covers. */
function pixelsOf({ canvas }: CanvasRenderingContext2D, { a, d, e, f }: DOMMatrix, area: Rect): Rect | null {
  const x = Math.floor(area.x * a + e) - 1;
  const y = Math.floor(area.y * d + f) - 1;
  const w = Math.ceil((area.x + area.w) * a + e) + 1 - x;
  const h = Math.ceil((area.y + area.h) * d + f) + 1 - y;
  return overlap({ x, y, w, h }, { x: 0, y: 0, w: canvas.width, h: canvas.height });
}

/** A canvas the size of the target, with the same transform. Only the part in `pixels` is sure to be empty. */
function scratchFor(use: "mask" | "group", { canvas: { width, height } }: CanvasRenderingContext2D, transform: DOMMatrix, pixels: Rect) {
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
function layOver(ctx: CanvasRenderingContext2D, scratch: CanvasRenderingContext2D, { x, y, w, h }: Rect): void {
  scratch.restore();
  const transform = ctx.getTransform();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(scratch.canvas, x, y, w, h, x, y, w, h);
  ctx.setTransform(transform);
}

/**
 * Draw one op. The context's transform must map scene pixels to canvas pixels.
 * Each op is drawn in one go, so a half-transparent stroke that crosses itself doesn't get darker.
 */
export function drawOp(ctx: CanvasRenderingContext2D, prepared: PreparedOp, box: Palette): void {
  const { op, cuts, bounds, dx, dy, r } = prepared;
  if (cuts.length) {
    // What is cut off it must not touch anything else, so it is put together on its own first.
    const transform = ctx.getTransform();
    const pixels = pixelsOf(ctx, transform, bounds);
    if (!pixels) return;
    const group = scratchFor("group", ctx, transform, pixels);
    drawOp(group, { ...prepared, cuts: [] }, box);
    group.translate(dx, dy);
    group.rotate(r);
    for (const cut of cuts) drawOp(group, cut, box);
    return layOver(ctx, group, pixels);
  }
  // This has to be known before the canvas is turned.
  const pixels = prepared.blur ? pixelsOf(ctx, ctx.getTransform(), bounds) : null;
  ctx.save();
  ctx.translate(dx, dy);
  if (r) ctx.rotate(r);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.globalAlpha = op.a;
  if (isErase(op)) {
    ctx.globalCompositeOperation = isFrame(prepared) ? "destination-in" : "destination-out";
    paint(ctx, prepared, "#000", prepared.render, pixels);
  } else if (op.k === "stroke") {
    paint(ctx, prepared, box.style(op.paint, op.brush), prepared.render, pixels);
  } else {
    if (op.fill && prepared.closed) paint(ctx, prepared, box.style(op.fill, undefined, boundsOf(prepared.local)), "fill", pixels);
    if (op.shape === "rect" || op.shape === "polygon") ctx.lineJoin = "miter";
    if (op.line) paint(ctx, prepared, box.style(op.line), "stroke", pixels);
  }
  ctx.restore();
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

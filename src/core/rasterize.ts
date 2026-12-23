import { scratchContext, type PaintBox } from "./materials";
import { isErase, type PreparedOp } from "./prepare";
import { overlap } from "./rect";
import type { Rect } from "./types";

const scratches: Partial<Record<"mask" | "group", CanvasRenderingContext2D>> = {};

/** The part of a canvas, in whole pixels, that something can touch. */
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
export function drawOp(ctx: CanvasRenderingContext2D, prepared: PreparedOp, box: PaintBox): void {
  const { op, cuts, dx, dy } = prepared;
  if (cuts.length) {
    // Its eraser marks must not touch anything else, so it is put together on its own first.
    const transform = ctx.getTransform();
    const pixels = pixelsOf(ctx, transform, prepared.bounds);
    if (!pixels) return;
    const group = scratchFor("group", ctx, transform, pixels);
    drawOp(group, { ...prepared, cuts: [] }, box);
    group.translate(dx, dy);
    for (const cut of cuts) drawOp(group, cut, box);
    return layOver(ctx, group, pixels);
  }
  ctx.save();
  ctx.translate(dx, dy);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.globalAlpha = op.a;
  if (isErase(op)) {
    ctx.globalCompositeOperation = "destination-out";
    paint(ctx, prepared, "#000", prepared.render);
  } else if (op.k === "stroke") {
    paint(ctx, prepared, box.style(op.paint, op.brush), prepared.render);
  } else {
    if (op.fill && prepared.closed) paint(ctx, prepared, box.style(op.fill), "fill");
    if (op.shape === "rect" || op.shape === "polygon") ctx.lineJoin = "miter";
    if (op.line) paint(ctx, prepared, box.style(op.line), "stroke");
  }
  ctx.restore();
}

function paint(
  ctx: CanvasRenderingContext2D,
  prepared: PreparedOp,
  style: string | CanvasPattern | null,
  mode: "fill" | "stroke",
): void {
  if (!style) return; // Still loading; the surface repaints when it arrives.
  const { path, blur, lineWidth } = prepared;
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
  const filter = `blur(${blur * transform.a}px)`;
  if (typeof style === "string") {
    ctx.filter = filter;
    put(ctx, style);
    ctx.filter = "none";
    return;
  }

  // Soft texture: blur the shape, not the texture. Draw a soft mask, then pour the texture into it.
  const { bounds, dx, dy } = prepared;
  // The transform already includes the move, and the bounds do too.
  const pixels = pixelsOf(ctx, transform, { ...bounds, x: bounds.x - dx, y: bounds.y - dy });
  if (!pixels) return;
  const scratch = scratchFor("mask", ctx, transform, pixels);
  scratch.lineCap = ctx.lineCap;
  scratch.lineJoin = ctx.lineJoin;
  scratch.filter = filter;
  put(scratch, "#000");
  scratch.filter = "none";
  scratch.globalCompositeOperation = "source-in";
  scratch.fillStyle = style;
  scratch.fillRect(bounds.x - dx, bounds.y - dy, bounds.w, bounds.h);
  layOver(ctx, scratch, pixels);
}

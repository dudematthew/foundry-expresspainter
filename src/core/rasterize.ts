import { scratchContext, type PaintBox } from "./materials";
import { isErase, type PreparedOp } from "./prepare";

let scratch: CanvasRenderingContext2D | undefined;

/**
 * Draw one op. The context's transform must map scene pixels to canvas pixels.
 * Each op is drawn in one go, so a half-transparent stroke that crosses itself doesn't get darker.
 */
export function drawOp(ctx: CanvasRenderingContext2D, prepared: PreparedOp, box: PaintBox): void {
  const { op } = prepared;
  ctx.save();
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
  const { width, height } = ctx.canvas;
  scratch ??= scratchContext(width, height);
  if (scratch.canvas.width !== width || scratch.canvas.height !== height) {
    scratch.canvas.width = width;
    scratch.canvas.height = height;
  }
  scratch.save();
  scratch.setTransform(1, 0, 0, 1, 0, 0);
  scratch.clearRect(0, 0, width, height);
  scratch.setTransform(transform);
  scratch.lineCap = ctx.lineCap;
  scratch.lineJoin = ctx.lineJoin;
  scratch.filter = filter;
  put(scratch, "#000");
  scratch.filter = "none";
  scratch.globalCompositeOperation = "source-in";
  scratch.fillStyle = style;
  scratch.fillRect(-transform.e / transform.a, -transform.f / transform.d, width / transform.a, height / transform.d);
  scratch.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(scratch.canvas, 0, 0);
  ctx.setTransform(transform);
}

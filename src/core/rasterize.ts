import { fontOf, scratchContext, type Palette } from "./materials";
import { drawingsOf, isErase, isFrame, isText, paintsOf, type PreparedOp } from "./prepare";
import { acrossOf, isScatter, isThing, itemsOf, type StampPiece } from "./mix";
import { drawingOf, drawScattered } from "./scatter";
import { boundsOf, overlap, pad, union } from "./rect";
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
 * @param within  The only pixels that matter. The rest may be left out, which saves time where edges are soft.
 */
export function drawOp(ctx: CanvasRenderingContext2D, prepared: PreparedOp, box: Palette, solid = false, within?: Rect): void {
  const { op, cuts, bounds, dx, dy, r } = prepared;
  const seen = (pixels: Rect | null) => (pixels && within ? overlap(pixels, within) : pixels);
  if (cuts.length) {
    // What is cut off it must not touch anything else, so it is put together on its own first.
    const transform = ctx.getTransform();
    const pixels = seen(pixelsOf(ctx, transform, bounds));
    if (!pixels) return;
    const group = scratchFor(`group${depth++}`, ctx, transform, pixels);
    drawOp(group, { ...prepared, cuts: [] }, box, true, pixels);
    group.translate(dx, dy);
    group.rotate(r);
    for (const cut of cuts) drawOp(group, cut, box, false, pixels);
    depth--;
    return layOver(ctx, group, pixels, isErase(op) && !solid ? "destination-out" : "source-over");
  }
  // This has to be known before the canvas is turned.
  const pixels = prepared.blur || isText(op) || isScatter(op) ? seen(pixelsOf(ctx, ctx.getTransform(), bounds)) : null;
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
  } else if (isScatter(op)) {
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

/** A stamp as a picture. Drawing all its strokes again for each of hundreds would take seconds. */
interface Sprite {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** What part of the stamp it shows. */
  area: Rect;
}
const sprites = new WeakMap<Palette, Map<string, Sprite>>();
const keys = new WeakMap<StampPiece, string>();
const MOST_SPRITES = 24;
const LARGEST_SPRITE = 2048;

function spriteOf(piece: StampPiece, scale: number, box: Palette): Sprite | null {
  const drawings = drawingsOf(piece);
  if (!drawings.length) return null;
  const area = drawings.map(({ bounds }) => bounds).reduce(union);
  const fitted = Math.min(scale, LARGEST_SPRITE / Math.max(area.w, area.h));
  let known = sprites.get(box);
  if (!known) sprites.set(box, (known = new Map()));
  let name = keys.get(piece);
  if (!name) keys.set(piece, (name = JSON.stringify(piece.ops)));
  const key = `${fitted.toFixed(3)} ${name}`;
  let sprite = known.get(key);
  if (!sprite) {
    const ctx = scratchContext(Math.max(1, Math.ceil(area.w * fitted)), Math.max(1, Math.ceil(area.h * fitted)));
    ctx.setTransform(fitted, 0, 0, fitted, -area.x * fitted, -area.y * fitted);
    for (const drawing of drawings) drawOp(ctx, drawing, box);
    sprite = { canvas: ctx.canvas, area: { ...area, w: ctx.canvas.width / fitted, h: ctx.canvas.height / fitted } };
    // It isn't complete as long as one of its textures is loading.
    if (piece.ops.flatMap(paintsOf).some((paint) => !box.style(paint))) return sprite;
  }
  // The ones used last stay.
  known.delete(key);
  known.set(key, sprite);
  if (known.size > MOST_SPRITES) known.delete(known.keys().next().value!);
  return sprite;
}

/** Draw the things of a scatter stroke, as far as they are on this canvas. */
function scatter(ctx: CanvasRenderingContext2D, { op, local, reach }: PreparedOp, box: Palette, pixels: Rect | null): void {
  if (!isScatter(op) || !pixels) return;
  const { a, b, c, d, e, f } = ctx.getTransform();
  const far = reach * Math.hypot(a, b);
  // Good enough for the largest of them, with some to spare as turning a picture softens it a little.
  const sharp = Math.hypot(a, b) * (op.size / acrossOf(op)) * (1 + (op.vary ?? 0)) * 1.5;
  for (const { item: { piece, scale, angle, seed }, at } of itemsOf(op, local)) {
    const [x, y] = [a * at.x + c * at.y + e, b * at.x + d * at.y + f];
    if (x < pixels.x - far || y < pixels.y - far || x > pixels.x + pixels.w + far || y > pixels.y + pixels.h + far) continue;
    if (isThing(piece)) {
      const style = box.style(piece.paint);
      if (style) drawScattered(ctx, drawingOf(at, piece.thing, piece.w * scale, angle, seed), style, Math.atan2(b, a));
      continue;
    }
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    const sprite = spriteOf(piece, sharp, box);
    ctx.imageSmoothingQuality = "medium";
    if (sprite) ctx.drawImage(sprite.canvas, sprite.area.x, sprite.area.y, sprite.area.w, sprite.area.h);
    ctx.restore();
  }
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

/** Blurs broader than this many pixels are done on a smaller picture. */
const WIDE = 8;

/**
 * Soft edges, however broad. The time a blur takes grows with its radius, up to a fifth of a second for one large
 * stroke. But a blurred picture has no details, so a small one does just as well when it's enlarged.
 */
function softly(
  ctx: CanvasRenderingContext2D, style: string | CanvasPattern, radius: number, { x, y, w, h }: Rect,
  put: (target: CanvasRenderingContext2D, fill: string | CanvasPattern) => void, prepared: PreparedOp,
): void {
  const transform = ctx.getTransform();
  const scale = WIDE / radius;
  // Pixels at the rim have only one neighbor to blend with, so keep them outside.
  const rim = 2;
  const [wide, high] = [Math.ceil(w * scale) + 2 * rim, Math.ceil(h * scale) + 2 * rim];
  const small = scratches.small ??= scratchContext(1, 1);
  if (small.canvas.width < wide || small.canvas.height < high) {
    small.canvas.width = Math.max(small.canvas.width, wide);
    small.canvas.height = Math.max(small.canvas.height, high);
  }
  small.setTransform(1, 0, 0, 1, 0, 0);
  small.clearRect(0, 0, small.canvas.width, small.canvas.height);
  small.setTransform(new DOMMatrix([scale, 0, 0, scale, rim - x * scale, rim - y * scale]).multiply(transform));
  small.lineCap = ctx.lineCap;
  small.lineJoin = ctx.lineJoin;
  small.filter = `blur(${WIDE}px)`;
  put(small, typeof style === "string" ? style : "#000");
  small.filter = "none";
  const enlarge = (target: CanvasRenderingContext2D) => {
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.beginPath();
    target.rect(x, y, w, h);
    target.clip();
    target.drawImage(small.canvas, 0, 0, wide, high, x - rim / scale, y - rim / scale, wide / scale, high / scale);
    target.restore();
  };
  if (typeof style === "string") return enlarge(ctx);
  const mask = scratchFor("mask", ctx, transform, { x, y, w, h });
  enlarge(mask);
  mask.globalCompositeOperation = "source-in";
  mask.fillStyle = style;
  const area = pad(boundsOf(prepared.local), prepared.reach);
  mask.fillRect(area.x, area.y, area.w, area.h);
  layOver(ctx, mask, { x, y, w, h });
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
  const radius = blur * Math.hypot(transform.a, transform.b);
  if (radius > WIDE && pixels) return softly(ctx, style, radius, pixels, put, prepared);
  const filter = `blur(${radius}px)`;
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

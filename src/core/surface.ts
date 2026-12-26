import { scratchContext, type PaintBox } from "./materials";
import { isErase, isFrame, paintsOf, touches, type PreparedOp } from "./prepare";
import { rectToLocal } from "./placement";
import { drawOp } from "./rasterize";
import { intersects, overlap, pad, union } from "./rect";
import { changedArea } from "./rooms";
import type { Paint, Rect } from "./types";

/** Canvas size of a chunk, and the rim it shares with its neighbours so that scaled sampling shows no seams. */
export const TEXELS = 512;
export const GUTTER = 4;
const INNER = TEXELS - 2 * GUTTER;

export interface Chunk {
  key: string;
  /** The world area this chunk is responsible for (without the gutter). */
  rect: Rect;
  ctx: CanvasRenderingContext2D;
  /** The committed picture, kept apart while a stroke in progress is drawn over it. */
  base: CanvasRenderingContext2D | null;
}

export interface SurfaceListener {
  added(chunk: Chunk): void;
  changed(chunk: Chunk): void;
  removed(chunk: Chunk): void;
}

/**
 * The pixels of one paint layer. The ops are the truth and this is only their cached picture, cut into
 * chunks that exist only where there is paint. However many strokes a layer has, showing it costs a few sprites.
 */
export class Surface {
  readonly chunks = new Map<string, Chunk>();
  readonly #span: number;
  #ops: PreparedOp[] = [];
  /** Strokes in progress, ours or another GM's, with the chunks they have touched. */
  #live = new Map<string, { prepared: PreparedOp; chunks: Set<Chunk> }>();
  #pool: CanvasRenderingContext2D[] = [];
  /** Chunks where something was erased, perhaps everything. */
  readonly #suspects = new Set<Chunk>();
  #search = 0;

  constructor(
    /** Canvas pixels per scene pixel. */
    readonly resolution: number,
    /** Nothing is painted outside this area. */
    private readonly limits: Rect,
    private readonly box: PaintBox,
    private readonly listener: SurfaceListener,
  ) {
    this.#span = INNER / resolution;
  }

  get ops(): readonly PreparedOp[] {
    return this.#ops;
  }

  /** Where there may be paint, or null when the layer is empty. */
  get bounds(): Rect | null {
    const rects = this.#ops.filter((o) => !isErase(o.op)).map((o) => o.bounds);
    return rects.length ? overlap(rects.reduce(union), this.limits) : null;
  }

  /** Add and remove committed ops. Appending is incremental; anything else repaints the chunks involved. */
  update(added: PreparedOp[], removed: ReadonlySet<string>): void {
    if (!added.length && !removed.size) return;
    added.sort(byOrder);
    const gone = this.#ops.filter((o) => removed.has(o.id));
    const kept = gone.length ? this.#ops.filter((o) => !removed.has(o.id)) : this.#ops;
    const last = kept.at(-1);
    const append = !gone.length && added.length < 20 && (!last || !added[0] || byOrder(last, added[0]) < 0);
    this.#ops = [...kept, ...added];
    if (!append) this.#ops.sort(byOrder);

    const finished = added.filter((o) => this.#live.has(o.id));
    const leftovers = new Set<Chunk>();
    for (const op of finished) {
      for (const chunk of this.#live.get(op.id)!.chunks) leftovers.add(chunk);
      this.#live.delete(op.id);
    }

    if (append) {
      for (const op of added) {
        for (const chunk of this.#chunksFor(op)) {
          this.#draw(chunk.base ?? chunk.ctx, chunk, op);
          leftovers.add(chunk);
        }
      }
      for (const chunk of leftovers) this.#compose(chunk);
      return;
    }
    const dirty = new Set(leftovers);
    // A floor that grew by a square is still the same everywhere else.
    const grown = new Map(added.map((op) => [op.id, op]));
    const areas = new Map(gone.flatMap((op) => {
      const area = grown.has(op.id) && changedArea(op, grown.get(op.id)!);
      return area ? [[op.id, area] as const] : [];
    }));
    for (const op of [...gone, ...added]) for (const chunk of this.#chunksFor(op, areas.get(op.id))) dirty.add(chunk);
    for (const chunk of dirty) this.#repaint(chunk);
  }

  /**
   * Show a stroke in progress, or with null take it away again.
   * @param dirty  The part that changed since the last call. Leave it out if anything may have.
   */
  setLive(id: string, prepared: PreparedOp | null, dirty?: Rect): void {
    const entry = this.#live.get(id);
    if (!prepared) {
      this.#live.delete(id);
      entry?.chunks.forEach((chunk) => this.#compose(chunk));
      return;
    }
    const chunks = entry?.chunks ?? new Set<Chunk>();
    this.#live.set(id, { prepared, chunks });
    const before = new Set(chunks);
    for (const chunk of this.#chunksFor(prepared, dirty)) {
      chunks.add(chunk);
      before.delete(chunk);
      this.#compose(chunk, dirty);
    }
    if (!dirty) {
      for (const chunk of before) {
        chunks.delete(chunk);
        this.#compose(chunk);
      }
    }
  }

  /** Repaint whatever uses a paint, for when its image has just loaded. */
  refreshPaint(paint: Paint): void {
    const dirty = new Set<Chunk>();
    for (const op of this.#ops) if (paintsOf(op.op).includes(paint)) for (const c of this.#chunksFor(op)) dirty.add(c);
    for (const chunk of dirty) this.#repaint(chunk);
    for (const { prepared, chunks } of this.#live.values()) {
      if (paintsOf(prepared.op).includes(paint)) chunks.forEach((c) => this.#compose(c));
    }
  }

  /** Draw the whole layer afresh into a new canvas, at any scale. */
  render(area: Rect, scale: number): HTMLCanvasElement {
    const ctx = scratchContext(Math.ceil(area.w * scale), Math.ceil(area.h * scale));
    ctx.setTransform(scale, 0, 0, scale, -area.x * scale, -area.y * scale);
    for (const op of this.#ops) if (intersects(op.bounds, area)) drawOp(ctx, op, this.box);
    return ctx.canvas;
  }

  destroy(): void {
    clearTimeout(this.#search);
    this.#suspects.clear();
    this.#live.clear();
    this.#ops = [];
    for (const chunk of [...this.chunks.values()]) this.#release(chunk);
    this.#pool = [];
  }

  /** The chunks an op paints on, created where needed. Erasers never create chunks. */
  *#chunksFor(op: PreparedOp, within?: Rect): Generator<Chunk> {
    const reached = overlap(op.bounds, this.limits);
    const area = reached && within ? overlap(reached, within) : reached;
    if (!area) return;
    const rim = GUTTER / this.resolution;
    const [i0, i1] = [Math.floor((area.x - rim) / this.#span), Math.floor((area.x + area.w + rim) / this.#span)];
    const [j0, j1] = [Math.floor((area.y - rim) / this.#span), Math.floor((area.y + area.h + rim) / this.#span)];
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const rect = { x: i * this.#span, y: j * this.#span, w: this.#span, h: this.#span };
        if (!touches(op, pad(rect, rim))) continue;
        const key = `${i},${j}`;
        let chunk = this.chunks.get(key);
        if (!chunk) {
          if (isErase(op.op)) continue;
          chunk = { key, rect, ctx: scratchContext(TEXELS, TEXELS), base: null };
          this.chunks.set(key, chunk);
          this.listener.added(chunk);
        }
        yield chunk;
      }
    }
  }

  #draw(ctx: CanvasRenderingContext2D, chunk: Chunk, op: PreparedOp): void {
    const r = this.resolution;
    if (op.cuts.length) {
      // Cuts are costly to draw, and most don't reach this chunk.
      const area = rectToLocal(pad(chunk.rect, GUTTER / r), op);
      op = { ...op, cuts: op.cuts.filter((cut) => isFrame(cut) || touches(cut, area)) };
    }
    ctx.setTransform(r, 0, 0, r, GUTTER - chunk.rect.x * r, GUTTER - chunk.rect.y * r);
    drawOp(ctx, op, this.box);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  #repaint(chunk: Chunk): void {
    const ctx = chunk.base ?? chunk.ctx;
    ctx.clearRect(0, 0, TEXELS, TEXELS);
    const area = pad(chunk.rect, GUTTER / this.resolution);
    for (const op of this.#ops) if (touches(op, area)) this.#draw(ctx, chunk, op);
    this.#compose(chunk);
  }

  /** Bring the visible canvas up to date: the committed picture plus strokes in progress. */
  #compose(chunk: Chunk, dirty?: Rect): void {
    const live = [...this.#live.values()].filter((l) => l.chunks.has(chunk)).map((l) => l.prepared);
    if (!live.length) {
      if (chunk.base) {
        chunk.ctx.clearRect(0, 0, TEXELS, TEXELS);
        chunk.ctx.drawImage(chunk.base.canvas, 0, 0);
        this.#pool.push(chunk.base);
        chunk.base = null;
      }
      const area = pad(chunk.rect, GUTTER / this.resolution);
      if (!this.#ops.some((op) => !isErase(op.op) && touches(op, area))) return this.#release(chunk);
      this.listener.changed(chunk);
      if (this.#ops.some((op) => (isErase(op.op) || op.cuts.length) && touches(op, area))) this.#suspect(chunk);
      return;
    }

    if (!chunk.base) {
      chunk.base = this.#pool.pop() ?? scratchContext(TEXELS, TEXELS);
      chunk.base.clearRect(0, 0, TEXELS, TEXELS);
      chunk.base.drawImage(chunk.ctx.canvas, 0, 0);
    }
    const area = dirty ? this.#toTexels(chunk, dirty) : { x: 0, y: 0, w: TEXELS, h: TEXELS };
    if (!area) return;
    const { ctx } = chunk;
    ctx.save();
    ctx.beginPath();
    ctx.rect(area.x, area.y, area.w, area.h);
    ctx.clip();
    ctx.clearRect(area.x, area.y, area.w, area.h);
    ctx.drawImage(chunk.base.canvas, area.x, area.y, area.w, area.h, area.x, area.y, area.w, area.h);
    for (const op of live) this.#draw(ctx, chunk, op);
    ctx.restore();
    this.listener.changed(chunk);
  }

  /** A world area in whole canvas pixels of a chunk, so that clipping never cuts a pixel in half. */
  #toTexels(chunk: Chunk, area: Rect): Rect | null {
    const at = (v: number, origin: number) => (v - origin) * this.resolution + GUTTER;
    const x = Math.floor(at(area.x, chunk.rect.x));
    const y = Math.floor(at(area.y, chunk.rect.y));
    const w = Math.ceil(at(area.x + area.w, chunk.rect.x)) - x;
    const h = Math.ceil(at(area.y + area.h, chunk.rect.y)) - y;
    return overlap({ x, y, w, h }, { x: 0, y: 0, w: TEXELS, h: TEXELS });
  }

  /** Look later, when there is nothing else to do, whether there is anything left on a chunk. */
  #suspect(chunk: Chunk): void {
    this.#suspects.add(chunk);
    clearTimeout(this.#search);
    this.#search = setTimeout(() => this.#clearBlanks(), 400) as unknown as number;
  }

  /** Free the memory of chunks that were erased completely. They come back as soon as someone paints there. */
  #clearBlanks(): void {
    const [chunk] = this.#suspects;
    if (!chunk) return;
    this.#suspects.delete(chunk);
    if (this.chunks.get(chunk.key) === chunk && !chunk.base && isBlank(chunk.ctx.canvas)) this.#release(chunk);
    this.#search = setTimeout(() => this.#clearBlanks(), 20) as unknown as number;
  }

  #release(chunk: Chunk): void {
    if (!this.chunks.delete(chunk.key)) return;
    this.listener.removed(chunk);
  }
}

let reader: CanvasRenderingContext2D | undefined;

/** Reading a canvas can make the browser move it out of graphics memory for good, so read a copy. */
function isBlank(canvas: HTMLCanvasElement): boolean {
  reader ??= scratchContext(TEXELS, TEXELS, { willReadFrequently: true });
  reader.clearRect(0, 0, TEXELS, TEXELS);
  reader.drawImage(canvas, 0, 0);
  return new Uint32Array(reader.getImageData(0, 0, TEXELS, TEXELS).data.buffer).every((pixel) => !pixel);
}

export const byOrder = (a: PreparedOp, b: PreparedOp): number => a.op.t - b.op.t || (a.id < b.id ? -1 : 1);

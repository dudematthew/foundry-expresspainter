import { copiesIn, copyOf, isCopy, originalOf, type Period } from "./ground";
import { scratchContext, type PaintBox, type Palette } from "./materials";
import { isErase, isFrame, paintsOf, touches, type PreparedOp } from "./prepare";
import { rectToLocal } from "./placement";
import { drawOp } from "./rasterize";
import { intersects, overlap, pad, union } from "./rect";
import { changedArea } from "./rooms";
import type { Paint, Point, Rect } from "./types";

/** Canvas size of a chunk, and the rim it shares with its neighbours so that scaled sampling shows no seams. */
export const TEXELS = 512;
export const GUTTER = 4;
const INNER = TEXELS - 2 * GUTTER;

export interface Chunk {
  key: string;
  cell: Point;
  /** The world area this chunk is responsible for (without the gutter). */
  rect: Rect;
  ctx: CanvasRenderingContext2D;
  /** The committed picture, kept apart while a stroke in progress is drawn over it. */
  base: CanvasRenderingContext2D | null;
}

/** A block of chunks: first and last column, first and last row. */
type Cells = readonly [number, number, number, number];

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
  /** Everything that is drawn, with the copies on a layer that repeats. */
  #ops: PreparedOp[] = [];
  /** The same without copies, except those of eraser strokes. */
  #own: PreparedOp[] | null = null;
  #period: Period | null = null;
  /** The part that is drawn right now, and the chunks that may lie in it. */
  #window: Rect;
  #covered: Cells;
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
    this.#window = limits;
    this.#covered = this.#cellsOf(limits);
  }

  /** What is on the layer. On one that repeats, eraser strokes come with their copies, since those erase things too. */
  get ops(): readonly PreparedOp[] {
    return this.#period ? (this.#own ??= this.#ops.filter((o) => !isCopy(o.id) || isErase(o.op))) : this.#ops;
  }

  /** The same with all copies that can be seen. */
  get all(): readonly PreparedOp[] {
    return this.#ops;
  }

  /** Something that isn't on the layer yet, along with the copies it will have. */
  withCopies(item: PreparedOp): PreparedOp[] {
    return this.#period ? [item, ...copiesIn(item.bounds, this.#window, this.#period).map(({ key, by }) => copyOf(item, key, by))] : [item];
  }

  /** Let the picture start over at the edges of the map, or not. */
  setPeriod(period: Period | null): void {
    const { angle, w, h } = this.#period ?? {};
    if (angle === period?.angle && w === period?.w && h === period?.h) return;
    this.#period = period;
    this.#ops = this.#expanded();
    this.#own = null;
    for (const chunk of [...this.chunks.values()]) this.#repaint(chunk);
    this.#fill(this.#covered, null);
  }

  #expanded(): PreparedOp[] {
    const originals = this.#ops.filter((o) => !isCopy(o.id));
    return this.#period ? originals.flatMap((o) => this.withCopies(o)).sort(byOrder) : originals;
  }

  /**
   * Draw another part, for when the picture is moved behind its frame. Only what comes into view is drawn anew.
   * @param later  Leave gaps, since most of the picture is about to change anyway.
   */
  setWindow(window: Rect, later = false): void {
    const [before, now] = [this.#covered, this.#cellsOf(window)];
    this.#window = window;
    const same = now.every((v, i) => v === before[i]);
    if (same) return;
    for (const chunk of [...this.chunks.values()]) {
      const { x, y } = chunk.cell;
      if (x < now[0] || x > now[1] || y < now[2] || y > now[3]) this.#release(chunk);
    }
    if (this.#period) {
      this.#ops = this.#expanded();
      this.#own = null;
    }
    const both: Cells = [Math.max(now[0], before[0]), Math.min(now[1], before[1]), Math.max(now[2], before[2]), Math.min(now[3], before[3])];
    this.#covered = later ? both : now;
    if (!later) this.#fill(now, both);
  }

  #cellsOf({ x, y, w, h }: Rect): Cells {
    const rim = GUTTER / this.resolution;
    const at = (v: number) => Math.floor(v / this.#span);
    return [at(x - rim), at(x + w + rim), at(y - rim), at(y + h + rim)];
  }

  /** Draw the chunks in some cells that aren't there yet, except those known to be done. */
  #fill([i0, i1, j0, j1]: Cells, done: Cells | null): void {
    const rim = GUTTER / this.resolution;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (done && i >= done[0] && i <= done[1] && j >= done[2] && j <= done[3]) continue;
        if (this.chunks.has(`${i},${j}`)) continue;
        const rect = { x: i * this.#span, y: j * this.#span, w: this.#span, h: this.#span };
        if (this.#ops.some((op) => !isErase(op.op) && touches(op, pad(rect, rim)))) this.#repaint(this.#create(i, j, rect));
      }
    }
  }

  #create(i: number, j: number, rect: Rect): Chunk {
    const chunk: Chunk = { key: `${i},${j}`, cell: { x: i, y: j }, rect, ctx: scratchContext(TEXELS, TEXELS), base: null };
    this.chunks.set(chunk.key, chunk);
    this.listener.added(chunk);
    return chunk;
  }

  /** Where there may be paint, or null when the layer is empty. */
  get bounds(): Rect | null {
    const rects = this.#ops.filter((o) => !isErase(o.op)).map((o) => o.bounds);
    // One map is all there is to see of a layer that repeats.
    if (this.#period && !this.#period.angle && rects.length) return { x: 0, y: 0, w: this.#period.w, h: this.#period.h };
    return rects.length ? overlap(rects.reduce(union), this.limits) : null;
  }

  /** Add and remove committed ops. Appending is incremental; anything else repaints the chunks involved. */
  update(added: PreparedOp[], removed: ReadonlySet<string>): void {
    if (!added.length && !removed.size) return;
    if (this.#period) added = added.flatMap((o) => this.withCopies(o));
    this.#own = null;
    added.sort(byOrder);
    const gone = this.#ops.filter((o) => removed.has(originalOf(o.id)));
    const kept = gone.length ? this.#ops.filter((o) => !removed.has(originalOf(o.id))) : this.#ops;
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
    this.#setLive(id, prepared, dirty);
    if (!this.#period) return;
    const copies = new Map(prepared ? copiesIn(prepared.bounds, this.#window, this.#period).map(({ key, by }) => [key, by]) : []);
    for (const other of [...this.#live.keys()]) {
      if (isCopy(other) && originalOf(other) === id && !copies.has(other.slice(id.length + 1))) this.#setLive(other, null);
    }
    for (const [key, by] of copies) {
      const copy = copyOf(prepared!, key, by);
      // A copy that has just come into view is drawn as a whole.
      this.#setLive(copy.id, copy, dirty && this.#live.has(copy.id) ? { ...dirty, x: dirty.x + by.x, y: dirty.y + by.y } : undefined);
    }
  }

  #setLive(id: string, prepared: PreparedOp | null, dirty?: Rect): void {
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
    for (const op of this.#ops) if (intersects(op.bounds, area)) drawOp(ctx, op, this.#paletteFor(op));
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
    const reached = overlap(op.bounds, this.#window);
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
          chunk = this.#create(i, j, rect);
        }
        yield chunk;
      }
    }
  }

  #draw(ctx: CanvasRenderingContext2D, chunk: Chunk, op: PreparedOp, within?: Rect): void {
    const r = this.resolution;
    if (op.cuts.length) {
      // Cuts are costly to draw, and most don't reach this chunk.
      const area = rectToLocal(pad(chunk.rect, GUTTER / r), op);
      op = { ...op, cuts: op.cuts.filter((cut) => isFrame(cut) || touches(cut, area)) };
    }
    ctx.setTransform(r, 0, 0, r, GUTTER - chunk.rect.x * r, GUTTER - chunk.rect.y * r);
    drawOp(ctx, op, this.#paletteFor(op), false, within);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Textures on a layer that repeats have to fit the map. For something that lies across it, width and height trade places. */
  #paletteFor({ r }: PreparedOp): Palette {
    if (!this.#period) return this.box;
    const { w, h, angle } = this.#period;
    const quarters = (r - angle) / (Math.PI / 2);
    if (Math.abs(quarters - Math.round(quarters)) > 1e-3) return this.box;
    const across = Math.round(quarters) % 2 !== 0;
    const key = `${across ? h : w} ${across ? w : h}`;
    let palette = this.#palettes.get(key);
    if (!palette) this.#palettes.set(key, (palette = across ? this.box.repeating(h, w) : this.box.repeating(w, h)));
    return palette;
  }

  readonly #palettes = new Map<string, Palette>();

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
    for (const op of live) this.#draw(ctx, chunk, op, area);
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

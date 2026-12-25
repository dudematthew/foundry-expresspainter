import { boundsOf, pad } from "../core/rect";
import { Scattering } from "../core/scatter";
import type { BrushKind, Point } from "../core/types";
import type { Easel, OpDraft, Tool, ToolEvent } from "./tool";

/** Smoothing reaches back a few points, so that is how much of a stroke can still change as it grows. */
const TAIL = 10;

/** Brushes and the eraser. */
export class FreehandTool implements Tool {
  #points: Point[] = [];
  #op: OpDraft | null = null;
  #lastEnd: Point | null = null;
  /** For the scatter brush, which leaves things along the way instead of a line. */
  #scattering: Scattering | null = null;

  constructor(
    private readonly easel: Easel,
    private readonly erase: boolean,
  ) {}

  get busy(): boolean {
    return !!this.#op;
  }

  down({ points, shift }: ToolEvent): void {
    if (!this.easel.begin(this.erase)) return;
    const { brush, sizes, opacity, soft, smooth } = this.easel.options;
    const start = points.at(-1)!;
    if (brush === "scatter" && !this.erase) return this.#scatter(start, shift ? this.#lastEnd : null);
    const { paint } = this.easel.options;
    this.#op = this.erase
      ? { k: "stroke", brush: "marker", paint: "", size: sizes.eraser, a: 1, soft, smooth, erase: true }
      : { k: "stroke", brush, paint, size: sizes[brush as Exclude<BrushKind, "scatter">], a: opacity, soft, smooth };
    // As in Photoshop, Shift+click draws a straight line from where the last stroke ended.
    this.#points = shift && this.#lastEnd ? [{ ...this.#lastEnd, p: start.p }, start] : [start];
    this.easel.show(this.#op, this.#points);
  }

  #scatter(start: Point, from: Point | null): void {
    const { thing, sizes, scatter, opacity } = this.easel.options;
    const [size, { paint, spread, density }] = [sizes[thing], scatter[thing]];
    const seed = Math.floor(Math.random() * 1e6);
    this.#op = { k: "stroke", brush: "scatter", thing, seed, paint, size, a: opacity, soft: 0, smooth: 0 };
    this.#scattering = new Scattering({ size, spread, density, map: this.easel.map }, from ?? start);
    if (from) this.#scattering.to(start);
    this.#points = [start];
    this.easel.show(this.#op, this.#scattering.points);
  }

  drag({ points }: ToolEvent): void {
    if (!this.#op || this.#op.k !== "stroke") return;
    if (this.#scattering) {
      const added = points.flatMap((point) => this.#scattering!.to(point));
      this.#points = [points.at(-1)!];
      if (added.length) this.easel.show(this.#op, this.#scattering.points, pad(boundsOf(added), this.#op.size));
      return;
    }
    // Points closer together than this add data but nothing you can see.
    const spacing = Math.max(1 / this.easel.zoom, this.#op.size * 0.04);
    const from = Math.max(0, this.#points.length - TAIL);
    const count = this.#points.length;
    for (const point of points) {
      const last = this.#points.at(-1)!;
      if (Math.hypot(point.x - last.x, point.y - last.y) >= spacing) this.#points.push(point);
    }
    if (this.#points.length === count) return;
    const dirty = pad(boundsOf(this.#points.slice(from)), this.#op.size * (1 + this.#op.soft) + 2);
    this.easel.show(this.#op, this.#points, dirty);
  }

  up(event: ToolEvent): void {
    if (!this.#op) return;
    this.drag(event);
    const [op, points] = [this.#op, this.#scattering?.points ?? this.#points];
    this.#lastEnd = this.#points.at(-1)!;
    this.#reset();
    this.easel.commit(op, points);
  }

  cancel(): void {
    if (this.busy) this.easel.discard();
    this.#reset();
  }

  #reset(): void {
    this.#op = null;
    this.#scattering = null;
    this.#points = [];
  }
}

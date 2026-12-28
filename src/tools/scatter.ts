import { roomFor, Scattering } from "../core/mix";
import { boundsOf, pad } from "../core/rect";
import type { Point } from "../core/types";
import type { Easel, Load, Tool, ToolEvent } from "./tool";

/** Leaves stamps along the way, like a brush. */
export class ScatterTool implements Tool {
  #load: Load | null = null;
  #places: Scattering | null = null;
  #lastEnd: Point | null = null;

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return !!this.#places;
  }

  down({ points, shift }: ToolEvent): void {
    const load = this.easel.stamp.load();
    if (!load || !this.easel.begin(false)) return;
    this.easel.stamp.hide();
    const { op, width, most } = load;
    const start = points.at(-1)!;
    // As with the brushes, Shift+click goes in a straight line from the last one.
    const from = shift ? this.#lastEnd : null;
    const { density, follow } = this.easel.options.scatter;
    this.#load = load;
    this.#places = new Scattering({ width, density, follow, most, room: (i) => roomFor(op, i), map: this.easel.map }, from ?? start);
    if (from) this.#places.to(start);
    this.#lastEnd = start;
    this.easel.show(op, this.#places.points);
  }

  drag({ points }: ToolEvent): void {
    if (!this.#places || !this.#load) return;
    const changed = points.flatMap((point) => this.#places!.to(point));
    this.#lastEnd = points.at(-1)!;
    if (changed.length) this.easel.show(this.#load.op, this.#places.points, pad(boundsOf(changed), this.#load.op.size / 2 + 1));
  }

  hover({ points }: ToolEvent): void {
    this.easel.stamp.show(points.at(-1)!, 0, true);
  }

  up(event: ToolEvent): void {
    if (!this.#places || !this.#load) return;
    this.drag(event);
    const [{ op, walls }, { points }] = [this.#load, this.#places];
    this.#reset();
    this.easel.commit(op, points, walls(points));
    this.easel.stamp.shuffle();
  }

  cancel(): void {
    if (this.busy) this.easel.discard();
    this.#reset();
    this.leave();
  }

  leave(): void {
    if (!this.busy) this.easel.stamp.hide();
  }

  #reset(): void {
    this.#places = this.#load = null;
  }
}

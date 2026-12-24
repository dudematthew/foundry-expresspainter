import type { Point } from "../core/types";
import { THRESHOLD } from "./move";
import type { Easel, Tool, ToolEvent } from "./tool";

/** Puts doors and windows into walls: a click for one square, or drag for any width. */
export class DoorTool implements Tool {
  #start: Point | null = null;
  #dragged = false;

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return !!this.#start;
  }

  down({ points, shift }: ToolEvent): void {
    const at = points.at(-1)!;
    this.#dragged = false;
    if (this.easel.openings.show(null, at, shift)) this.#start = at;
  }

  drag({ points, shift }: ToolEvent): void {
    if (!this.#start) return;
    const at = points.at(-1)!;
    this.#dragged ||= Math.hypot(at.x - this.#start.x, at.y - this.#start.y) * this.easel.zoom >= THRESHOLD;
    if (this.#dragged) this.easel.openings.show(this.#start, at, shift);
  }

  hover({ points, shift }: ToolEvent): void {
    if (!this.busy) this.easel.openings.show(null, points.at(-1)!, shift);
  }

  up({ points, shift }: ToolEvent): void {
    const start = this.#start;
    this.#start = null;
    if (start) this.easel.openings.put(this.#dragged ? start : null, this.#dragged ? points.at(-1)! : start, shift);
  }

  cancel(): void {
    this.#start = null;
    this.leave();
  }

  leave(): void {
    if (!this.busy) this.easel.openings.hide();
  }
}

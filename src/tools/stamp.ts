import type { Point } from "../core/types";
import { STEP } from "./move";
import type { Easel, Tool, ToolEvent } from "./tool";

/** Puts down a stamp with every click. */
export class StampTool implements Tool {
  #angle = 0;
  #at: Point | null = null;
  #down = false;

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return this.#down;
  }

  down(event: ToolEvent): void {
    this.#down = true;
    this.hover(event);
  }

  drag(event: ToolEvent): void {
    this.hover(event);
  }

  hover({ points, shift }: ToolEvent): void {
    this.#at = points.at(-1)!;
    this.easel.stamp.show(this.#at, this.#angle, shift);
  }

  up({ points, shift }: ToolEvent): void {
    if (!this.#down) return;
    this.#down = false;
    this.easel.stamp.put(points.at(-1)!, this.#angle, shift);
  }

  turn(direction: number): boolean {
    this.#angle += direction * STEP;
    if (this.#at) this.easel.stamp.show(this.#at, this.#angle, false);
    return true;
  }

  cancel(): void {
    this.#down = false;
    this.leave();
  }

  leave(): void {
    this.#at = null;
    this.easel.stamp.hide();
  }
}

import type { Easel, Tool, ToolEvent } from "./tool";

/** The paint bucket. */
export class FillTool implements Tool {
  #down = false;

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return this.#down;
  }

  down(): void {
    this.#down = true;
  }

  drag(): void {}

  up({ points }: ToolEvent): void {
    if (!this.#down) return;
    this.#down = false;
    this.easel.filling.fill(points.at(-1)!);
  }

  cancel(): void {
    this.#down = false;
  }
}

import type { Easel, Tool, ToolEvent } from "./tool";

/** Click to write something, or on a text to change it. */
export class TextTool implements Tool {
  #down = false;

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return this.easel.letters.open;
  }

  down(): void {
    // A click next to a text that is being written finishes it, and nothing more.
    this.#down = !this.busy;
    this.easel.letters.finish();
  }

  drag(): void {}

  /** Only now, since pressing the mouse button takes the focus away from any field. */
  up({ points }: ToolEvent): void {
    if (this.#down) this.easel.letters.start(points.at(-1)!);
    this.#down = false;
  }

  finish(): void {
    this.easel.letters.finish();
  }

  /** Whatever comes in between, what was typed is kept. Only Escape in the field throws it away. */
  cancel(): void {
    this.#down = false;
    this.easel.letters.finish();
  }
}

import type { Point } from "../core/types";
import { STEP, THRESHOLD } from "./move";
import type { Easel, Tool, ToolEvent } from "./tool";

/** Drags the ground along under the tokens. Locked layers stay, and so do tokens, unless they were clicked. */
export class TravelTool implements Tool {
  #press: { start: Point; token: string | null; moving: boolean } | null = null;
  #at: Point | null = null;

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return !!this.#press;
  }

  down({ points }: ToolEvent): void {
    const start = points.at(-1)!;
    this.#press = { start, token: this.easel.traveling.tokenAt(start), moving: false };
  }

  drag({ points, shift }: ToolEvent): void {
    const press = this.#press;
    if (!press) return;
    const { traveling, options, zoom } = this.easel;
    const at = points.at(-1)!;
    const by = { x: at.x - press.start.x, y: at.y - press.start.y };
    if (!press.moving) {
      if (Math.hypot(by.x, by.y) * zoom < THRESHOLD) return;
      if (!traveling.begin()) return void (this.#press = null);
      press.moving = true;
    }
    // The ground clicks into place by whole squares, so that what is on the grid stays on it.
    const { x, y } = options.snap && !shift ? this.#squares(by) : by;
    traveling.move({ x, y });
    this.easel.measure({ width: Math.hypot(x, y) }, at);
  }

  up(event: ToolEvent): void {
    this.drag(event);
    const press = this.#press;
    this.#press = null;
    if (!press) return;
    this.easel.measure(null);
    if (press.moving) this.easel.traveling.finish();
    else if (press.token) this.easel.traveling.toggleToken(press.token);
  }

  hover({ points }: ToolEvent): void {
    this.#at = points.at(-1)!;
    this.easel.traveling.hover(this.easel.traveling.tokenAt(this.#at));
  }

  leave(): void {
    this.easel.traveling.hover(null);
  }

  nudge(x: number, y: number, fine: boolean): boolean {
    if (this.busy) return true;
    const { size } = this.easel.digging.grid;
    const step = this.easel.options.snap && !fine ? size : size / 10;
    this.easel.traveling.step((goal) => ({ ...goal, x: goal.x + x * step, y: goal.y + y * step }));
    return true;
  }

  /** Around the pointer, which is where the vehicle is that turns off. */
  turn(direction: number): boolean {
    if (this.busy) return true;
    const { options, map } = this.easel;
    const at = this.#at ?? { x: map.w / 2, y: map.h / 2 };
    this.easel.traveling.turn(direction * STEP, options.snap ? this.easel.snap(at, true) : at);
    return true;
  }

  cancel(): void {
    const press = this.#press;
    this.#press = null;
    if (press?.moving) {
      this.easel.measure(null);
      this.easel.traveling.discard();
    } else this.easel.traveling.finish();
  }

  #squares({ x, y }: Point): Point {
    const zero = this.easel.snap({ x: 0, y: 0 });
    const to = this.easel.snap({ x: zero.x + x, y: zero.y + y });
    return { x: to.x - zero.x, y: to.y - zero.y };
  }
}

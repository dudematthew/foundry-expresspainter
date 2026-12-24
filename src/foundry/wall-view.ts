import type { Wall } from "../core/wallcut";
import type { Segment } from "../core/walls";
import { colorOf } from "./wall-types";

/** What a change would do to the walls. */
export interface WallPlan {
  before: readonly Wall[];
  after: readonly Wall[];
}

/** Shows the scene's walls as thin lines while painting, for the GM only. */
export class WallView {
  /** The walls that stay as they are, and on top of them those that are being changed. */
  #still: PIXI.Graphics | null = null;
  #moving: PIXI.Graphics | null = null;
  #frame = 0;
  #plan: WallPlan | null = null;
  #marked: Segment | null = null;
  /** What `still` shows, so that it isn't drawn again for nothing. */
  #drawn = "";
  #version = 0;

  constructor(
    /** All walls, or nothing while they shouldn't be seen. */
    private readonly source: () => Iterable<Wall>,
    private readonly zoom: () => number,
  ) {}

  open(overlay: PIXI.Container, origin: PIXI.IPointData): void {
    this.#still = overlay.addChild(new PIXI.Graphics());
    this.#moving = overlay.addChild(new PIXI.Graphics());
    for (const lines of [this.#still, this.#moving]) lines.position.set(origin.x, origin.y);
    this.redraw();
  }

  close(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#still = this.#moving = this.#plan = this.#marked = null;
  }

  /** Show the walls as they would be after a change that isn't made yet. */
  preview(plan: WallPlan | null): void {
    if (!plan && !this.#plan) return;
    this.#plan = plan;
    this.#soon();
  }

  /** Point out one stretch of a wall. */
  mark(segment: Segment | null): void {
    if (segment?.join() === this.#marked?.join()) return;
    this.#marked = segment;
    this.#soon();
  }

  /** The walls themselves may have changed, or how they should look. */
  redraw(): void {
    this.#version++;
    this.#soon();
  }

  #soon(): void {
    if (this.#still) this.#frame ||= requestAnimationFrame(() => this.#draw());
  }

  #draw(): void {
    this.#frame = 0;
    const [still, moving] = [this.#still, this.#moving];
    if (!still || !moving || still.destroyed || moving.destroyed) return;
    const pixel = 1 / this.zoom();
    const absent = new Set(this.#plan?.before.map(({ _id }) => _id));
    const state = [this.#version, pixel, ...absent].join();
    if (state !== this.#drawn) {
      this.#drawn = state;
      still.clear();
      drawWalls(still, [...this.source()].filter(({ _id }) => !absent.has(_id)), pixel);
    }
    moving.clear();
    drawWalls(moving, this.#plan?.after ?? [], pixel);
    if (this.#marked) {
      const [x1, y1, x2, y2] = this.#marked;
      moving.lineStyle(8 * pixel, 0x000000, 0.6).moveTo(x1, y1).lineTo(x2, y2);
      moving.lineStyle(5 * pixel, 0xffa726, 1).moveTo(x1, y1).lineTo(x2, y2);
    }
  }
}

function drawWalls(lines: PIXI.Graphics, walls: readonly Wall[], pixel: number): void {
  // All dark edges first, so that they don't cut through each other at the corners.
  lines.lineStyle(4 * pixel, 0x000000, 0.75);
  for (const { c } of walls) lines.moveTo(c[0], c[1]).lineTo(c[2], c[3]);
  // One color at a time, with squares rather than circles: far less work for the graphics card.
  const colors = new Set(walls.map(colorOf));
  for (const color of colors) {
    const group = colors.size > 1 ? walls.filter((wall) => colorOf(wall) === color) : walls;
    lines.lineStyle(2 * pixel, color, 1);
    for (const { c } of group) lines.moveTo(c[0], c[1]).lineTo(c[2], c[3]);
    for (const [half, fill] of [[3, 0x000000], [2, color]] as const) {
      lines.lineStyle(0).beginFill(fill);
      for (const { c } of group) for (const i of [0, 2]) lines.drawRect(c[i]! - half * pixel, c[i + 1]! - half * pixel, 2 * half * pixel, 2 * half * pixel);
      lines.endFill();
    }
  }
}

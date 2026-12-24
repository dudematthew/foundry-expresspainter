import type { Matrix } from "../core/placement";
import { moveWall, type Wall } from "../core/wallcut";
import type { Segment } from "../core/walls";
import { colorOf } from "./wall-types";

/** What a change would do to the walls. */
export interface WallPlan {
  before: readonly Wall[];
  after: readonly Wall[];
}

/** Shows the scene's walls as thin lines while painting, for the GM only. */
export class WallView {
  /** The walls that stay as they are, then those that a change would leave, and those that hang from the pointer. */
  #still: PIXI.Graphics | null = null;
  #rest: PIXI.Graphics | null = null;
  #carried: PIXI.Graphics | null = null;
  #waiting = false;
  #plan: WallPlan | null = null;
  #load: { walls: readonly Wall[]; matrix: Matrix } | null = null;
  #marked: Segment | null = null;
  /** What `still` and `carried` show, so that they aren't drawn again for nothing. */
  #drawn = "";
  #drawnLoad: readonly Wall[] | null = null;
  #version = 0;

  constructor(
    /** All walls, or nothing while they shouldn't be seen. */
    private readonly source: () => Iterable<Wall>,
    private readonly zoom: () => number,
  ) {}

  open(overlay: PIXI.Container, origin: PIXI.IPointData): void {
    const group = overlay.addChild(new PIXI.Container());
    group.position.set(origin.x, origin.y);
    this.#still = group.addChild(new PIXI.Graphics());
    this.#rest = group.addChild(new PIXI.Graphics());
    this.#carried = group.addChild(new PIXI.Graphics());
    this.redraw();
  }

  close(): void {
    this.#still = this.#rest = this.#carried = this.#plan = this.#load = this.#marked = this.#drawnLoad = null;
  }

  /** Show the walls as they would be after a change that isn't made yet. */
  preview(plan: WallPlan | null): void {
    if (!plan && !this.#plan && !this.#load) return;
    this.#plan = plan;
    this.#load = null;
    this.#soon();
  }

  /**
   * Show walls that are being moved, along with what that leaves behind.
   * They are drawn once and then only moved, just like the paint, so the two stay together.
   */
  carry(plan: WallPlan, walls: readonly Wall[], matrix: Matrix): void {
    this.#plan = plan;
    this.#load = { walls, matrix };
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
    this.#drawnLoad = null;
    this.#soon();
  }

  /** Once all of the current event is dealt with, but still before the next picture. Any later would look like lag. */
  #soon(): void {
    if (this.#waiting || !this.#still) return;
    this.#waiting = true;
    queueMicrotask(() => {
      this.#waiting = false;
      this.#draw();
    });
  }

  #draw(): void {
    const [still, rest, carried] = [this.#still, this.#rest, this.#carried];
    if (!still || !rest || !carried || still.destroyed) return;
    const pixel = 1 / this.zoom();
    const absent = new Set(this.#plan?.before.map(({ _id }) => _id));
    const state = [this.#version, pixel, ...absent].join();
    if (state !== this.#drawn) {
      this.#drawn = state;
      still.clear();
      drawWalls(still, [...this.source()].filter(({ _id }) => !absent.has(_id)), pixel);
    }
    rest.clear();
    drawWalls(rest, this.#plan?.after ?? [], pixel);
    if (this.#marked) {
      const [x1, y1, x2, y2] = this.#marked;
      rest.lineStyle(8 * pixel, 0x000000, 0.6).moveTo(x1, y1).lineTo(x2, y2);
      rest.lineStyle(5 * pixel, 0xffa726, 1).moveTo(x1, y1).lineTo(x2, y2);
    }
    this.#drawLoad(carried, pixel);
  }

  #drawLoad(carried: PIXI.Graphics, pixel: number): void {
    const load = this.#load;
    if (!load) {
      carried.clear();
      this.#drawnLoad = null;
      return;
    }
    const [a, b, c, d, x, y] = load.matrix;
    // Resizing would stretch the lines themselves, so then the walls are drawn anew.
    const rigid = Math.abs(a * a + b * b - 1) < 1e-6 && Math.abs(c * c + d * d - 1) < 1e-6;
    if (!rigid || this.#drawnLoad !== load.walls) {
      carried.clear();
      drawWalls(carried, rigid ? load.walls : load.walls.map((wall) => moveWall(wall, load.matrix)), pixel);
      this.#drawnLoad = rigid ? load.walls : null;
    }
    carried.transform.setFromMatrix(rigid ? new PIXI.Matrix(a, b, c, d, x, y) : new PIXI.Matrix());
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

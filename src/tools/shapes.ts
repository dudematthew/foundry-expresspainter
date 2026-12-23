import simplify from "simplify-js";
import type { Point, ShapeKind } from "../core/types";
import type { Easel, OpDraft, Tool, ToolEvent } from "./tool";

function shapeOp({ options }: Easel, shape: ShapeKind): OpDraft | null {
  const line = shape === "line" || options.lineOn ? options.paint : undefined;
  const fill = shape !== "line" && options.fillOn ? options.fill : undefined;
  if (!line && !fill) return null;
  // Keys with no value are left out, since they would be saved as null.
  return {
    k: "shape", shape, a: options.opacity, soft: options.soft, width: options.lineWidth,
    ...(line && { line }), ...(fill && { fill }),
  };
}

/** Straight line, rectangle and ellipse: drag from one point to another. */
export class DragShapeTool implements Tool {
  #start: Point | null = null;

  constructor(
    private readonly easel: Easel,
    private readonly shape: "line" | "rect" | "ellipse",
  ) {}

  get busy(): boolean {
    return !!this.#start;
  }

  down(event: ToolEvent): void {
    if (this.easel.begin(false)) this.#start = this.#place(event);
  }

  drag(event: ToolEvent): void {
    const op = shapeOp(this.easel, this.shape);
    if (!this.#start || !op) return;
    const end = this.#end(event);
    this.easel.show(op, [this.#start, end]);
    const [width, height] = [Math.abs(end.x - this.#start.x), Math.abs(end.y - this.#start.y)];
    this.easel.measure(this.shape === "line" ? { width: Math.hypot(width, height) } : { width, height }, end);
  }

  up(event: ToolEvent): void {
    const op = shapeOp(this.easel, this.shape);
    if (!this.#start) return;
    const start = this.#start;
    const end = this.#end(event);
    this.#start = null;
    this.easel.measure(null);
    const [width, height] = [Math.abs(end.x - start.x), Math.abs(end.y - start.y)];
    const visible = this.shape === "line" ? width + height > 2 : width > 2 && height > 2;
    if (op && visible) this.easel.commit(op, [start, end], this.easel.options.walls);
    else this.easel.discard();
  }

  cancel(): void {
    if (!this.busy) return;
    this.#start = null;
    this.easel.measure(null);
    this.easel.discard();
  }

  #place({ points, shift }: ToolEvent): Point {
    const { x, y } = points.at(-1)!;
    return this.easel.options.snap && !shift ? this.easel.snap({ x, y }) : { x, y };
  }

  #end(event: ToolEvent): Point {
    const end = this.#place(event);
    if (!event.alt) return end;
    const start = this.#start ?? end;
    const [dx, dy] = [end.x - start.x, end.y - start.y];
    if (this.shape === "line") {
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
      const length = Math.hypot(dx, dy);
      return { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length };
    }
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    return { x: start.x + side * (Math.sign(dx) || 1), y: start.y + side * (Math.sign(dy) || 1) };
  }
}

/** Click corner by corner. A double click, Enter or a click on the first corner closes it. */
export class PolygonTool implements Tool {
  #points: Point[] = [];
  #lastClick = 0;

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return this.#points.length > 0;
  }

  down(event: ToolEvent): void {
    const point = this.#place(event);
    if (!this.busy && !this.easel.begin(false)) return;
    const near = (p: Point | undefined) => !!p && Math.hypot(p.x - point.x, p.y - point.y) * this.easel.zoom < 10;
    const doubled = event.time - this.#lastClick < 300 && near(this.#points.at(-1));
    this.#lastClick = event.time;
    if (doubled || (this.#points.length > 2 && near(this.#points[0]))) return this.finish();
    if (near(this.#points.at(-1))) return;
    this.#points.push(point);
    this.#preview(point);
  }

  drag(event: ToolEvent): void {
    this.hover(event);
  }

  hover(event: ToolEvent): void {
    if (this.busy) this.#preview(this.#place(event));
  }

  up(): void {}

  finish(): void {
    const op = shapeOp(this.easel, "polygon");
    const points = this.#points;
    this.#points = [];
    if (op && points.length > 2) this.easel.commit(op, points, this.easel.options.walls);
    else this.easel.discard();
  }

  stepBack(): boolean {
    if (!this.busy) return false;
    this.#points.pop();
    if (this.busy) this.#preview(this.#points.at(-1)!);
    else this.easel.discard();
    return true;
  }

  cancel(): void {
    if (!this.busy) return;
    this.#points = [];
    this.easel.discard();
  }

  #preview(next: Point): void {
    const op = shapeOp(this.easel, "polygon");
    if (op) this.easel.show(op, [...this.#points, next]);
  }

  #place({ points, shift }: ToolEvent): Point {
    const { x, y } = points.at(-1)!;
    return this.easel.options.snap && !shift ? this.easel.snap({ x, y }) : { x, y };
  }
}

/** Trace an area in one go: a lake, a clearing, a cave. */
export class FreeShapeTool implements Tool {
  #points: Point[] = [];

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return this.#points.length > 0;
  }

  down({ points }: ToolEvent): void {
    const { x, y } = points.at(-1)!;
    if (this.easel.begin(false)) this.#points = [{ x, y }];
  }

  drag({ points }: ToolEvent): void {
    if (!this.busy) return;
    for (const { x, y } of points) {
      const last = this.#points.at(-1)!;
      if (Math.hypot(x - last.x, y - last.y) * this.easel.zoom >= 3) this.#points.push({ x, y });
    }
    const op = shapeOp(this.easel, "free");
    if (op && this.#points.length > 2) this.easel.show(op, [...this.#points]);
  }

  up(event: ToolEvent): void {
    this.drag(event);
    const op = shapeOp(this.easel, "free");
    // Fewer points make a rounder, calmer outline.
    const points = simplify(this.#points, (1 + 4 * this.easel.options.smooth) / this.easel.zoom, true);
    this.#points = [];
    if (op && points.length > 2) this.easel.commit(op, points, this.easel.options.walls);
    else this.easel.discard();
  }

  cancel(): void {
    if (!this.busy) return;
    this.#points = [];
    this.easel.discard();
  }
}

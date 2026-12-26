import { Tunnel } from "../core/rooms";
import type { Point, Rect } from "../core/types";
import type { Easel, Tool, ToolEvent } from "./tool";

/** Rooms and corridors on the grid, square by square. With Alt, they are filled in again. */
export class DungeonTool implements Tool {
  #tunnel: Tunnel | null = null;
  /** The square that a room starts from. */
  #corner: Point | null = null;

  constructor(private readonly easel: Easel) {}

  get busy(): boolean {
    return !!this.#tunnel || !!this.#corner;
  }

  down({ points, alt }: ToolEvent): void {
    if (!this.easel.digging.begin(alt)) return;
    const at = this.#square(points.at(-1)!);
    const { dungeon, corridor } = this.easel.options;
    if (dungeon === "corridor") this.#tunnel = new Tunnel(corridor, at);
    else this.#corner = whole(at);
    this.#show(at);
  }

  drag({ points }: ToolEvent): void {
    if (!this.busy) return;
    const news = points.map((p) => this.#tunnel?.to(this.#square(p)) ?? true);
    if (news.some(Boolean)) this.#show(this.#square(points.at(-1)!));
  }

  up(event: ToolEvent): void {
    if (!this.busy) return;
    this.drag(event);
    this.#stop();
    this.easel.digging.commit();
  }

  hover({ points }: ToolEvent): void {
    const at = this.#square(points.at(-1)!);
    const { dungeon, corridor } = this.easel.options;
    const squares = dungeon === "corridor" ? new Tunnel(corridor, at).squares : [whole(at)];
    this.#mark(squares.map((square) => this.#rect(square)));
  }

  leave(): void {
    this.#mark(null);
  }

  cancel(): void {
    this.#mark(null);
    if (!this.busy) return;
    this.#stop();
    this.easel.digging.discard();
  }

  /** The dashed line belongs to the Select tool as well, so only take away our own. */
  #mark(area: readonly Rect[] | null): void {
    if (!area && !this.#marked) return;
    this.#marked = !!area;
    this.easel.digging.mark(area);
  }

  #marked = false;
  #last = "";

  #show(at: Point): void {
    if (this.#tunnel) {
      const area = this.#tunnel.squares.map((square) => this.#rect(square));
      this.#mark(area);
      return this.easel.digging.show(area);
    }
    const [from, to] = [this.#corner!, whole(at)];
    const room = this.#rect(
      { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y) },
      Math.abs(to.x - from.x) + 1, Math.abs(to.y - from.y) + 1,
    );
    const key = Object.values(room).join();
    if (key === this.#last) return;
    this.#last = key;
    this.#mark([room]);
    this.easel.digging.show([room]);
    this.easel.measure({ width: room.w, height: room.h }, { x: room.x + room.w, y: room.y + room.h });
  }

  #stop(): void {
    this.#tunnel = this.#corner = null;
    this.#last = "";
    this.easel.measure(null);
  }

  /** Where a point is, counted in squares. */
  #square({ x, y }: Point): Point {
    const { grid } = this.easel.digging;
    return { x: (x - grid.x) / grid.size, y: (y - grid.y) / grid.size };
  }

  #rect({ x, y }: Point, w = 1, h = 1): Rect {
    const { grid } = this.easel.digging;
    return { x: grid.x + x * grid.size, y: grid.y + y * grid.size, w: w * grid.size, h: h * grid.size };
  }
}

const whole = ({ x, y }: Point): Point => ({ x: Math.floor(x), y: Math.floor(y) });

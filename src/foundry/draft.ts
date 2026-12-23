import { encodePoints } from "../core/codec";
import { prepareOp } from "../core/prepare";
import { union } from "../core/rect";
import type { Surface } from "../core/surface";
import type { Op, Point, Rect } from "../core/types";
import type { OpDraft } from "../tools/tool";

/** Something being drawn right now: shown at most once per frame, however fast the pen reports. */
export class Draft {
  readonly id = foundry.utils.randomID();
  #frame = 0;
  #next: { op: Op; points: Point[] } | null = null;
  #dirty: Rect | null = null;
  #whole = true;

  constructor(
    readonly layer: string,
    private readonly surface: Surface,
    private readonly broadcast: (op: Op) => void,
  ) {}

  show(op: OpDraft, points: Point[], dirty?: Rect): void {
    this.#next = { op: { ...op, t: Number.MAX_SAFE_INTEGER, pts: "" } as Op, points };
    if (!dirty) this.#whole = true;
    else this.#dirty = this.#dirty ? union(this.#dirty, dirty) : dirty;
    this.#frame ||= requestAnimationFrame(() => this.#draw());
  }

  /** Stop updating. The last picture stays until the finished op replaces it. */
  stop(): void {
    cancelAnimationFrame(this.#frame);
    this.#next = null;
  }

  discard(): void {
    this.stop();
    this.surface.setLive(this.id, null);
  }

  #draw(): void {
    this.#frame = 0;
    if (!this.#next) return;
    const { op, points } = this.#next;
    this.surface.setLive(this.id, prepareOp(this.id, op, points, false), this.#whole ? undefined : this.#dirty!);
    this.#whole = false;
    this.#dirty = null;
    this.broadcast({ ...op, pts: encodePoints(points) });
  }
}

import type { Op, Point, Rect } from "../core/types";
import type { ToolOptions } from "../ui/state.svelte";

export type OpDraft = Omit<Extract<Op, { k: "stroke" }>, "t" | "pts"> | Omit<Extract<Op, { k: "shape" }>, "t" | "pts">;

/** What a tool can do to the scene. Tools know nothing about Foundry, which is how new ones stay small. */
export interface Easel {
  readonly options: Readonly<ToolOptions>;
  /** Screen pixels per scene pixel. */
  readonly zoom: number;
  /** Get ready to paint on the selected layer. False if that isn't possible. */
  begin(erasing: boolean): boolean;
  /** Show work in progress. `dirty` is the part that changed, if the tool knows. */
  show(op: OpDraft, points: Point[], dirty?: Rect): void;
  /** Keep the work, optionally with walls along it. */
  commit(op: OpDraft, points: Point[], walls?: boolean): void;
  /** Throw the work in progress away. */
  discard(): void;
  snap(point: Point): Point;
  /** Show the size of something in grid units next to the pointer. */
  measure(text: { width: number; height?: number } | null, at?: Point): void;
}

export interface ToolEvent {
  /** Every position since the last event, at the full rate of the mouse or pen. The last one is current. */
  points: Point[];
  shift: boolean;
  alt: boolean;
  time: number;
}

export interface Tool {
  /** Is something being drawn right now? */
  readonly busy: boolean;
  down(event: ToolEvent): void;
  /** The pointer moved with the button held. */
  drag(event: ToolEvent): void;
  /** The pointer moved with no button held. */
  hover?(event: ToolEvent): void;
  up(event: ToolEvent): void;
  /** Enter was pressed. */
  finish?(): void;
  /** Take back the last step without giving up. False if there is nothing to take back. */
  stepBack?(): boolean;
  cancel(): void;
}

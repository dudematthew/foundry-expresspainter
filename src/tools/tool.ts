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
  /** @param halves  Also snap to the middle of squares and their sides, as Foundry does with tiles. */
  snap(point: Point, halves?: boolean): Point;
  /** Show the size of something in grid units next to the pointer. */
  measure(text: { width: number; height?: number } | null, at?: Point): void;
  readonly items: Items;
}

type Ids = ReadonlySet<string>;

/** Single things on the selected layer, for tools that rearrange what is already there. */
export interface Items {
  readonly gridSize: number;
  /** Can the selected layer be changed? If not, this tells the GM why. */
  editable(): boolean;
  /** The topmost thing at a point, on any layer that isn't hidden or locked. */
  pick(point: Point, reach: number): { layer: string; id: string } | null;
  /** Switch to a layer. False if it wasn't the selected one yet. */
  show(layer: string): boolean;
  /** Everything that lies inside an area, or everything there is. */
  enclosed(area: Rect | null): string[];
  existing(ids: Ids): Ids;
  frames(ids: Ids): Rect[];
  /** Top-left corner of a group, without the thickness of its lines. This is what snaps to the grid. */
  corner(ids: Ids): Point | null;
  outline(ids: Ids, box?: Rect): void;
  hover(item: { layer: string; id: string } | null): void;
  /** Take things off the layer to carry them around. */
  lift(ids: Ids, how: { copy: boolean; whole: boolean }): boolean;
  /** Show them this far from where they were. Returns how far they really went. */
  carry(by: Point): Point;
  /** Put them down. Returns their ids, which are new for copies. */
  drop(by: Point): string[];
  /** Put them back. */
  release(): void;
  nudge(ids: Ids, by: Point): void;
  duplicate(ids: Ids, by: Point): string[];
  remove(ids: Ids): void;
}

export interface ToolEvent {
  /** Every position since the last event, at the full rate of the mouse or pen. The last one is current. */
  points: Point[];
  shift: boolean;
  alt: boolean;
  /** Ctrl, or Cmd on a Mac. */
  ctrl: boolean;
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
  /** How many things are selected. */
  readonly selected?: number;
  nudge?(x: number, y: number, fine: boolean): boolean;
  duplicate?(): boolean;
  remove?(): boolean;
  selectAll?(): boolean;
  /** What is on the canvas changed. */
  refresh?(): void;
  cancel(): void;
}

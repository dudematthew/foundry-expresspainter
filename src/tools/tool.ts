import type { ScatterOp } from "../core/mix";
import type { Wall } from "../core/wallcut";
import type { DocChange } from "../foundry/scene-docs";
import type { Clip } from "../core/clip";
import type { Trip } from "../core/ground";
import type { Frame, Grip, Resize } from "../core/frame";
import type { Well } from "../core/recolor";
import type { Op, Paint, Point, Rect } from "../core/types";
import type { ToolOptions } from "../ui/state.svelte";

export type OpDraft = Omit<Extract<Op, { k: "stroke" }>, "t" | "pts"> | Omit<Extract<Op, { k: "shape" }>, "t" | "pts">;

/** What a tool can do to the scene. Tools know nothing about Foundry, which is how new ones stay small. */
export interface Easel {
  readonly options: Readonly<ToolOptions>;
  /** Screen pixels per scene pixel. */
  readonly zoom: number;
  /** The map without the empty space around it. */
  readonly map: Rect;
  /** Get ready to paint on the selected layer. False if that isn't possible. */
  begin(erasing: boolean): boolean;
  /** Show work in progress. `dirty` is the part that changed, if the tool knows. */
  show(op: OpDraft, points: Point[], dirty?: Rect): void;
  /** Keep the work, with these walls if it has some of its own. With walls switched on, shapes get walls and the eraser cuts them. */
  commit(op: OpDraft, points: Point[], walls?: Wall[]): void;
  /** Throw the work in progress away. */
  discard(): void;
  /** @param halves  Also snap to the middle of squares and their sides, as Foundry does with tiles. */
  snap(point: Point, halves?: boolean): Point;
  /** The same point, or a corner of the grid if one is close by on screen and snapping is on. */
  magnet(point: Point): Point;
  /** Show the size of something in grid units next to the pointer, or how far it is turned. */
  measure(size: { width: number; height?: number } | { angle: number } | null, at?: Point): void;
  readonly items: Items;
  readonly stamp: Stamping;
  readonly openings: Openings;
  readonly filling: Filling;
  readonly letters: Lettering;
  readonly digging: Digging;
  readonly traveling: Traveling;
}

/** The ground, which is every layer that isn't locked. */
export interface Traveling {
  /** Take hold of the ground. False after telling the GM that there is none. */
  begin(): boolean;
  /** Where it is now, compared with where it was then. */
  move(by: Point): void;
  /** Let it glide a step further. Steps in quick succession are one. */
  step(change: (goal: Trip) => Trip): void;
  /** Let it turn a step further. */
  turn(angle: number, pivot: Point): void;
  finish(): void;
  discard(): void;
  tokenAt(point: Point): string | null;
  /** Let a token go along with the ground, or stay again. */
  toggleToken(id: string): void;
  hover(token: string | null): void;
}

/** Rooms and corridors. */
export interface Digging {
  readonly grid: { x: number; y: number; size: number };
  /** Get ready to dig on the selected layer, or to fill in what is there. False if that isn't possible. */
  begin(filled: boolean): boolean;
  /** Show this area joined to the floors that it touches. */
  show(area: readonly Rect[]): void;
  /** Draw a dashed line around an area, or none. */
  mark(area: readonly Rect[] | null): void;
  commit(): void;
  discard(): void;
}

/** The paint bucket. */
export interface Filling {
  fill(at: Point): void;
}

/** Writing on the map. */
export interface Lettering {
  /** Is something being written? */
  readonly open: boolean;
  start(at: Point): void;
  finish(): void;
}

/** Putting doors and windows into walls. Without a start, a click takes one square around the point. */
export interface Openings {
  /** Show what would change. False if there is no wall here. */
  show(start: Point | null, at: Point, free: boolean): boolean;
  hide(): void;
  put(start: Point | null, at: Point, free: boolean): void;
}

/** Putting the chosen stamp somewhere. */
export interface Stamping {
  /** Show what a click would do. `free` ignores the grid. */
  show(at: Point, angle: number, free: boolean): void;
  hide(): void;
  put(at: Point, angle: number, free: boolean): void;
  /** What a scatter stroke starts with. Null if nothing is chosen. */
  load(): Load | null;
  /** The next one shall be another. */
  shuffle(): void;
}

/** A brush full of stamps. */
export interface Load {
  op: Omit<ScatterOp, "t" | "pts">;
  /** How wide the brush is, and the most room one of them can need. */
  width: number;
  most: number;
  /** The walls that come with them. */
  walls(points: readonly Point[]): Wall[];
}

type Ids = ReadonlySet<string>;

/** A selected part of the picture. */
export interface Area {
  outline: Point[];
  /** How far it was turned since it was selected. */
  angle: number;
  /** The paint in it, once that was taken off the layer. Until then, it is whatever is there. */
  ids: Ids | null;
  /** One of the things in it, as it is while the outline is here. That tells if an undo has moved them. */
  sample?: Op | undefined;
  /** The walls that go with it, and where the first of them is. */
  walls?: Ids;
  wallSample?: string | undefined;
  /** What it was before it was moved. */
  before?: Area | undefined;
}

/** Single things on the selected layer, for tools that rearrange what is already there. */
export interface Items {
  readonly gridSize: number;
  /** How many things the selected layer has. */
  readonly count: number;
  /** Can the selected layer be changed? If not, this tells the GM why. */
  editable(): boolean;
  /** The topmost thing at a point, on any layer that isn't hidden or locked. */
  pick(point: Point, reach: number): { layer: string; id: string } | null;
  /** Switch to a layer. False if it wasn't the selected one yet. */
  show(layer: string): boolean;
  /** Everything inside a box or a loop, or everything there is. */
  enclosed(area: Rect | Point[] | null): string[];
  existing(ids: Ids): Ids;
  /** The box with handles around a selection. */
  frame(ids: Ids): Frame | null;
  /** Is a point in the box of one of these? */
  holds(ids: Ids, point: Point): boolean;
  /** The handle at a point. */
  grip(ids: Ids, point: Point): Grip | null;
  /** Top-left corner of a group, without the thickness of its lines. This is what snaps to the grid. */
  corner(ids: Ids): Point | null;
  outline(ids: Ids, area?: Rect | Point[]): void;
  /** Show what a click here would do. */
  hover(item: { layer: string; id: string } | null, grip?: { grip: Grip; angle: number }, inside?: boolean): void;
  /** Take things off the layer to carry them around. */
  lift(ids: Ids, how?: { copy?: boolean; whole?: boolean }): boolean;
  /** Show them this far from where they were. Returns how far they really went. */
  carry(by: Point): Point;
  turn(pivot: Point, angle: number): void;
  resize(by: Resize, angle: number): void;
  /** Put them down as they are shown now. Returns their ids, which are new for copies. */
  drop(): string[];
  /** Put them back. */
  release(): void;
  /** Returns how far they really went. */
  nudge(ids: Ids, by: Point): Point;
  turnBy(ids: Ids, angle: number): void;
  duplicate(ids: Ids, by: Point): string[];
  /** @param instead  What takes its place, as part of the same undo step. */
  remove(ids: Ids, instead?: DocChange[]): void;
  /** Give things another fill or line, or with null none. */
  recolor(ids: Ids, well: Well, paint: Paint | null): void;
  clip(ids: Ids): Clip | null;

  /* Parts of the picture, which don't care what is a thing and what isn't. */

  /** Show a selected area, or the outline of one that is being drawn. */
  mark(area: Area | null, drawing?: Point[]): void;
  frameOf(area: Area): Frame;
  gripOf(area: Area, point: Point): Grip | null;
  /** If the selected layer has no paint in an area, switch to the topmost one that does. */
  find(outline: Point[]): void;
  /** Can the selected layer be changed? Keeps quiet if not. */
  reachable(): boolean;
  /** Is the paint in an area still where its outline is? */
  holdsStill(area: Area): boolean;
  /** Take the paint in an area off the layer. After this, carry, turn and resize work as with things. */
  liftArea(area: Area, copy: boolean): boolean;
  /** Put it down as it is shown now. */
  dropArea(): Area | null;
  nudgeArea(area: Area, by: Point): Area;
  turnArea(area: Area, angle: number): Area;
  removeArea(area: Area, instead?: DocChange[]): void;
  /** The paint in it on its own, or null if there is none. */
  clipArea(area: Area): Clip | null;
  /** An area around these things, or around everything on the layer. */
  areaAround(ids: Iterable<string> | null): Area | null;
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
  /** Turn what is selected, one step. False if there is nothing to turn. */
  turn?(direction: number): boolean;
  duplicate?(): boolean;
  remove?(instead?: DocChange[]): boolean;
  /** Is this point on what is selected? */
  covers?(point: Point): boolean;
  /** Repaint what is selected. False if nothing is. */
  recolor?(well: Well, paint: Paint | null): boolean;
  /** What is selected, to be copied or made into a stamp. */
  clip?(): Clip | null;
  /** Select these, which are on the selected layer. */
  take?(ids: string[]): void;
  selectAll?(): boolean;
  /** What is selected, to remember it. It is another one whenever the selection changes. */
  readonly selection?: object | null;
  /** Select again what was selected before. */
  reselect?(selection: object): void;
  /** The outline of the selected part of the picture. */
  readonly outline?: Point[] | null;
  /** Select this part of the picture. */
  choose?(outline: Point[]): void;
  /** The pointer left the map. */
  leave?(): void;
  /** What is on the canvas changed. */
  refresh?(): void;
  cancel(): void;
}

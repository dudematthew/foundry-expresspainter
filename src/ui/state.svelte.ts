import type { Look, Well } from "../core/recolor";
import type { StackRow } from "../core/stack";
import { THINGS, type Thing } from "../core/scatter";
import type { BrushKind as AnyBrush, Paint } from "../core/types";
import type { Opening, WallType } from "../foundry/wall-types";

export type ToolName = "move" | "brush" | "eraser" | "line" | "rect" | "ellipse" | "polygon" | "free" | "dungeon" | "fill" | "text" | "door" | "stamp" | "travel";

/** The brushes to choose from. Scattering is a matter of the Stamp tool. */
export type BrushKind = Exclude<AnyBrush, "scatter">;

/** What has a size of its own. */
export type SizeKey = BrushKind | "eraser";

export interface ScatterOptions {
  /** Of the brush, in squares. At zero, things land in single file. */
  width: number;
  /** 0 to 1. */
  density: number;
  /** How much their size varies: 1 is from half to double. */
  vary: number;
  /** How far they are turned, in degrees, and how far at random on top of that, where 1 is any way at all. */
  angle: number;
  turn: number;
  /** Turn them the way the line goes. */
  follow: boolean;
}

/** What the GM has set up. Remembered per browser. */
export interface ToolOptions {
  brush: BrushKind;
  /** Colour or texture of brushes and outlines. */
  paint: Paint;
  /** Colour or texture inside shapes. */
  fill: Paint;
  fillOn: boolean;
  lineOn: boolean;
  lineWidth: number;
  sizes: Record<SizeKey, number>;
  opacity: number;
  soft: number;
  smooth: number;
  /** What the dungeon tool digs, and how wide corridors are, in squares. */
  dungeon: "corridor" | "room";
  corridor: number;
  /** How the Select tool draws a selection. */
  select: "box" | "lasso";
  /** Select whole strokes and shapes instead of the paint in an area. */
  whole: boolean;
  snap: boolean;
  /** See the walls, and work on them along with the paint. */
  walls: boolean;
  /** What kind of walls to build. */
  wallType: WallType;
  /** What to put into a wall. */
  opening: Opening;
  textFont: string;
  textSize: number;
  textPaint: Paint;
  /** An outline that keeps text readable on any map. */
  textOutline: boolean;
  /** Put stamps down one by one, or like a brush. */
  stamping: "place" | "scatter";
  /** The stamps to scatter, and how often each comes up. */
  mix: Record<string, number>;
  scatter: ScatterOptions;
  /** What the built-in stamps are painted with. */
  nature: Record<Thing, Paint>;
  /** The chosen stamp, and how large it is compared with the original. */
  stamp: string | null;
  stampSize: number;
  /** Folders of stamps that are folded up. */
  closedStamps: string[];
  /** Image textures the GM has added to the palette. */
  images: string[];
}

export const DEFAULTS: ToolOptions = {
  brush: "pencil",
  paint: "#1d1b1a",
  fill: "mat:flagstone",
  fillOn: true,
  lineOn: true,
  lineWidth: 10,
  sizes: { pencil: 7, ink: 10, marker: 80, chalk: 16, eraser: 60 },
  opacity: 1,
  soft: 0,
  smooth: 0.5,
  dungeon: "corridor",
  corridor: 1,
  select: "box",
  whole: false,
  snap: true,
  walls: false,
  wallType: "normal",
  opening: "door",
  textFont: "Signika",
  textSize: 48,
  textPaint: "#f5f1e6",
  textOutline: true,
  stamping: "place",
  mix: {},
  scatter: { width: 3, density: 0.6, vary: 0.3, angle: 0, turn: 1, follow: false },
  nature: { tree: "#5f7f3a", pine: "#3d6345", bush: "#6d8c44", grass: "#7d9a4a", rock: "#8d8a84", rubble: "#9a948a" },
  stamp: null,
  stampSize: 1,
  closedStamps: [],
  images: [],
};

/** The widest corridor, in squares. */
export const WIDEST = 4;

export const options: ToolOptions = $state(structuredClone(DEFAULTS));

/** What the canvas is showing. Written by the paint layer, read by the panel. */
export const view = $state({
  tool: "brush" as ToolName,
  stack: [] as StackRow[],
  selected: null as string | null,
  /** Layers with so much on them that flattening would help. */
  heavy: [] as string[],
  /** How much lies completely beyond the edges of the canvas, for each layer where something does. */
  outside: {} as Record<string, number>,
  /** How many things are selected, if it is whole strokes. */
  picked: 0,
  /** Is a part of the picture selected? */
  area: false,
  /** Is painting limited to an area? */
  stencil: false,
  /** What they are painted with, if anything is selected. */
  look: null as Look | null,
  /** Which paint of a shape the palette sets. */
  well: "fill" as Well,
  stamps: [] as Array<{ id: string; name: string; thumb: string; group: string; walls: boolean }>,
  /** Are they in the compendium? Otherwise they are kept in the world. */
  stampLibrary: false,
  /** Walls that stay where they are although their paint moved or went, and what to do about it. */
  offer: null as { kind: "move" | "erase" | "layer"; count: number; accept: () => void } | null,
  /** Is the eyedropper waiting for a click? */
  sampling: false,
  canUndo: false,
  canRedo: false,
});

export const sizeKey = (): SizeKey => (view.tool === "eraser" ? "eraser" : options.brush);
export const scattering = (): boolean => view.tool === "stamp" && options.stamping === "scatter";

/** Built-in stamps are known by the thing they show. */
export const NATURE = "nature:";
/** The built-in stamp that is chosen, whose paint can be changed. */
export const naturalStamp = (): Thing | null =>
  (view.tool === "stamp" && THINGS.find((thing) => options.stamp === NATURE + thing)) || null;

/** The broadest brush for stamps, in squares. */
export const BROADEST = 20;
export const isFreehand = (): boolean => view.tool === "brush" || view.tool === "eraser";

/** Step the brush size, or a shape's outline, by a share of itself, so it feels the same at 4 px and 400 px. */
export function stepSize(direction: number): void {
  const step = (v: number) => {
    const next = v * 1.12 ** direction;
    return Math.min(600, Math.max(1, Math.abs(next - v) < 1 ? v + Math.sign(direction) : Math.round(next)));
  };
  if (scattering()) {
    const { width } = options.scatter;
    const by = width + direction / 2 < 3 ? 0.25 : width < 8 ? 0.5 : 1;
    options.scatter.width = Math.min(BROADEST, Math.max(0, width + direction * by));
    return;
  }
  if (["move", "stamp", "door", "fill", "travel"].includes(view.tool)) return;
  if (view.tool === "dungeon" && options.dungeon === "corridor") options.corridor = Math.min(WIDEST, Math.max(1, options.corridor + Math.sign(direction)));
  else if (view.tool === "text") options.textSize = Math.max(6, step(options.textSize));
  else if (isFreehand()) options.sizes[sizeKey()] = step(options.sizes[sizeKey()]);
  else options.lineWidth = step(options.lineWidth);
}

/** Do something each time what `read` looks at changes. Returns a function that ends it. */
export const watch = (read: () => unknown, run: () => void): (() => void) =>
  $effect.root(() => {
    $effect(() => {
      read();
      run();
    });
  });

/** Call `save` a moment after the options change. */
export function rememberOptions(saved: Partial<ToolOptions>, save: (value: ToolOptions) => void): void {
  Object.assign(options, saved, {
    sizes: { ...options.sizes, ...saved.sizes },
    scatter: { ...options.scatter, ...saved.scatter },
    nature: { ...options.nature, ...saved.nature },
  });
  if (!(options.brush in DEFAULTS.sizes)) options.brush = DEFAULTS.brush;
  let timer = 0;
  $effect.root(() => {
    $effect(() => {
      const value = $state.snapshot(options);
      clearTimeout(timer);
      timer = window.setTimeout(() => save(value), 500);
    });
  });
}

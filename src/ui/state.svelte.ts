import type { Look, Well } from "../core/recolor";
import type { StackRow } from "../core/stack";
import type { Thing } from "../core/scatter";
import type { BrushKind, Paint } from "../core/types";
import type { Opening, WallType } from "../foundry/wall-types";

export type ToolName = "move" | "brush" | "eraser" | "line" | "rect" | "ellipse" | "polygon" | "free" | "dungeon" | "fill" | "text" | "door" | "stamp" | "travel";

/** What has a size of its own. */
export type SizeKey = Exclude<BrushKind, "scatter"> | Thing | "eraser";

export interface ScatterOptions {
  paint: Paint;
  /** How far things land from the pointer, compared with their size. */
  spread: number;
  /** 0 to 1. */
  density: number;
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
  /** What the scatter brush draws. */
  thing: Thing;
  /** Trees stay green when stones are painted gray: each has its own settings. */
  scatter: Record<Thing, ScatterOptions>;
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
  sizes: {
    pencil: 7, ink: 10, marker: 80, chalk: 16, eraser: 60,
    tree: 170, pine: 130, bush: 75, grass: 34, rock: 70, rubble: 20,
  },
  thing: "tree",
  scatter: {
    tree: { paint: "#5f7f3a", spread: 1, density: 0.6 },
    pine: { paint: "#3d6345", spread: 1, density: 0.6 },
    bush: { paint: "#6d8c44", spread: 1.5, density: 0.4 },
    grass: { paint: "#7d9a4a", spread: 3, density: 0.4 },
    rock: { paint: "#8d8a84", spread: 1.5, density: 0.4 },
    rubble: { paint: "#9a948a", spread: 3, density: 0.6 },
  },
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

export const sizeKey = (): SizeKey =>
  view.tool === "eraser" ? "eraser" : options.brush === "scatter" ? options.thing : options.brush;
/** What the scatter brush is set to, if that is the brush in hand. */
export const scattering = (): ScatterOptions | null =>
  view.tool === "brush" && options.brush === "scatter" ? options.scatter[options.thing] : null;
export const isFreehand = (): boolean => view.tool === "brush" || view.tool === "eraser";

/** Step the brush size, or a shape's outline, by a share of itself, so it feels the same at 4 px and 400 px. */
export function stepSize(direction: number): void {
  const step = (v: number) => {
    const next = v * 1.12 ** direction;
    return Math.min(600, Math.max(1, Math.abs(next - v) < 1 ? v + Math.sign(direction) : Math.round(next)));
  };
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
  });
  let timer = 0;
  $effect.root(() => {
    $effect(() => {
      const value = $state.snapshot(options);
      clearTimeout(timer);
      timer = window.setTimeout(() => save(value), 500);
    });
  });
}

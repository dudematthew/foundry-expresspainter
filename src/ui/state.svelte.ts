import type { Look, Well } from "../core/recolor";
import type { StackRow } from "../core/stack";
import type { BrushKind, Paint } from "../core/types";
import type { Opening, WallType } from "../foundry/wall-types";

export type ToolName = "move" | "brush" | "eraser" | "line" | "rect" | "ellipse" | "polygon" | "free" | "fill" | "text" | "door" | "stamp";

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
  sizes: Record<BrushKind | "eraser", number>;
  opacity: number;
  soft: number;
  smooth: number;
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
  /** The folder with stamps that was used last, in whichever world. */
  stampFolder: { source: string; path: string; bucket?: string } | null;
  /** Image textures the GM has added to the palette. */
  images: string[];
}

export const options: ToolOptions = $state({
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
  stampFolder: null,
  images: [],
});

/** What the canvas is showing. Written by the paint layer, read by the panel. */
export const view = $state({
  tool: "brush" as ToolName,
  stack: [] as StackRow[],
  selected: null as string | null,
  /** Layers with so much on them that flattening would help. */
  heavy: [] as string[],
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
  stamps: [] as Array<{ id: string; name: string; thumb: string; walls: boolean }>,
  /** The folder they are in, or null if they are kept in the world. */
  stampFolder: null as string | null,
  /** Walls that stay where they are although their paint moved or went, and what to do about it. */
  offer: null as { kind: "move" | "erase" | "layer"; count: number; accept: () => void } | null,
  /** Is the eyedropper waiting for a click? */
  sampling: false,
  canUndo: false,
  canRedo: false,
});

export const sizeKey = (): BrushKind | "eraser" => (view.tool === "eraser" ? "eraser" : options.brush);
export const isFreehand = (): boolean => view.tool === "brush" || view.tool === "eraser";

/** Step the brush size, or a shape's outline, by a share of itself, so it feels the same at 4 px and 400 px. */
export function stepSize(direction: number): void {
  const step = (v: number) => {
    const next = v * 1.12 ** direction;
    return Math.min(600, Math.max(1, Math.abs(next - v) < 1 ? v + Math.sign(direction) : Math.round(next)));
  };
  if (["move", "stamp", "door", "fill"].includes(view.tool)) return;
  if (view.tool === "text") options.textSize = Math.max(6, step(options.textSize));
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
  Object.assign(options, saved, { sizes: { ...options.sizes, ...saved.sizes } });
  let timer = 0;
  $effect.root(() => {
    $effect(() => {
      const value = $state.snapshot(options);
      clearTimeout(timer);
      timer = window.setTimeout(() => save(value), 500);
    });
  });
}

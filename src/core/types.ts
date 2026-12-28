/** Everything in src/core is plain TypeScript: no Foundry, no PIXI. That keeps it testable and portable. */

import type { Piece } from "./mix";

export interface Point {
  x: number;
  y: number;
  /** Pen pressure 0..1. Missing for mouse input, where pressure is simulated from speed. */
  p?: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * `#rrggbb`, `mat:<material id>`, `img:<path to an image>`, or `pic:<path>` for a picture that fills a rectangle once
 * instead of repeating, which is what a flattened layer is.
 */
export type Paint = string;

export type BrushKind = "pencil" | "ink" | "marker" | "chalk" | "scatter";
/** `rooms` is any number of rectangles that are one floor, see rooms.ts. */
export type ShapeKind = "line" | "rect" | "ellipse" | "polygon" | "free" | "rooms";

interface BaseOp {
  /** Paint order within the layer. */
  t: number;
  /** Opacity 0..1. */
  a: number;
  /** Edge softness 0..1. */
  soft: number;
  /** Points relative to the scene's top-left corner, see codec.ts. */
  pts: string;
  /** How it was moved and turned since it was drawn, see placement.ts. Texture and grain go along with it. */
  dx?: number;
  dy?: number;
  r?: number;
  /** What was cut off it before it was moved, as seen from where it was drawn: eraser marks and selected areas. */
  cuts?: Op[];
  /** Takes paint away instead of adding it. */
  erase?: boolean;
}

export interface StrokeOp extends BaseOp {
  k: "stroke";
  brush: BrushKind;
  paint: Paint;
  size: number;
  /** Hand stabilisation 0..1. */
  smooth: number;
  /**
   * For scattered stamps, see mix.ts. Then `pts` isn't a line but the place of each one, `size` is how far across the
   * largest can be, and `paint` is empty as they have their own.
   */
  mix?: Piece[];
  /** Makes each stroke look different, and the same for everyone. */
  seed?: number;
  /** How much their size varies: 1 is from half to double. */
  vary?: number;
  /** How far they are turned, and how far at random on top of that, where 1 is any way at all. */
  angle?: number;
  turn?: number;
}

export interface ShapeOp extends BaseOp {
  k: "shape";
  shape: ShapeKind;
  /** Missing or empty for none. */
  fill?: Paint;
  line?: Paint;
  width: number;
  /** Written inside a rectangle instead of filling it, stretched to fit. `fill` is for the letters, `line` goes around them. */
  text?: string;
  font?: string;
  /** A door or window that was drawn along with a real one, and goes when that is changed. */
  opening?: boolean;
  /** As a cut: keep what is inside and take away the rest. */
  outside?: boolean;
}

/** One thing the GM did. A layer is an ordered list of these. An op is replaced as a whole, never modified. */
export type Op = StrokeOp | ShapeOp;

/** The fixed Foundry layer that a paint layer sits directly on top of, bottom to top. */
export const SLOTS = ["background", "tiles", "drawings", "tokens", "foreground"] as const;
export type Slot = (typeof SLOTS)[number];

export interface LayerMeta {
  name: string;
  slot: Slot;
  /** Order among the paint layers in the same slot; higher is on top. */
  sort: number;
  opacity: number;
  visible: boolean;
  /** Only GMs see this layer. */
  gm: boolean;
  locked: boolean;
  /** A colour to tell layers apart in the panel. It has nothing to do with the paint. */
  color?: string;
  /** The picture goes on beyond the edges of the map by starting over. The number is how far it was turned as a whole. */
  repeat?: number | null;
}

/** What is stored in the scene's flags. */
export interface PaintDoc {
  layers: Record<string, LayerMeta>;
  ops: Record<string, Record<string, Op>>;
}

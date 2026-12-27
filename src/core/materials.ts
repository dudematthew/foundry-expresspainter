import { fitting } from "./ground";
import { randomFrom } from "./scatter";
import type { BrushKind, Paint, Rect } from "./types";

export interface Material {
  id: string;
  /** How many grid squares one repeat of the texture covers. */
  squares: number;
  /** Its slabs belong on the squares of the grid, so it must not be stretched. */
  onGrid?: boolean;
}

/** Built-in terrain, drawn from public/materials/<id>.webp. Add a file and a line here to add one. */
export const MATERIALS: readonly Material[] = [
  { id: "grass", squares: 5 },
  { id: "dirt", squares: 5 },
  { id: "sand", squares: 5 },
  { id: "flagstone", squares: 4, onGrid: true }, // one slab per square
  { id: "cobblestone", squares: 4 },
  { id: "planks", squares: 4 },
  { id: "water", squares: 5 },
  { id: "lava", squares: 5 },
  { id: "snow", squares: 5 },
];

/** Turns paints into canvas fill styles. */
export interface Palette {
  /** Only plain colors, without anything drawn on top. For looking at a picture instead of showing it. */
  readonly flat?: boolean;
  /** Areas are drawn a hair larger, so that no line shows where one ends and its copy begins. */
  readonly bleed?: boolean;
  /**
   * The fill for a paint, the name of a `font:`, or null while its image is still loading.
   * @param frame  Where a picture goes.
   */
  style(paint: Paint, brush?: BrushKind, frame?: Rect): string | CanvasPattern | null;
}

export const hexOf = (...rgb: number[]): Paint => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** A font for a canvas or a style sheet. */
export const fontOf = (family: string, size: number): string => `${size}px "${family.replace(/["\\]/g, "")}", "Signika", sans-serif`;

export const isPicture = (paint: Paint | undefined): boolean => !!paint?.startsWith("pic:");

/** Loads images and turns paints into canvas fill styles, with caching. */
export class PaintBox implements Palette {
  /** Called when an image finishes loading, so whatever uses it can be redrawn. */
  onLoad: (paint: Paint) => void = () => {};
  #images = new Map<string, HTMLImageElement>();
  #patterns = new Map<string, CanvasPattern>();

  constructor(
    private readonly urlFor: (paint: Paint) => string,
    private readonly gridSize: number,
  ) {}

  style(paint: Paint, brush?: BrushKind, frame?: Rect): string | CanvasPattern | null {
    if (paint.startsWith("#")) {
      return brush === "pencil" || brush === "chalk" ? this.#grain(paint, brush) : paint;
    }
    if (paint.startsWith("font:")) return this.#isFontReady(paint) ? paint.slice(5) : null;
    const cached = this.#patterns.get(paint);
    if (cached && !isPicture(paint)) return cached;
    const image = this.#image(paint);
    if (!image.complete || !image.naturalWidth) return null;
    if (isPicture(paint)) {
      const pattern = cached ?? scratchContext(1, 1).createPattern(image, "no-repeat")!;
      this.#patterns.set(paint, pattern);
      const { x, y, w, h } = frame ?? { x: 0, y: 0, w: image.naturalWidth, h: image.naturalHeight };
      pattern.setTransform(new DOMMatrix([w / image.naturalWidth, 0, 0, h / image.naturalHeight, x, y]));
      return pattern;
    }
    const squares = MATERIALS.find((m) => `mat:${m.id}` === paint)?.squares;
    const world = squares ? squares * this.gridSize : image.naturalWidth;
    return this.#pattern(paint, image, world / image.naturalWidth);
  }

  /** Paints for a picture of this size that repeats: textures are stretched a little, so that they do so without a seam. */
  repeating(width: number, height: number): Palette {
    return {
      bleed: true,
      style: (paint, brush, frame) => {
        const plain = this.style(paint, brush, frame);
        if (!plain || !/^(mat|img):/.test(paint)) return plain;
        const material = MATERIALS.find((m) => `mat:${m.id}` === paint);
        if (material?.onGrid) return plain;
        const key = `${paint} ${width} ${height}`;
        const cached = this.#patterns.get(key);
        if (cached) return cached;
        const { naturalWidth, naturalHeight } = this.#image(paint);
        const scale = material ? (material.squares * this.gridSize) / naturalWidth : 1;
        const pattern = scratchContext(1, 1).createPattern(this.#image(paint), "repeat")!;
        const [x, y] = [fitting(width, naturalWidth * scale), fitting(height, naturalHeight * scale)];
        pattern.setTransform(new DOMMatrix().scale(scale * x, scale * y));
        this.#patterns.set(key, pattern);
        return pattern;
      },
    };
  }

  /** Resolves when every image is loaded or has failed. */
  async load(paints: Iterable<Paint>): Promise<void> {
    const all = [...new Set(paints)].filter((p) => !p.startsWith("#"));
    await Promise.allSettled(all.map((p) => (p.startsWith("font:") ? this.#font(p) : this.#image(p).decode())));
  }

  /** Is an image here, or never going to be? Starts loading it if nobody has yet. */
  isSettled(paint: Paint): boolean {
    return paint.startsWith("#") || (paint.startsWith("font:") ? this.#isFontReady(paint) : this.#image(paint).complete);
  }

  #fonts = new Map<string, Promise<void>>();
  readonly #ready = new Set<string>();

  #isFontReady(paint: Paint): boolean {
    if (!this.#ready.has(paint)) void this.#font(paint).then(() => this.onLoad(paint));
    return this.#ready.has(paint);
  }

  /** Browsers load a font when it is first used, and until then draw with another one. */
  #font(paint: Paint): Promise<void> {
    let loading = this.#fonts.get(paint);
    if (!loading) {
      // A font that isn't here is replaced by a similar one, which is better than no text at all.
      loading = document.fonts.load(fontOf(paint.slice(5), 20)).then(() => {}, () => {}).then(() => void this.#ready.add(paint));
      this.#fonts.set(paint, loading);
    }
    return loading;
  }

  #image(paint: Paint): HTMLImageElement {
    let image = this.#images.get(paint);
    if (!image) {
      image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = image.onerror = () => this.onLoad(paint);
      image.src = this.urlFor(paint);
      this.#images.set(paint, image);
    }
    return image;
  }

  #pattern(key: string, source: CanvasImageSource, scale: number): CanvasPattern {
    const pattern = scratchContext(1, 1).createPattern(source, "repeat")!;
    pattern.setTransform(new DOMMatrix().scale(scale));
    this.#patterns.set(key, pattern);
    return pattern;
  }

  /** Paper grain: the colour, with an alpha that varies like graphite or chalk on a rough surface. */
  #grain(color: string, brush: "pencil" | "chalk"): CanvasPattern {
    const key = `${brush}${color}`;
    const cached = this.#patterns.get(key);
    if (cached) return cached;
    const size = 256;
    const ctx = scratchContext(size, size);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, size, size);
    const image = ctx.getImageData(0, 0, size, size);
    const grain = paperGrain(size, 128);
    const [floor, contrast] = brush === "chalk" ? [0.35, 1.7] : [0.62, 1.4];
    for (let i = 0; i < grain.length; i++) {
      const v = Math.min(Math.max((grain[i]! - 0.5) * contrast + 0.62, 0), 1);
      image.data[i * 4 + 3] = 255 * (floor + (1 - floor) * v);
    }
    ctx.putImageData(image, 0, 0);
    return this.#pattern(key, ctx.canvas, this.gridSize / 220);
  }
}

/** Seamless value noise in 0..1. Seeded, so every client draws the same grain. */
function paperGrain(size: number, cells: number): Float32Array {
  const random = randomFrom(1337);
  const lattice = Float32Array.from({ length: cells * cells }, random);
  const at = (x: number, y: number) => lattice[(y % cells) * cells + (x % cells)]!;
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * cells;
      const v = (y / size) * cells;
      const [i, j] = [Math.floor(u), Math.floor(v)];
      const [fx, fy] = [u - i, v - j];
      const top = at(i, j) * (1 - fx) + at(i + 1, j) * fx;
      const bottom = at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx;
      out[y * size + x] = (top * (1 - fy) + bottom * fy) * 0.75 + random() * 0.25;
    }
  }
  return out;
}

export function scratchContext(
  width: number,
  height: number,
  settings?: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d", settings)!;
}

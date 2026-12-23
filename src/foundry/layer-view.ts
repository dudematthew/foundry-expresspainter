import type { PaintBox } from "../core/materials";
import { type Matrix } from "../core/placement";
import { prepareOp, sameOp } from "../core/prepare";
import { GUTTER, Surface, TEXELS, type Chunk } from "../core/surface";
import type { LayerMeta, Op, Rect, Slot } from "../core/types";

/** What PrimaryCanvasGroup sorts its children by, besides zIndex. */
type Sortable = PIXI.Container & { elevation: number; sortLayer: number; sort: number };

/** One paint layer on the Foundry canvas: a container of sprites, sorted among the tiles and tokens. */
export class LayerView {
  readonly surface: Surface;
  readonly #container = new PIXI.Container() as Sortable;
  readonly #sprites = new Map<Chunk, { sprite: PIXI.Sprite; texture: PIXI.Texture }>();
  readonly #ops = new Map<string, Op>();

  constructor(resolution: number, limits: Rect, box: PaintBox, private readonly origin: PIXI.IPointData) {
    this.#container.eventMode = "none";
    this.#container.position.set(origin.x, origin.y);
    this.surface = new Surface(resolution, limits, box, {
      added: (chunk) => this.#add(chunk, resolution),
      changed: (chunk) => this.#sprites.get(chunk)?.texture.baseTexture.update(),
      removed: (chunk) => this.#remove(chunk),
    });
    canvas.primary!.addChild(this.#container);
  }

  /** Bring the picture in line with what is saved. */
  sync(
    meta: LayerMeta,
    ops: Record<string, Op>,
    foregroundElevation: number,
    /** Leave these out: they are being carried around. */
    absent?: ReadonlySet<string>,
  ): void {
    Object.assign(this.#container, placeInScene(meta.slot, foregroundElevation), { sort: meta.sort });
    this.#container.alpha = meta.opacity;
    this.#container.visible = meta.visible;
    canvas.primary!.sortDirty = true;

    const removed = new Set<string>();
    for (const [id, op] of this.#ops) {
      if (id in ops && !absent?.has(id) && sameOp(op, ops[id]!)) continue;
      removed.add(id);
      this.#ops.delete(id);
    }
    const added = Object.entries(ops).filter(([id]) => !this.#ops.has(id) && !absent?.has(id));
    for (const [id, op] of added) this.#ops.set(id, op);
    this.surface.update(added.map(([id, op]) => prepareOp(id, op)), removed);
  }

  /** Show the whole picture moved, turned or stretched, without redrawing it. */
  transform([a, b, c, d, e, f]: Matrix): void {
    if (this.#container.destroyed) return;
    this.#container.transform.setFromMatrix(new PIXI.Matrix(a, b, c, d, this.origin.x + e, this.origin.y + f));
  }

  destroy(): void {
    this.surface.destroy();
    // When the canvas is torn down, the primary group has already destroyed its children.
    if (!this.#container.destroyed) this.#container.destroy({ children: true });
  }

  #add(chunk: Chunk, resolution: number): void {
    const { ON, OFF } = PIXI.MIPMAP_MODES;
    const base = new PIXI.BaseTexture(chunk.ctx.canvas, {
      scaleMode: PIXI.SCALE_MODES.LINEAR,
      mipmap: canvas.performance?.mipmap === "OFF" ? OFF : ON,
    });
    const inner = TEXELS - 2 * GUTTER;
    const texture = new PIXI.Texture(base, new PIXI.Rectangle(GUTTER, GUTTER, inner, inner));
    const sprite = new PIXI.Sprite(texture);
    sprite.position.set(chunk.rect.x, chunk.rect.y);
    sprite.scale.set(1 / resolution);
    sprite.cullable = true;
    this.#sprites.set(chunk, { sprite, texture });
    if (!this.#container.destroyed) this.#container.addChild(sprite);
  }

  #remove(chunk: Chunk): void {
    const entry = this.#sprites.get(chunk);
    this.#sprites.delete(chunk);
    // Foundry may have destroyed the sprite already, but never its texture.
    if (!entry?.sprite.destroyed) entry?.sprite.destroy();
    entry?.texture.destroy(true);
  }
}

/**
 * Foundry draws by elevation, then by kind (scene image 0, tiles 500, drawings 600, tokens 700, weather 1000).
 * Each slot is a gap between two of those.
 */
export function placeInScene(slot: Slot, foregroundElevation: number): { elevation: number; sortLayer: number } {
  switch (slot) {
    case "background":
      return { elevation: 0, sortLayer: 250 };
    case "tiles":
      return { elevation: 0, sortLayer: 550 };
    case "drawings":
      return { elevation: 0, sortLayer: 650 };
    // Above every token on foot or in low flight, and still under roofs and the foreground image.
    case "tokens":
      return { elevation: foregroundElevation, sortLayer: -1 };
    case "foreground":
      return { elevation: foregroundElevation, sortLayer: 900 };
  }
}

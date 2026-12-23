import type { PaintBox } from "../core/materials";
import { prepareOp } from "../core/prepare";
import { GUTTER, Surface, TEXELS, type Chunk } from "../core/surface";
import type { LayerMeta, Op, Rect, Slot } from "../core/types";

/** What PrimaryCanvasGroup sorts its children by, besides zIndex. */
type Sortable = PIXI.Container & { elevation: number; sortLayer: number; sort: number };

/** One paint layer on the Foundry canvas: a container of sprites, sorted among the tiles and tokens. */
export class LayerView {
  readonly surface: Surface;
  readonly #container = new PIXI.Container() as Sortable;
  readonly #sprites = new Map<Chunk, PIXI.Sprite>();
  readonly #ops = new Set<string>();

  constructor(resolution: number, limits: Rect, box: PaintBox, origin: PIXI.IPointData) {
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
  sync(meta: LayerMeta, ops: Record<string, Op>, foregroundElevation: number): void {
    Object.assign(this.#container, placeInScene(meta.slot, foregroundElevation), { sort: meta.sort });
    this.#container.alpha = meta.opacity;
    this.#container.visible = meta.visible;
    canvas.primary!.sortDirty = true;

    const added = Object.keys(ops).filter((id) => !this.#ops.has(id));
    const removed = new Set([...this.#ops].filter((id) => !(id in ops)));
    for (const id of added) this.#ops.add(id);
    for (const id of removed) this.#ops.delete(id);
    this.surface.update(added.map((id) => prepareOp(id, ops[id]!)), removed);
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
    const sprite = new PIXI.Sprite(new PIXI.Texture(base, new PIXI.Rectangle(GUTTER, GUTTER, inner, inner)));
    sprite.position.set(chunk.rect.x, chunk.rect.y);
    sprite.scale.set(1 / resolution);
    sprite.cullable = true;
    this.#sprites.set(chunk, sprite);
    this.#container.addChild(sprite);
  }

  #remove(chunk: Chunk): void {
    const sprite = this.#sprites.get(chunk);
    this.#sprites.delete(chunk);
    if (!sprite) return;
    const { texture } = sprite;
    if (!sprite.destroyed) sprite.destroy();
    texture?.destroy(true);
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

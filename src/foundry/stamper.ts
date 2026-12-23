import { moving, turning } from "../core/arrange";
import { clipBox, fitClip, type Clip } from "../core/clip";
import type { Palette } from "../core/materials";
import { setOp } from "../core/patch";
import { rotation } from "../core/placement";
import { prepareOp } from "../core/prepare";
import { drawOp } from "../core/rasterize";
import type { Op, Point } from "../core/types";
import { scratchContext } from "../core/materials";
import { options, view } from "../ui/state.svelte";
import type { Stamping } from "../tools/tool";
import type { ArrangerHost } from "./arranger";
import type { LayerView } from "./layer-view";
import { stamps } from "./stamps";

const ORIGIN = { x: 0, y: 0 };
const THUMB = 96;

/** Shows a stamp under the pointer and puts it on the selected layer. */
export class Stamper implements Stamping {
  #ghost: { key: string; view: LayerView; ops: Op[]; box: { w: number; h: number } } | null = null;

  constructor(private readonly host: ArrangerHost) {}

  show(at: Point, angle: number, free: boolean): void {
    const ghost = this.#prepare();
    if (!ghost) return;
    const { x, y } = this.#place(at, angle, free, ghost.box);
    const [a, b, c, d] = rotation(ORIGIN, angle);
    ghost.view.transform([a, b, c, d, x, y]);
  }

  hide(): void {
    this.#ghost?.view.destroy();
    this.#ghost = null;
  }

  put(at: Point, angle: number, free: boolean): void {
    // The first stamp on a fresh scene shouldn't need any setting up either.
    const meta = this.host.target();
    const ghost = this.#prepare();
    const { store } = this.host;
    const layer = view.selected;
    if (!meta || !ghost || !store || !layer) return;
    const to = this.#place(at, angle, free, ghost.box);
    const time = store.clock(layer);
    const [turn, move] = [turning(ORIGIN, angle), moving(to.x, to.y)];
    store.commit(ghost.ops.map((op) => setOp(layer, foundry.utils.randomID(), { ...move(turn(op)), t: time() })));
  }

  /** The chosen stamp, drawn around the origin so that it only has to be moved and turned. */
  #prepare() {
    const id = options.stamp;
    const clip = id ? stamps.all()[id]?.clip : undefined;
    const meta = view.selected ? this.host.store?.doc.layers[view.selected] : undefined;
    if (!clip) {
      this.hide();
      return null;
    }
    const grid = canvas.dimensions!.size * options.stampSize;
    const key = [id, grid, meta?.slot, meta?.sort].join();
    if (this.#ghost?.key === key) return this.#ghost;
    this.hide();
    const fitted = fitClip(clip, grid);
    const { x, y, w, h } = clipBox(fitted);
    const ops = fitted.ops.map((op) => moving(-x - w / 2, -y - h / 2)(op));
    const floating = this.host.createFloat();
    const look = { name: "", slot: meta?.slot ?? "tiles", sort: (meta?.sort ?? 1e6) + 0.5, opacity: (meta?.opacity ?? 1) * 0.8, visible: true, gm: true, locked: false } as const;
    floating.sync(look, Object.fromEntries(ops.map((op, i) => [String(i), op])), canvas.scene!.foregroundElevation as number);
    return (this.#ghost = { key, view: floating, ops, box: { w, h } });
  }

  /** Where the middle goes. Something upright clicks into place with its corner near a corner of the grid. */
  #place(at: Point, angle: number, free: boolean, { w, h }: { w: number; h: number }): Point {
    const { limits } = this.host;
    const x = Math.min(Math.max(at.x, limits.x), limits.x + limits.w);
    const y = Math.min(Math.max(at.y, limits.y), limits.y + limits.h);
    if (free || Math.abs(Math.sin(2 * angle)) > 1e-4) return { x, y };
    const [wide, high] = Math.abs(Math.sin(angle)) > 0.5 ? [h, w] : [w, h];
    const corner = this.host.magnet({ x: x - wide / 2, y: y - high / 2 });
    return { x: corner.x + wide / 2, y: corner.y + high / 2 };
  }
}

/** A small picture of a clip. */
export function thumbnail(clip: Clip, box: Palette): string {
  const { x, y, w, h } = clipBox(clip);
  const scale = Math.min(THUMB / w, THUMB / h);
  const ctx = scratchContext(THUMB, THUMB);
  ctx.setTransform(scale, 0, 0, scale, THUMB / 2 - (x + w / 2) * scale, THUMB / 2 - (y + h / 2) * scale);
  clip.ops.forEach((op, i) => drawOp(ctx, prepareOp(String(i), op), box));
  try {
    return ctx.canvas.toDataURL("image/webp", 0.8);
  } catch {
    // Pictures from other websites can't be copied.
    return "";
  }
}

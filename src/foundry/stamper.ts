import { moving, turning } from "../core/arrange";
import { clipBox, fitClip, type Clip } from "../core/clip";
import type { Palette } from "../core/materials";
import { setOp } from "../core/patch";
import { chained, rotation, translation } from "../core/placement";
import { moveWall, type Wall } from "../core/wallcut";
import { prepareOp } from "../core/prepare";
import { drawOp } from "../core/rasterize";
import { encodePoints, decodePoints } from "../core/codec";
import { acrossOf, isScatter, isThing, itemAt, matrixOf, type Piece } from "../core/mix";
import { naturalClip, THINGS } from "../core/scatter";
import type { LayerMeta, Op, Paint, Point, Slot } from "../core/types";
import { scratchContext } from "../core/materials";
import { NATURE, naturalStamp, options, scattering, view } from "../ui/state.svelte";
import type { Load, Stamping } from "../tools/tool";
import type { ArrangerHost } from "./arranger";
import type { LayerView } from "./layer-view";
import { stamps } from "./stamps";

const ORIGIN = { x: 0, y: 0 };
const THUMB = 96;

/** A stamp around the origin, as large as it is going to be. */
interface Stamp {
  key: string;
  clips: object;
  ops: Op[];
  walls: Wall[];
  /** What clicks into place on the grid, if anything should. */
  box: { w: number; h: number } | null;
}

/** How something looks that isn't on a layer yet: like the layer it will be on, just above it. */
export const floatingLook = (meta: LayerMeta | undefined): LayerMeta =>
  ({ name: "", slot: meta?.slot ?? "tiles", sort: (meta?.sort ?? 1e6) + 0.5, opacity: (meta?.opacity ?? 1) * 0.8, visible: true, gm: true, locked: false });

function centered(clip: Clip): { ops: Op[]; walls: Wall[]; w: number; h: number } {
  const { x, y, w, h } = clipBox(clip);
  const [dx, dy] = [-x - w / 2, -y - h / 2];
  return { ops: clip.ops.map(moving(dx, dy)), walls: (clip.walls ?? []).map((wall) => moveWall(wall, translation(dx, dy))), w, h };
}

/** A stamp among others. A single tree or stone is there to be drawn anew each time. */
function pieceOf({ ops, walls, w, h }: ReturnType<typeof centered>, share: number): Piece {
  const [only] = ops;
  if (ops.length === 1 && only && isScatter(only) && !only.cuts && only.mix.length === 1 && decodePoints(only.pts).length === 1) {
    const [piece] = only.mix;
    const scale = only.size / acrossOf(only);
    if (isThing(piece!)) return { ...piece, w: piece.w * scale, h: piece.h * scale, share };
  }
  return { ops, w: Math.max(w, 1), h: Math.max(h, 1), share, ...(walls.length && { walled: true }) };
}

/** Shows a stamp under the pointer and puts it on the selected layer. */
export class Stamper implements Stamping {
  #ghost: (Omit<Stamp, "key" | "clips"> & { from: object; slot?: Slot; sort?: number; view: LayerView }) | null = null;
  #chosen: Stamp | null = null;
  #load: (Load & { key: string; from: object }) | null = null;
  /** Makes no two trees look the same. */
  #seed = Math.floor(Math.random() * 1e6);

  constructor(private readonly host: ArrangerHost) {}

  show(at: Point, angle: number, free: boolean): void {
    const ghost = this.#prepare();
    if (!ghost) return;
    const { x, y } = this.#place(at, angle, free, ghost.box);
    const [a, b, c, d] = rotation(ORIGIN, angle);
    ghost.view.transform([a, b, c, d, x, y]);
    if (options.walls && ghost.walls.length) this.host.walls.carry({ before: [], after: [] }, ghost.walls, [a, b, c, d, x, y]);
  }

  /** A texture has arrived. */
  refreshPaint(paint: Paint): void {
    this.#ghost?.view.surface.refreshPaint(paint);
  }

  hide(): void {
    if (this.#ghost?.walls.length) this.host.walls.preview(null);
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
    const patches = ghost.ops.map((op) => setOp(layer, foundry.utils.randomID(), { ...move(turn(op)), t: time() }));
    const matrix = chained(rotation(ORIGIN, angle), translation(to.x, to.y));
    const after = options.walls ? ghost.walls.map((wall) => ({ ...moveWall(wall, matrix), _id: foundry.utils.randomID() })) : [];
    if (patches.length || after.length) store.commit(patches, after.length ? [{ type: "Wall", before: [], after }] : []);
    this.shuffle();
  }

  shuffle(): void {
    this.#seed = Math.floor(Math.random() * 1e6);
  }

  /** How wide the brush is that scatters stamps. A narrow one still leaves whole stamps. */
  get across(): number {
    const load = this.load();
    return load ? Math.max(load.width, load.most) : 0;
  }

  /** The chosen stamp, put down there. */
  sample(at: Point): Op[] {
    return this.#stamp()?.ops.map(moving(at.x, at.y)) ?? [];
  }

  load(): Load | null {
    const { scatter, mix, nature, stampSize } = options;
    const grid = canvas.dimensions!.size;
    const { width, vary, turn } = scatter;
    const key = JSON.stringify([mix, nature, stampSize, scatter, grid, this.#seed]);
    if (this.#load?.key === key && this.#load.from === stamps.all()) return this.#load;
    const walls = new Map<Piece, Wall[]>();
    for (const [id, share] of Object.entries(mix)) {
      const clip = this.#clipOf(id);
      if (!clip) continue;
      // What was selected along with it is only empty space, which would keep them apart.
      const { outline: _, ...drawn } = fitClip(clip, grid * stampSize);
      const stamp = centered(drawn);
      walls.set(pieceOf(stamp, share), stamp.walls);
    }
    if (!walls.size) return (this.#load = null);
    const pieces = [...walls.keys()];
    const op = {
      k: "stroke", brush: "scatter", paint: "", soft: 0, smooth: 0, a: 1, seed: this.#seed, mix: pieces,
      size: acrossOf({ mix: pieces, vary }), vary, turn, angle: (scatter.angle * Math.PI) / 180,
    } as const;
    const most = Math.max(...pieces.map(({ w, h }) => Math.max(w, h))) * (1 + vary);
    this.#load = {
      key, from: stamps.all(), most,
      op: { ...op, mix: pieces },
      width: width * grid,
      walls: (points) =>
        !options.walls ? [] : points.flatMap((at, i) => {
          const item = itemAt({ ...op, mix: pieces }, i, at.p);
          return item ? walls.get(item.piece)!.map((wall) => ({ ...moveWall(wall, matrixOf(item, at)), _id: foundry.utils.randomID() })) : [];
        }),
    };
    return this.#load;
  }

  #clipOf(id: string): Clip | undefined {
    const thing = THINGS.find((thing) => id === NATURE + thing);
    return thing ? naturalClip(thing, options.nature[thing], this.#seed) : stamps.all()[id]?.clip;
  }

  /** What is in hand, drawn around the origin so that it only has to be moved and turned. */
  #prepare() {
    const meta = view.selected ? this.host.store?.doc.layers[view.selected] : undefined;
    const from = scattering() ? this.load() : this.#stamp();
    if (!from) {
      this.hide();
      return null;
    }
    if (this.#ghost?.from === from && this.#ghost.slot === meta?.slot && this.#ghost.sort === meta?.sort) return this.#ghost;
    this.hide();
    // Of a brush full of stamps, this is the one that a click puts down.
    const first = { x: 0, y: 0, ...("op" in from && options.scatter.follow && { p: 0 }) };
    const { ops, walls, box } = "op" in from ? { ops: [{ ...from.op, t: 0, pts: encodePoints([first]) }], walls: from.walls([first]), box: null } : from;
    const floating = this.host.createFloat();
    floating.sync(floatingLook(meta), Object.fromEntries(ops.map((op, i) => [String(i), op])), canvas.scene!.foregroundElevation as number);
    return (this.#ghost = { from, slot: meta?.slot, sort: meta?.sort, view: floating, ops, walls, box });
  }

  /** The chosen stamp. */
  #stamp(): Stamp | null {
    const id = options.stamp;
    const thing = naturalStamp();
    const grid = canvas.dimensions!.size * options.stampSize;
    const key = JSON.stringify([id, grid, ...(thing ? [options.nature[thing], this.#seed] : [])]);
    if (this.#chosen?.key === key && (thing || this.#chosen.clips === stamps.all())) return this.#chosen;
    const clip = id ? this.#clipOf(id) : undefined;
    if (!clip) return (this.#chosen = null);
    const { ops, walls, w, h } = centered(fitClip(clip, grid));
    // Trees and stones don't stand in line.
    return (this.#chosen = { key, clips: stamps.all(), ops, walls, box: thing ? null : { w, h } });
  }

  /** Where the middle goes. Something upright clicks into place with its corner near a corner of the grid. */
  #place(at: Point, angle: number, free: boolean, box: Stamp["box"]): Point {
    const { limits } = this.host;
    const x = Math.min(Math.max(at.x, limits.x), limits.x + limits.w);
    const y = Math.min(Math.max(at.y, limits.y), limits.y + limits.h);
    if (free || !box || Math.abs(Math.sin(2 * angle)) > 1e-4) return { x, y };
    const { w, h } = box;
    const [wide, high] = Math.abs(Math.sin(angle)) > 0.5 ? [h, w] : [w, h];
    const corner = this.host.magnet({ x: x - wide / 2, y: y - high / 2 });
    return { x: corner.x + wide / 2, y: corner.y + high / 2 };
  }
}

/** A small picture of a clip. */
export function thumbnail({ outline: _, ...clip }: Clip, box: Palette): string {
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

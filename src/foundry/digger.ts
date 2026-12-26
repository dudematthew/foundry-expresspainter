import { setOp, DELETE, type Patch } from "../core/patch";
import { Lattice, outlinesOf, ringThrough } from "../core/lattice";
import { dig, encodeRects, fillIn, type Dug, type RoomLook } from "../core/rooms";
import type { Op, Rect, ShapeOp } from "../core/types";
import { clearFloor, edgesWithout, type CutWalls } from "../core/wallcut";
import type { Digging } from "../tools/tool";
import { options, view } from "../ui/state.svelte";
import type { ArrangerHost } from "./arranger";
import { newWalls } from "./convert";
import { sendLive } from "./live";
import { isOpening } from "./wall-types";

/** What is being dug right now. */
interface Site {
  layer: string;
  id: string;
  t: number;
  look: RoomLook;
  /** Only the GM sees this layer. */
  secret: boolean;
  /** Squares, as rectangles, and whether they are to be filled in instead. */
  area: Rect[];
  filled: boolean;
  dug: Dug | null;
}

/** Digs rooms and corridors, and shows them joined to what is there while they are still being drawn. */
export class Digger implements Digging {
  #site: Site | null = null;

  constructor(private readonly host: ArrangerHost) {}

  /** The grid that rooms are on. Where there are no squares, they start at the corner of the scene. */
  get grid(): { x: number; y: number; size: number } {
    const { size } = canvas.dimensions!;
    const { x, y } = canvas.grid!.isSquare ? this.host.snap({ x: 0, y: 0 }) : { x: 0, y: 0 };
    return { x, y, size };
  }

  /** The layer something is being dug on. */
  get layer(): string | null {
    return this.#site?.layer ?? null;
  }

  begin(filled: boolean): boolean {
    const look = lookOfOptions();
    if (!filled && !look.fill && !look.line) return false;
    const meta = this.host.target();
    const { store } = this.host;
    const layer = view.selected;
    if (!meta || !store || !layer) return false;
    this.#site = { layer, id: foundry.utils.randomID(), t: store.clock(layer)(), look, secret: meta.gm, area: [], filled, dug: null };
    return true;
  }

  show(area: readonly Rect[]): void {
    const site = this.#site;
    const { store } = this.host;
    if (!site || !store) return;
    site.area = Lattice.around(area).rects;
    this.#plan(site);
    this.host.redraw();
    this.#showWalls(site);
    // Players see the new part by itself until it is saved.
    if (!site.secret && !site.filled) this.#send(site, { k: "shape", shape: "rooms", ...site.look, t: Number.MAX_SAFE_INTEGER, pts: encodeRects(site.area) });
  }

  mark(area: readonly Rect[] | null): void {
    this.host.markOut(area?.length ? ringThrough(outlinesOf(area)) : null);
  }

  commit(): void {
    const site = this.#site;
    const { store } = this.host;
    if (!site || !store) return;
    // Someone else may have changed the layer in the meantime.
    this.#plan(site);
    const cut = this.#cut(site);
    const after = this.#built(site, cut);
    const { ops } = store.doc;
    const patches = [...site.dug!.changes].flatMap(([id, op]): Patch[] =>
      op ? [setOp(site.layer, id, op)] : ops[site.layer]?.[id] ? [{ path: ["ops", site.layer, id], value: DELETE }] : [],
    );
    this.#site = null;
    this.host.walls.preview(null);
    this.mark(null);
    if (patches.length || cut.before.length || after.length) {
      store.commit(patches, cut.before.length || after.length ? [{ type: "Wall", before: cut.before, after: [...cut.left, ...after] }] : []);
    } else this.host.redraw();
    if (!site.secret && !site.filled) window.setTimeout(() => this.#send(site, null), 500);
  }

  discard(): void {
    const site = this.#site;
    if (!site) return;
    this.#site = null;
    this.host.walls.preview(null);
    this.mark(null);
    this.host.redraw();
    if (!site.secret && !site.filled) this.#send(site, null);
  }

  /** What a layer should show meanwhile. */
  shown(layer: string, ops: Record<string, Op>): Record<string, Op> {
    const site = this.#site;
    if (site?.layer !== layer || !site.dug?.changes.size) return ops;
    const shown = { ...ops };
    for (const [id, op] of site.dug.changes) {
      if (op) shown[id] = op;
      else delete shown[id];
    }
    return shown;
  }

  /** Always from what is saved, and not from what is shown. */
  #plan(site: Site): void {
    const ops = this.host.prepared(site.layer);
    site.dug = !site.area.length
      ? null
      : site.filled
        ? fillIn(ops, site.area, stableIds(site.id))
        : dig(ops, site.area, site.look, site.id, site.t);
  }

  #cut({ area, filled, dug }: Site): CutWalls {
    const walls = options.walls && dug ? this.host.store!.docs.walls.values() : [];
    return clearFloor(walls, area, dug ?? { after: [], others: [] }, filled, isOpening, () => foundry.utils.randomID());
  }

  /** Walls along the new edges only. If the rest has none, the GM wanted it like that. */
  #built({ dug }: Site, cut: CutWalls) {
    if (!options.walls || !dug) return [];
    const going = new Set(cut.before.map(({ _id }) => _id));
    const standing = [...[...this.host.store!.docs.walls.values()].filter(({ _id }) => !going.has(_id)), ...cut.left];
    return newWalls(edgesWithout(dug.after, dug.before), standing);
  }

  #frame = 0;

  #showWalls(site: Site): void {
    if (!options.walls) return;
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      if (this.#site !== site) return;
      const cut = this.#cut(site);
      this.host.walls.preview({ before: cut.before, after: [...cut.left, ...this.#built(site, cut)] });
    });
  }

  #send({ layer, id }: Site, op: Op | null): void {
    sendLive({ scene: this.host.store?.scene.id ?? "", layer, id, op });
  }
}

/** Shapes without a soft edge, since two of those would never join. */
const lookOfOptions = (): RoomLook => ({
  a: options.opacity, soft: 0, width: options.lineWidth,
  ...(options.fillOn && { fill: options.fill }), ...(options.lineOn && { line: options.paint }),
}) as Pick<ShapeOp, "fill" | "line" | "width" | "a" | "soft">;

/** The same ids each time, or everything would be drawn again whenever the pointer moves. */
const stableIds = (id: string): (() => string) => {
  let n = 0;
  return () => id.slice(0, 13) + String(n++).padStart(3, "0");
};


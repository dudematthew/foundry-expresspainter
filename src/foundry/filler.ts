import { confine } from "../core/area";
import { planFill, painted } from "../core/fill";
import type { PaintBox } from "../core/materials";
import { setOp } from "../core/patch";
import { buildStack } from "../core/stack";
import type { Point } from "../core/types";
import type { Filling } from "../tools/tool";
import { options, view } from "../ui/state.svelte";
import type { ArrangerHost } from "./arranger";

/** The paint bucket: looks at everything you can see, and paints on the selected layer. */
export class Filler implements Filling {
  constructor(
    private readonly host: ArrangerHost,
    private readonly box: () => PaintBox | null,
    private readonly inside: () => Point[] | null,
  ) {}

  fill(at: Point): void {
    // The first fill on a fresh scene shouldn't need any setting up.
    const meta = this.host.target();
    const { store, limits } = this.host;
    const layer = view.selected;
    const box = this.box();
    if (!meta || !store || !layer || !box) return;
    const ids = buildStack(store.doc.layers)
      .filter((row) => row.kind === "paint" && row.meta.visible && row.meta.opacity >= 0.05)
      .map((row) => row.id)
      .reverse();
    const { width, height } = canvas.dimensions!.sceneRect;
    // Someone who fills the whole map doesn't mean the empty space around it.
    const onMap = at.x >= 0 && at.y >= 0 && at.x < width && at.y < height;
    const inside = this.inside();
    const filled = planFill(
      {
        layers: ids.map((id) => this.host.viewOf(id)?.surface.ops ?? []), own: ids.indexOf(layer), at, inside,
        area: onMap ? { x: 0, y: 0, w: width, h: height } : limits,
        walls: options.walls ? [...store.docs.walls.values()].map(({ c }) => c) : [], square: canvas.dimensions!.size,
      },
      options.fill, options.opacity, box,
    );
    if (!filled) return;
    if (!filled.op) {
      const ops = store.doc.ops[layer]!;
      return store.commit(filled.ids.map((id) => setOp(layer, id, painted(ops[id]!, filled.old, options.fill))));
    }
    const op = inside ? confine(filled.op, inside) : filled.op;
    if (op) store.commit([setOp(layer, foundry.utils.randomID(), Number.isFinite(op.t) ? op : { ...op, t: store.clock(layer)() })]);
  }
}

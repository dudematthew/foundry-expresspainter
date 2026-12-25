import { chainOf, distanceOn, openWall, pointOn, wallAt, type Chain, type Wall } from "../core/wallcut";
import { encodePoints } from "../core/codec";
import { DELETE, setOp, type Patch } from "../core/patch";
import { inPolygon } from "../core/rect";
import type { Op, Point } from "../core/types";
import type { Openings } from "../tools/tool";
import { options } from "../ui/state.svelte";
import type { ArrangerHost } from "./arranger";
import { isOpening, lookOfType } from "./wall-types";

/** How close to a wall you have to point, in screen pixels. */
const REACH = 14;
/** How thick doors and windows are drawn, in grid squares. */
const DOOR = 0.2;
const WINDOW = 0.14;

interface Spot {
  chain: Chain;
  from: number;
  to: number;
}

/** Puts doors and windows into walls, and draws them where the wall runs over paint. */
export class Opener implements Openings {
  constructor(
    private readonly host: ArrangerHost,
    /** The layer with paint at a point, if it can be changed. */
    private readonly layerAt: (point: Point, reach: number) => string | null,
  ) {}

  show(start: Point | null, at: Point, free: boolean): boolean {
    const spot = this.#find(start, at, free);
    if (spot) {
      const [a, b] = [pointOn(spot.chain, spot.from), pointOn(spot.chain, spot.to)];
      this.host.walls.mark([a.x, a.y, b.x, b.y]);
    } else this.hide();
    this.host.setCursor(spot ? "pointer" : "crosshair");
    return !!spot;
  }

  hide(): void {
    this.host.walls.mark(null);
  }

  put(start: Point | null, at: Point, free: boolean): void {
    const spot = this.#find(start, at, free);
    const { store } = this.host;
    const kind = options.opening;
    const done = spot && openWall(spot.chain, spot.from, spot.to, lookOfType(kind), () => foundry.utils.randomID());
    if (!store || !done) return;
    const [x1, y1, x2, y2] = done.opening.c;
    const [a, b] = [{ x: x1, y: y1 }, { x: x2, y: y2 }];
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const size = canvas.dimensions!.size;

    const patches = this.#drawnAt(a, b);
    const layer = kind === "door" || kind === "window" ? this.layerAt(middle, size / 8) : null;
    if (layer) patches.push(setOp(layer, foundry.utils.randomID(), { ...picture(kind as "door" | "window", a, b, size), t: store.clock(layer)() }));
    this.hide();
    store.commit(patches, [{ type: "Wall", before: done.before, after: done.after }]);
  }

  /** Doors and windows that were drawn here before make way. What they were drawn on is still there. */
  #drawnAt(a: Point, b: Point): Patch[] {
    const { store } = this.host;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const reach = canvas.dimensions!.size / 4;
    const [ux, uy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    const corner = (p: Point, along: number, across: number) => ({ x: p.x + ux * along - uy * across, y: p.y + uy * along + ux * across });
    const place = [corner(a, -2, -reach), corner(b, 2, -reach), corner(b, 2, reach), corner(a, -2, reach)];
    return Object.entries(store?.doc.layers ?? {}).flatMap(([layer, { locked, visible }]) =>
      locked || !visible
        ? []
        : Object.entries(store!.doc.ops[layer] ?? {})
            .filter(([, op]) => op.k === "shape" && op.opening && inPolygon({ x: op.dx ?? 0, y: op.dy ?? 0 }, place))
            .map(([id]): Patch => ({ path: ["ops", layer, id], value: DELETE })),
    );
  }

  #find(start: Point | null, at: Point, free: boolean): Spot | null {
    const walls = [...(this.host.store?.docs.walls.values() ?? [])];
    const wall = wallAt(walls, start ?? at, REACH / this.host.zoom);
    if (!wall) return null;
    const chain = chainOf(walls, wall);
    const size = canvas.dimensions!.size;
    const snapped = (p: Point): number => {
      const distance = distanceOn(chain, p);
      if (free || !options.snap) return distance;
      const near = this.host.snap(pointOn(chain, distance), true);
      const there = distanceOn(chain, near);
      const foot = pointOn(chain, there);
      // Only a wall along the grid has a place that is on both.
      return Math.hypot(foot.x - near.x, foot.y - near.y) < 2 ? there : distance;
    };
    const square = this.#squareAt(chain, wall, start ?? at, free);
    if (!start) return square;
    if (free) {
      // Exactly from here to there, but always wide enough to see and to use.
      const [first, last] = [distanceOn(chain, start), distanceOn(chain, at)];
      const width = Math.min(chain.length, Math.max(Math.abs(last - first), size / 4));
      const from = Math.min(Math.max(last < first ? first - width : first, 0), chain.length - width);
      return { chain, from, to: from + width };
    }
    // From the square that was picked, all of it, to wherever the pointer is now.
    const end = snapped(at);
    return { chain, from: Math.min(square.from, end), to: Math.max(square.to, end) };
  }

  /** What a click would take: a whole door or window, or else one square. */
  #squareAt(chain: Chain, wall: Wall, point: Point, free: boolean): Spot {
    const size = canvas.dimensions!.size;
    const link = chain.links.find((l) => l.wall === wall)!;
    if (isOpening(wall)) return { chain, from: link.from, to: link.to };
    const here = distanceOn(chain, point);
    let from = here - size / 2;
    if (!free && options.snap) {
      const near = this.host.snap(pointOn(chain, here));
      const there = distanceOn(chain, near);
      const foot = pointOn(chain, there);
      if (Math.hypot(foot.x - near.x, foot.y - near.y) < 2) from = here >= there ? there : there - size;
    }
    // Never into a neighbouring door, and never past the end of the wall.
    const taken = chain.links.filter((l) => isOpening(l.wall));
    const low = Math.max(0, ...taken.filter((l) => l.to <= here + 1).map((l) => l.to));
    const high = Math.min(chain.length, ...taken.filter((l) => l.from >= here - 1).map((l) => l.from));
    const width = Math.min(size, high - low);
    from = Math.min(Math.max(from, low), high - width);
    return { chain, from, to: from + width };
  }
}

/** Drawn around its middle and then put in place, so that the wood runs along the door. */
function picture(kind: "door" | "window", a: Point, b: Point, size: number): Omit<Extract<Op, { k: "shape" }>, "t"> {
  const half = Math.hypot(b.x - a.x, b.y - a.y) / 2;
  const thick = (size * (kind === "door" ? DOOR : WINDOW)) / 2;
  return {
    k: "shape", shape: "rect", opening: true, a: 1, soft: 0,
    fill: kind === "door" ? "mat:planks" : "#b9dbe8", line: "#1d1b1a", width: Math.max(2, Math.round(size * 0.03)),
    dx: (a.x + b.x) / 2, dy: (a.y + b.y) / 2, r: Math.atan2(b.y - a.y, b.x - a.x),
    pts: encodePoints([{ x: -half, y: -thick }, { x: half, y: thick }]),
  };
}

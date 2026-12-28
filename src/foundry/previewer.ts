import simplify from "simplify-js";
import { encodePoints } from "../core/codec";
import { randomFrom, roomFor, Scattering } from "../core/mix";
import type { LayerMeta, Op, Paint, Point, ShapeKind } from "../core/types";
import { isFreehand, options, scattering, sizeKey, view } from "../ui/state.svelte";
import type { LayerView } from "./layer-view";
import { textOp } from "./letterer";
import type { Stamper } from "./stamper";
import type { PaintStore } from "./store";

/** One dab is best for the size, a stroke for how it looks, and a shaky line for what smoothing makes of it. */
export type PreviewKind = "dab" | "stroke" | "smooth";

export interface PreviewHost {
  readonly store: PaintStore | null;
  readonly stamp: Stamper;
  readonly origin: Point;
  readonly zoom: number;
  /** Something that is above the whole scene, whatever layer, darkness or roof there is. */
  createOnTop(): LayerView;
}

/** How long it stays after the slider was let go, so that arrow keys don't make it flicker. */
const LINGER = 900;
/** Dense scatter in a broad brush. More than this says nothing new. */
const ENOUGH = 400;

/** A line as someone would draw it by hand, more or less steady. */
function wave(at: Point, half: number, shake: number): Point[] {
  const random = randomFrom(4);
  const steps = 60;
  return Array.from({ length: steps + 1 }, (_, i) => ({
    x: at.x - half + (2 * half * i) / steps,
    y: at.y - Math.sin((i / steps) * Math.PI * 2) * half * 0.25 + (random() - 0.5) * 2 * shake,
  }));
}

function loop(at: Point, radius: number, shake: number): Point[] {
  const random = randomFrom(4);
  return Array.from({ length: 72 }, (_, i) => {
    const [angle, far] = [(i / 72) * Math.PI * 2, radius + (random() - 0.5) * 2 * shake];
    return { x: at.x + Math.cos(angle) * far, y: at.y + Math.sin(angle) * far };
  });
}

/**
 * Shows in the middle of the screen what the tool would do, while something about it is changed in the panel. The
 * pointer is over there, so nothing else tells how large 80 pixels are on this map, or how the paint looks on it.
 */
export class Previewer {
  #view: LayerView | null = null;
  #timer = 0;
  /** Where it is, as long as there is something to see. */
  at: Point | null = null;
  kind: PreviewKind = "dab";

  constructor(private readonly host: PreviewHost) {}

  /**
   * @param done  Nothing is being held any more, so it can go away soon.
   * @param at    Instead of the middle of the screen.
   */
  show(kind: PreviewKind, done: boolean, at = this.#middle()): void {
    clearTimeout(this.#timer);
    if (done) this.#timer = window.setTimeout(() => this.onDone(), LINGER);
    const ops = this.#sample(at, kind);
    if (!ops.length) return this.hide();
    this.kind = kind;
    this.at = at;
    this.#view ??= this.host.createOnTop();
    const meta = view.selected ? this.host.store?.doc.layers[view.selected] : undefined;
    const look: LayerMeta = { name: "", slot: "foreground", sort: 0, opacity: meta?.opacity ?? 1, visible: true, gm: true, locked: false };
    this.#view.sync(look, Object.fromEntries(ops.map((op, i) => [String(i), op])), 0);
  }

  #middle(): Point {
    const { x, y } = canvas.canvasCoordinatesFromClient({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    return { x: x - this.host.origin.x, y: y - this.host.origin.y };
  }

  onDone: () => void = () => this.hide();

  hide(): void {
    clearTimeout(this.#timer);
    this.#view?.destroy();
    this.#view = this.at = null;
  }

  refreshPaint(paint: Paint): void {
    this.#view?.surface.refreshPaint(paint);
  }

  #sample(at: Point, kind: PreviewKind): Op[] {
    const { tool } = view;
    const { opacity: a, soft, smooth, brush, sizes, paint, fill, lineWidth } = options;
    const pixel = 1 / this.host.zoom;
    if (isFreehand()) {
      const look = tool === "eraser" ? { brush: "marker", paint: "#ffffff", a: 0.4 } as const : { brush, paint, a };
      // A broad brush would cover up what smoothing does.
      const size = kind === "smooth" ? Math.min(sizes[sizeKey()], 16 * pixel) : sizes[sizeKey()];
      const points = kind === "dab" ? [at] : wave(at, Math.max(150 * pixel, size * 1.2), kind === "smooth" ? 5 * pixel : 0);
      return [{ k: "stroke", ...look, size, soft, smooth: kind === "smooth" ? smooth : 0, t: 0, pts: encodePoints(points) }];
    }
    if (tool === "stamp") return scattering() ? this.#scatter(at) : this.host.stamp.sample(at);
    if (tool === "text") return [textOp("Abc", at)];
    if (tool === "free" && kind === "smooth") {
      return [{ k: "shape", shape: "free", line: paint, width: Math.min(lineWidth, 8 * pixel), soft: 0, a: 1, t: 0, pts: encodePoints(simplify(loop(at, 100 * pixel, 5 * pixel), (1 + 4 * smooth) * pixel, true)) }];
    }
    const half = (canvas.dimensions!.size * (tool === "dungeon" && options.dungeon === "corridor" ? options.corridor : 2)) / 2;
    const box = [{ x: at.x - half, y: at.y - half }, { x: at.x + half, y: at.y + half }];
    if (tool === "fill") return [{ k: "shape", shape: "rect", fill, width: 0, soft: 0, a, t: 0, pts: encodePoints(box) }];
    if (tool === "line") {
      const line = box.map(({ x }) => ({ x, y: at.y }));
      return [{ k: "shape", shape: "line", line: paint, width: lineWidth, soft, a, t: 0, pts: encodePoints(line) }];
    }
    if (!["rect", "ellipse", "polygon", "free", "dungeon"].includes(tool) || !(options.lineOn || options.fillOn)) return [];
    const shape: ShapeKind = tool === "ellipse" || tool === "free" ? "ellipse" : "rect";
    return [{
      k: "shape", shape, width: lineWidth, soft: tool === "dungeon" ? 0 : soft, a, t: 0, pts: encodePoints(box),
      ...(options.fillOn && { fill }), ...(options.lineOn && { line: paint }),
    }];
  }

  /** A short stroke, as one stamp wouldn't show how dense they are, how different or which way they turn. */
  #scatter(at: Point): Op[] {
    const load = this.host.stamp.load();
    if (!load) return [];
    const { op, width, most } = load;
    const half = Math.max(canvas.dimensions!.size * 2, most * 1.5);
    // No map at all, as this is only to look at.
    const map = { x: 0, y: 0, w: -1, h: -1 };
    // The same places each time, or they would jump about while the slider moves.
    const places = new Scattering(
      { width, most, map, density: options.scatter.density, follow: options.scatter.follow, room: (i) => roomFor(op, i) },
      { x: at.x - half, y: at.y }, randomFrom(1),
    );
    for (let i = 1; i <= 24 && places.points.length < ENOUGH; i++) {
      places.to({ x: at.x - half + (half * i) / 12, y: at.y + Math.sin((i / 12) * Math.PI) * half * 0.25 });
    }
    return [{ ...op, t: 0, pts: encodePoints(places.points) }];
  }
}

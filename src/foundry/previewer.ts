import { encodePoints } from "../core/codec";
import { randomFrom, roomFor, Scattering } from "../core/mix";
import type { LayerMeta, Op, Paint, Point, ShapeKind } from "../core/types";
import { isFreehand, options, scattering, sizeKey, view } from "../ui/state.svelte";
import type { LayerView } from "./layer-view";
import { textOp } from "./letterer";
import { floatingLook, type Stamper } from "./stamper";
import type { PaintStore } from "./store";

export interface PreviewHost {
  readonly store: PaintStore | null;
  readonly stamp: Stamper;
  readonly origin: Point;
  createFloat(): LayerView;
}

/** How long it stays after the slider was let go, so that arrow keys don't make it flicker. */
const LINGER = 600;
/** Dense scatter in a broad brush. More than this says nothing new. */
const ENOUGH = 400;

/**
 * Shows in the middle of the screen what the tool would do, while one of its sliders is moved. The pointer is on the
 * slider then, so nothing else tells how large 80 pixels are on this map.
 */
export class Previewer {
  #view: LayerView | null = null;
  #timer = 0;
  /** Where it is, as long as there is something to see. */
  at: Point | null = null;

  constructor(private readonly host: PreviewHost) {}

  show(done: boolean): void {
    clearTimeout(this.#timer);
    if (done) this.#timer = window.setTimeout(() => this.onDone(), LINGER);
    const { x, y } = canvas.canvasCoordinatesFromClient({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const at = { x: x - this.host.origin.x, y: y - this.host.origin.y };
    const ops = this.#sample(at);
    if (!ops.length) return this.hide();
    const meta: LayerMeta | undefined = view.selected ? this.host.store?.doc.layers[view.selected] : undefined;
    this.at = at;
    this.#view ??= this.host.createFloat();
    // Unlike a stamp in hand it is exactly as strong as it will be, or the opacity slider would lie.
    const look = { ...floatingLook(meta), opacity: meta?.opacity ?? 1 };
    this.#view.sync(look, Object.fromEntries(ops.map((op, i) => [String(i), op])), canvas.scene!.foregroundElevation as number);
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

  #sample(at: Point): Op[] {
    const { tool } = view;
    const { opacity: a, soft, brush, sizes, paint, fill, lineWidth } = options;
    if (isFreehand()) {
      const look = tool === "eraser" ? { brush: "marker", paint: "#ffffff", a: 0.4 } as const : { brush, paint, a };
      return [{ k: "stroke", ...look, size: sizes[sizeKey()], soft, smooth: 0, t: 0, pts: encodePoints([at]) }];
    }
    if (tool === "stamp") return scattering() ? this.#scatter(at) : this.host.stamp.sample(at);
    if (tool === "text") return [textOp("Abc", at)];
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

import { encodePoints } from "../core/codec";
import { fontOf, scratchContext } from "../core/materials";
import { DELETE, setOp } from "../core/patch";
import { placementOf, toWorld } from "../core/placement";
import { isText, prepareOp, sameOp } from "../core/prepare";
import { LEADING } from "../core/rasterize";
import { boundsOf } from "../core/rect";
import type { Op, Paint, Point, ShapeOp } from "../core/types";
import type { Lettering } from "../tools/tool";
import { options, view, watch } from "../ui/state.svelte";
import type { ArrangerHost } from "./arranger";

const DARK = "#1d1b1a";
const LIGHT = "#f5f1e6";
/** How far the outline reaches around the letters, compared with their size. */
const OUTLINE = 0.06;

interface Editing {
  layer: string;
  /** What is being changed, or null for something new. */
  old: { id: string; op: ShapeOp & { text: string } } | null;
  /** The middle, as seen from where it was drawn. */
  center: Point;
  /** How much wider than normal it was made. */
  stretch: number;
  field: HTMLTextAreaElement;
  stop: () => void;
}

/** Text with the options as they are, or another text that takes the place of an old one. */
export function textOp(text: string, center: Point, stretch = 1, old?: ShapeOp): ShapeOp {
  const { textFont: font, textSize: size, textPaint: fill, textOutline } = options;
  const { w, h } = measure(text, font, size);
  const half = { x: (w * stretch) / 2, y: h / 2 };
  const line = !textOutline ? "" : old?.line && old.fill === fill ? old.line : contrastTo(fill);
  return {
    ...(old ?? { k: "shape", shape: "rect", soft: 0, a: options.opacity, t: 0 }),
    text, font, fill, line, width: Math.round(size * OUTLINE * 100) / 100,
    pts: encodePoints([{ x: center.x - half.x, y: center.y - half.y }, { x: center.x + half.x, y: center.y + half.y }]),
  };
}

/** Typing text right on the map. */
export class Letterer implements Lettering {
  #editing: Editing | null = null;

  constructor(
    private readonly host: ArrangerHost,
    private readonly pick: (at: Point) => { layer: string; id: string } | null,
  ) {}

  get open(): boolean {
    return !!this.#editing;
  }

  /** Change the text at a point, or start a new one there. */
  start(at: Point): void {
    const { store } = this.host;
    const hit = this.pick(at);
    const op = hit && store?.doc.ops[hit.layer]?.[hit.id];
    if (hit && op && isText(op)) {
      view.selected = hit.layer;
      const { x, y, w, h } = boundsOf(prepareOp("", op).local);
      const size = h / op.text.split("\n").length / LEADING;
      Object.assign(options, { textFont: op.font, textSize: Math.round(size), textPaint: op.fill || op.line || LIGHT, textOutline: !!op.line });
      this.#edit({ layer: hit.layer, old: { id: hit.id, op }, center: { x: x + w / 2, y: y + h / 2 }, stretch: w / measure(op.text, op.font!, size).w });
    } else if (this.host.target() && view.selected) {
      this.#edit({ layer: view.selected, old: null, center: { x: at.x, y: at.y }, stretch: 1 });
    }
  }

  #edit(what: Omit<Editing, "field" | "stop">): void {
    const field = document.createElement("textarea");
    field.className = "express-painter-text";
    field.value = what.old?.op.text ?? "";
    field.spellcheck = false;
    field.maxLength = 500;
    field.addEventListener("input", () => this.place());
    field.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") this.cancel();
      else if (event.key === "Enter" && !event.shiftKey && !event.isComposing) this.finish();
      else return;
      event.preventDefault();
    });
    document.body.append(field);
    // The panel stays usable meanwhile, and shows its effect at once.
    const stop = watch(() => [options.textFont, options.textSize, options.textPaint, options.textOutline, options.opacity], () => this.place());
    this.#editing = { ...what, field, stop };
    this.host.redraw();
    this.place();
    field.focus();
    field.select();
  }

  /** Keep the field where the text will be. */
  place(): void {
    if (!this.#editing) return;
    const { field, old, center, stretch } = this.#editing;
    const placement = old ? placementOf(old.op) : { dx: 0, dy: 0, r: 0 };
    const { sceneX, sceneY } = canvas.dimensions!;
    const middle = toWorld(center, placement);
    const at = canvas.clientCoordinatesFromCanvas({ x: middle.x + sceneX, y: middle.y + sceneY });
    const size = options.textSize * this.host.zoom;
    const text = field.value || " ";
    const { w, h } = measure(text, options.textFont, size);
    const line = options.textOutline ? contrastTo(options.textPaint) : null;
    Object.assign(field.style, {
      left: `${at.x}px`, top: `${at.y}px`, width: `${w + size}px`, height: `${h}px`,
      font: fontOf(options.textFont, size), lineHeight: String(LEADING), opacity: String(options.opacity),
      color: options.textPaint.startsWith("#") ? options.textPaint : LIGHT,
      webkitTextStroke: line ? `${2 * OUTLINE * size}px ${line}` : "0",
      transform: `translate(-50%, -50%) rotate(${placement.r}rad) scaleX(${stretch})`,
    });
  }

  finish(): void {
    const editing = this.#close();
    if (!editing) return;
    const { old, center, stretch } = editing;
    const text = editing.field.value.replace(/\s+$/, "");
    const { store } = this.host;
    if (!store) return;
    let { layer } = editing;
    if (!store.doc.layers[layer]) {
      if (old || !text || !this.host.target()) return this.host.redraw();
      layer = view.selected!;
    }
    // Someone else deleted it in the meantime.
    if (old && !store.doc.ops[layer]?.[old.id]) return this.host.redraw();
    if (!text) {
      if (old) store.commit([{ path: ["ops", layer, old.id], value: DELETE }]);
      return this.host.redraw();
    }
    const { textFont: font, textSize: size, textPaint: fill } = options;
    const op = textOp(text, center, stretch, old?.op);
    const line = op.line;
    if (!old) op.t = store.clock(layer)();
    // Only looking at something shouldn't be an undo step, even if sizes were rounded.
    const same = old && old.op.text === text && old.op.font === font && old.op.fill === fill && !!old.op.line === !!line && Math.abs(sizeOf(old.op) - size) < 0.51;
    if (!same && !(old && sameOp(old.op, op))) store.commit([setOp(layer, old?.id ?? foundry.utils.randomID(), op)]);
    this.host.redraw();
  }

  /** Stop without changing anything. */
  cancel(): void {
    if (this.#close()) this.host.redraw();
  }

  #close(): Editing | null {
    const editing = this.#editing;
    this.#editing = null;
    editing?.stop();
    editing?.field.remove();
    return editing;
  }

  /** While text is being changed, it is shown in the field and not on its layer. */
  shown(layer: string, ops: Record<string, Op>): Record<string, Op> {
    const old = this.#editing?.layer === layer && this.#editing.old;
    if (!old) return ops;
    const { [old.id]: _, ...rest } = ops;
    return rest;
  }
}

const sizeOf = (op: ShapeOp & { text: string }): number => boundsOf(prepareOp("", op).local).h / op.text.split("\n").length / LEADING;

let ruler: CanvasRenderingContext2D | undefined;

function measure(text: string, font: string, size: number): { w: number; h: number } {
  const ctx = (ruler ??= scratchContext(1, 1));
  ctx.font = fontOf(font, size);
  const lines = text.split("\n");
  return { w: Math.max(...lines.map((line) => ctx.measureText(line).width), size * 0.1), h: lines.length * LEADING * size };
}

/** Something to read the letters against, whatever is behind them. */
function contrastTo(paint: Paint): Paint {
  if (!paint.startsWith("#")) return DARK;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(paint.slice(i, i + 2), 16)) as [number, number, number];
  return r * 0.3 + g * 0.59 + b * 0.11 > 110 ? DARK : LIGHT;
}

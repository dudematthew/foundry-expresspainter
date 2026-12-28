import { confine, frameOf, runsInside } from "../core/area";
import { encodePoints } from "../core/codec";
import { hexOf, isPicture, PaintBox, scratchContext } from "../core/materials";
import { applyPatches, DELETE, dropLayer, dropOps, setField, setLayer, setOp, type Patch } from "../core/patch";
import { isErase, paintsOf, prepareOp, sameOp, type PreparedOp } from "../core/prepare";
import { byOrder } from "../core/surface";
import { inPolygon, intersects, pad } from "../core/rect";
import { mayErase } from "../core/arrange";
import { tidy } from "../core/tidy";
import type { Well } from "../core/recolor";
import { buildStack, moveLayer, nudgeLayer, topSort } from "../core/stack";
import { isScatter, type Piece } from "../core/mix";
import { timed } from "../core/timing";
import type { LayerMeta, Op, Paint, Point, Rect } from "../core/types";
import { cutWalls, wallsOn, zonesOf, type CutWalls, type Wall } from "../core/wallcut";
import { ALL_PAINTED, wallsAlongLines } from "../core/walls";
import { createScatterTool, createStrokeTool, isToolName, TOOLS } from "../tools";
import type { Easel, OpDraft, Tool } from "../tools/tool";
import { PainterPanel } from "../ui/panel";
import { isFreehand, naturalStamp, options, scattering, sizeKey, stepSize, view, type ToolName, type ToolOptions } from "../ui/state.svelte";
import { Arranger, type ArrangerHost } from "./arranger";
import { LAYER_NAME, MODULE_ID, t } from "./constants";
import { flattenLayer, layerToTile, layerToWalls, mergeLayers, newWalls } from "./convert";
import { Digger } from "./digger";
import { Draft } from "./draft";
import { Filler } from "./filler";
import { LayerView } from "./layer-view";
import { Letterer } from "./letterer";
import { droppedActor, portraitOf, tokenOf } from "./tokens";
import { cancelLive, sendLive, type LiveMessage } from "./live";
import { devLog, weightOf } from "./dev-log";
import { Previewer, type PreviewKind } from "./previewer";
import { PointerInput, type PointerTarget } from "./pointer";
import { Opener } from "./opener";
import { Stamper, thumbnail } from "./stamper";
import { stamps } from "./stamps";
import { PaintStore } from "./store";
import { Traveler } from "./traveler";
import { WallView } from "./wall-view";

/** An eyedropper, with its tip where you click. */
const PIPETTE = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="#fff" stroke="#000" stroke-width="1.5" stroke-linejoin="round"><path d="M2 22l1-5L13 7l4 4L7 21z"/><path d="M11 6l7 7 2-2-2.500-2.500L21 5a2.100 2.100 0 0 0-3-3l-3.500 3.500L13 4z"/></svg>',
)}") 2 22, crosshair`;

/** How close to the grid something has to get to click into place, in screen pixels. */
const MAGNET = 8;

/** A selection, and what the last undo step was at that time. */
interface Remembered {
  latest: object | undefined;
  tool: Tool;
  selection: object;
}

/** Tools that can be limited to an area. The others deal with whole things, which would only be cut to pieces. */
const PAINTING: readonly ToolName[] = ["brush", "eraser", "line", "rect", "ellipse", "polygon", "free", "fill"];
/** The tools that a stencil has an effect on. */
const isLimited = (): boolean => PAINTING.includes(view.tool) || scattering();

const isEraser = (op: OpDraft): boolean => op.k === "stroke" && !!op.erase;

/** Another GM's stroke disappears if nothing is heard of it for this long. */
const LIVE_TIMEOUT = 5000;

/** Runs painting on the current scene: tools in, pictures out. The panel and the canvas layer both talk to this. */
export class Painter implements Easel, PointerTarget, ArrangerHost {
  readonly options = options;
  readonly items = new Arranger(this);
  readonly stamp = new Stamper(this);
  readonly walls = new WallView(() => (this.#seesWalls ? this.#store!.docs.walls.values() : []), () => this.zoom);
  readonly openings = new Opener(this, (point, reach) => this.items.pick(point, reach)?.layer ?? null);
  readonly digging = new Digger(this);
  readonly traveling = new Traveler(this);
  readonly filling = new Filler(this, () => this.#box, () => this.#stencil);
  readonly letters = new Letterer(this, (point) => this.items.pick(point, 4 / this.zoom));
  readonly #views = new Map<string, LayerView>();
  readonly #expiry = new Map<string, number>();
  readonly #previewer = new Previewer(this);
  readonly #pointer = new PointerInput(this, () => this.#origin);
  readonly #tools = Object.fromEntries(
    Object.entries(TOOLS).map(([name, entry]) => [name, entry.create(this)]),
  ) as unknown as Record<string, Tool>;
  readonly #strokes = createStrokeTool(this);
  readonly #scatter = createScatterTool(this);
  #panel: PainterPanel | null = null;
  #store: PaintStore | null = null;
  #draft: Draft | null = null;
  #cursor: PIXI.Graphics | null = null;
  /** For the previews, below the cursor. */
  #sampleOn: PIXI.Container | null = null;
  #label: PIXI.Text | null = null;
  #watched: unknown = null;
  #pointerAt: Point | null = null;
  #box: PaintBox | null = null;
  #overlay: PIXI.Container | null = null;
  /** The canvas, seen from the top-left corner of the scene. Paint exists only inside it. */
  limits: Rect = { x: 0, y: 0, w: 0, h: 0 };

  /* ---------------------------------------- Life cycle ---------------------------------------- */

  /** Set up for the scene being drawn. Cursor and labels go on the given container. */
  async open(overlay: PIXI.Container): Promise<void> {
    const { sceneRect, rect, size } = canvas.dimensions!;
    const box = (this.#box = new PaintBox(urlFor, size));
    const store = (this.#store = PaintStore.for(canvas.scene!));
    const limits = { x: rect.x - sceneRect.x, y: rect.y - sceneRect.y, w: rect.width, h: rect.height };
    this.limits = limits;
    this.#overlay = overlay;

    // Have the textures ready, so that the scene appears finished rather than filling in.
    const ops = Object.values(store.doc.ops).flatMap((layer) => Object.values(layer));
    await box.load(ops.flatMap((op) => paintsOf(op)));
    box.onLoad = (paint: Paint) => {
      this.#views.forEach(({ surface }) => surface.refreshPaint(paint));
      this.stamp.refreshPaint(paint);
      this.#previewer.refreshPaint(paint);
      if (this.#waiting) this.#sync();
    };

    if (this.#watched !== canvas.app!.renderer) devLog.watch((this.#watched = canvas.app!.renderer));
    this.#createView = (area = limits, parent) => new LayerView(resolution(), area, box, sceneRect, parent);
    store.onChange = () => {
      this.traveling.settle(true);
      this.#sync();
    };
    this.#sync();

    this.walls.open(overlay, sceneRect);
    store.docs.onWalls = () => this.walls.redraw();
    this.items.open(overlay, sceneRect);
    this.traveling.open(overlay);
    this.#sampleOn = overlay.addChild(new PIXI.Container());
    this.#cursor = overlay.addChild(new PIXI.Graphics());
    this.#label = overlay.addChild(new foundry.canvas.containers.PreciseText("", CONFIG.canvasTextStyle.clone()));
    this.#label.anchor.set(0, 1);
    this.#label.visible = false;
  }

  close(): void {
    // What was typed isn't lost.
    this.letters.finish();
    this.#limit(null);
    // Foundry may have torn down the sprites already, so from here on nothing may be redrawn.
    if (this.#store) this.#store.onChange = this.#store.docs.onWalls = () => {};
    this.#closing = true;
    this.cancel();
    this.#closing = false;
    this.items.close();
    this.traveling.close();
    this.stamp.hide();
    this.#previewer.hide();
    this.walls.close();
    if (this.#box) this.#box.onLoad = () => {};
    this.#views.forEach((v) => v.destroy());
    this.#views.clear();
    this.#expiry.forEach((timer) => clearTimeout(timer));
    this.#expiry.clear();
    this.#store = this.#box = this.#sampleOn = this.#cursor = this.#label = this.#overlay = null;
  }

  get origin(): Point {
    return this.#origin;
  }

  activate(): void {
    this.#previewer.onDone = () => this.#endPreview();
    this.#active = true;
    this.#pointer.start();
    this.onToolChange();
    this.showPanel();
  }

  deactivate(): void {
    this.#limit(null);
    this.#active = false;
    this.walls.redraw();
    this.traveling.redraw();
    this.#pointer.stop();
    this.cancel();
    this.leave();
    this.#endPreview();
    void this.#panel?.close();
  }

  /* ----------------------------------------- State ----------------------------------------- */

  get #origin(): PIXI.IPointData {
    return canvas.dimensions!.sceneRect;
  }

  get #tool(): Tool | undefined {
    if (scattering()) return this.#scatter;
    return view.tool === "move" && options.whole ? this.#strokes : this.#tools[view.tool];
  }

  #active = false;

  get active(): boolean {
    return this.#active;
  }

  /** Only the GM can get here, so players never see them. */
  get #seesWalls(): boolean {
    return this.#active && options.walls && !!this.#store;
  }

  /** Switch between leaving walls alone, and seeing them and working on them too. */
  setWalls(walls: boolean): void {
    this.cancelStroke();
    options.walls = walls;
    this.walls.redraw();
  }

  offer(kind: "move" | "erase" | "layer", count: number, accept: () => void): void {
    this.#offered = this.#store?.latest;
    view.offer = {
      kind, count,
      accept: () => {
        view.offer = null;
        accept();
        this.setWalls(true);
      },
    };
  }

  /** The change that the offer is about. */
  #offered: object | undefined;

  #closing = false;
  /** Is a picture still on its way? */
  #waiting = false;

  #createView: (area?: Rect, parent?: PIXI.Container) => LayerView = () => {
    throw new Error("The paint layer has not been drawn yet");
  };

  /** Make the canvas and the panel match the store. */
  #sync(): void {
    if (!this.#store || this.#closing) return;
    const { doc, canUndo, canRedo } = this.#store;
    // Work in progress on a layer that is gone, hidden or locked by now has nowhere to go.
    const working = this.#draft?.layer ?? this.items.layer ?? this.digging.layer;
    const target = working ? doc.layers[working] : null;
    if (working && (!this.#mayShow(target) || !target?.visible || target.locked)) this.cancel();
    const foreground = canvas.scene!.foregroundElevation as number;
    this.#waiting = false;
    for (const [id, layerView] of this.#views) {
      if (this.#mayShow(doc.layers[id])) continue;
      layerView.destroy();
      this.#views.delete(id);
    }
    for (const [id, meta] of Object.entries(doc.layers)) {
      if (!this.#mayShow(meta)) continue;
      let layerView = this.#views.get(id);
      if (!layerView) this.#views.set(id, (layerView = this.#createView()));
      const ops = doc.ops[id] ?? {};
      // A layer that was just flattened keeps its strokes until the picture has arrived.
      const waiting = Object.values(ops).flatMap(paintsOf).filter((p) => isPicture(p) && !this.#box!.isSettled(p)).length > 0;
      this.#waiting ||= waiting;
      layerView.sync(meta, waiting ? null : this.digging.shown(id, this.letters.shown(id, this.items.shown(id, ops))), foreground);
    }
    if (!game.user.isGM) return;
    const stack = buildStack(doc.layers);
    const selected = view.selected && doc.layers[view.selected] ? view.selected : null;
    Object.assign(view, {
      stack,
      canUndo,
      canRedo,
      outside: this.#outside,
      heavy: Object.keys(doc.layers).filter((id) => isHeavy(Object.values(doc.ops[id] ?? {}))),
      selected: selected ?? stack.find((row) => row.kind === "paint")?.id ?? null,
    });
    if (view.offer && this.#store.latest !== this.#offered) view.offer = null;
    this.#tool?.refresh?.();
  }

  /** What went over the edge, on layers that don't start over there. */
  get #outside(): Record<string, number> {
    return Object.fromEntries([...this.#views].flatMap(([id, { surface }]) => {
      const count = typeof this.#store!.doc.layers[id]?.repeat === "number" ? 0 : this.#beyond(surface.ops).filter((o) => !isErase(o.op)).length;
      return count ? [[id, count]] : [];
    }));
  }

  #beyond = (ops: readonly PreparedOp[]): PreparedOp[] => ops.filter((o) => !intersects(o.bounds, this.limits));

  /** Remove what nobody can see any more. */
  clearOutside(id: string): void {
    this.#change(() => this.#beyond(this.prepared(id)).map((o): Patch => ({ path: ["ops", id, o.id], value: DELETE })));
  }

  /** For whoever looks for the cause of a problem. Only in development builds. */
  report(): string {
    const { sceneRect: { width, height }, size } = canvas.dimensions!;
    const layers = [...this.#views].map(([id, { surface }]) => ({ ops: Object.values(this.#store?.doc.ops[id] ?? {}), chunks: surface.chunks.size }));
    return devLog.report({ scene: `${width}x${height}`, grid: size, resolution: resolution(), walls: canvas.walls?.placeables?.length, tokens: canvas.tokens?.placeables?.length, ...weightOf(layers) });
  }

  get store(): PaintStore | null {
    return this.#store;
  }

  viewOf(layer: string): LayerView | undefined {
    return this.#views.get(layer);
  }

  createFloat(): LayerView {
    return this.#createView(pad(this.limits, Math.max(this.limits.w, this.limits.h)));
  }

  createOnTop(): LayerView {
    return this.#createView(pad(this.limits, Math.max(this.limits.w, this.limits.h)), this.#sampleOn!);
  }

  redraw(): void {
    this.#sync();
  }

  prepared(layer: string): readonly PreparedOp[] {
    const saved = this.#store?.doc.ops[layer] ?? {};
    const drawn = new Map(this.#views.get(layer)?.surface.ops.map((item) => [item.id, item]));
    // Most of it is on screen just as it is saved, and needn't be worked out again.
    return Object.entries(saved)
      .map(([id, op]) => {
        const item = drawn.get(id);
        return item && sameOp(item.op, op) ? item : prepareOp(id, op);
      })
      .sort(byOrder);
  }

  markOut(outline: Point[] | null): void {
    this.items.mark(null, outline ?? undefined);
  }

  setCursor(cursor: string): void {
    if (this.#overlay) this.#overlay.cursor = cursor;
  }

  /** The map was panned or zoomed. Lines on top of it keep their thickness on screen. */
  onPan(): void {
    this.#drawCursor();
    this.items.redraw();
    this.walls.redraw();
    this.traveling.redraw();
    this.letters.place();
    // By the next frame the map is sure to be where it is going.
    if (this.letters.open) requestAnimationFrame(() => this.letters.place());
  }

  /** Players don't even draw a layer that is for the GM. */
  #mayShow(meta: LayerMeta | null | undefined): boolean {
    return !!meta && (!meta.gm || game.user.isGM);
  }

  /** The scene changed in a way that affects where layers sit. */
  refresh(): void {
    if (this.#store) this.#sync();
  }

  onToolChange(): void {
    this.cancel();
    this.#endPreview();
    this.#lost = null;
    const name = ui.controls.control?.name === LAYER_NAME ? ui.controls.tool?.name : undefined;
    if (isToolName(name)) view.tool = name;
    if (view.tool === "move" && this.#stencil) {
      // Back in the Select tool, the area is a selection again.
      const outline = this.#stencil;
      this.#limit(null);
      this.#tool?.choose?.(outline);
    }
    if (isLimited()) this.#lastTool = view.tool;
    this.items.limit(isLimited() ? this.#stencil : null);
    view.sampling = false;
    if (view.tool === "stamp") void stamps.load();
    // There is nothing to put a door into as long as you can't see the walls.
    if (view.tool === "door") options.walls = true;
    this.walls.redraw();
    this.traveling.redraw();
    this.items.hover(null);
    this.setCursor(this.#plainCursor);
    this.#drawCursor();
  }

  get #plainCursor(): string {
    return view.tool === "text" ? "text" : view.tool === "travel" ? "grab" : "crosshair";
  }

  get busy(): boolean {
    return !!this.#tool?.busy;
  }

  finish(): void {
    this.#tool?.finish?.();
  }

  /** Keys for what is selected. False when there is nothing selected, which leaves the key to Foundry. */
  nudge(x: number, y: number, fine: boolean): boolean {
    return this.#tool?.nudge?.(x, y, fine) ?? false;
  }

  duplicate(): boolean {
    return this.#tool?.duplicate?.() ?? false;
  }

  remove(): boolean {
    return this.#tool?.remove?.() ?? false;
  }

  copy(): boolean {
    if (this.busy || !this.#tool?.selected) return false;
    const clip = this.#tool.clip?.();
    if (clip) this.items.hold(clip);
    return true;
  }

  cut(): boolean {
    if (this.busy || !this.#tool?.selected) return false;
    const clip = this.items.editable() && this.#tool.clip?.();
    if (clip) {
      this.items.hold(clip);
      this.remove();
    }
    return true;
  }

  /** Make a stamp out of what is selected. */
  async saveStamp(): Promise<void> {
    const clip = this.#tool?.clip?.();
    if (clip) await stamps.add(clip, thumbnail(clip, this.#box!));
  }

  /** Paste at the pointer, or in the place it was copied from. Works with any tool, and ends with what was pasted selected. */
  paste(inPlace: boolean): boolean {
    if (this.busy || !this.items.canPaste) return false;
    if (!view.selected) this.#addLayer(false);
    const ids = this.items.paste(inPlace ? null : (this.#pointerAt ?? this.#middleOfScreen));
    if (ids) void this.#hold(ids);
    return true;
  }

  async #hold(ids: string[]): Promise<void> {
    if (view.tool !== "move") await ui.controls.activate({ control: LAYER_NAME, tool: "move" });
    this.#tool?.take?.(ids);
  }

  get #middleOfScreen(): Point {
    const { x, y } = canvas.canvasCoordinatesFromClient({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    return { x: x - this.#origin.x, y: y - this.#origin.y };
  }

  /** Switch between selecting paint and selecting whole strokes. */
  setWhole(whole: boolean): void {
    this.cancel();
    options.whole = whole;
  }

  /** Put stamps down one by one or scatter them. What is in hand already is what you want to scatter. */
  setStamping(how: ToolOptions["stamping"]): void {
    if (options.stamping === how) return;
    this.cancel();
    const { stamp, mix } = options;
    options.stamping = how;
    if (how === "scatter" && stamp && !(stamp in mix)) options.mix = { [stamp]: 1 };
    this.onToolChange();
  }

  /* ----------------------------------------- Stencil ----------------------------------------- */

  /** Painting only has an effect inside this. */
  #stencil: Point[] | null = null;
  #lastTool: ToolName = "brush";

  #limit(outline: Point[] | null): void {
    this.#stencil = outline;
    view.stencil = !!outline;
    this.items.limit(outline);
  }

  /** Use the selection as a stencil and go on painting, or stop doing that. False if nothing is selected. */
  toggleStencil(): boolean {
    if (this.busy) return true;
    if (this.#stencil) {
      const outline = this.#stencil;
      this.#limit(null);
      this.#lost = { latest: this.#store?.latest, again: () => this.#limit(outline) };
      return true;
    }
    const outline = view.tool === "move" ? this.#tool?.outline : null;
    if (!outline) return false;
    // Selecting may have switched to the layer with the floor, but painting goes on where it was.
    this.items.goBack();
    void ui.controls.activate({ control: LAYER_NAME, tool: this.#lastTool }).then(() => this.#limit(outline));
    return true;
  }

  selectAll(): boolean {
    if (this.busy) return true;
    if (view.tool === "move") return this.#tool?.selectAll?.() ?? false;
    // As in Photoshop, this works with any tool in hand.
    void ui.controls.activate({ control: LAYER_NAME, tool: "move" }).then(() => this.#tool?.selectAll?.());
    return true;
  }

  /** Stop what is being done, or else let go of the selection. */
  escape(): boolean {
    if (view.sampling) {
      this.startSampling();
      return true;
    }
    if (!this.busy && view.tool === "stamp" && !scattering() && options.stamp) {
      // Put the stamp away, as it would otherwise hang from the pointer until another tool is chosen.
      options.stamp = null;
      this.stamp.hide();
      return true;
    }
    if (!this.busy && this.#stencil && isLimited()) return this.toggleStencil();
    if (!this.busy && !this.#tool?.selected) return false;
    const before = this.busy ? null : this.#remembered();
    this.cancel();
    this.#forgetOrKeep(before);
    return true;
  }

  stepBack(): boolean {
    return this.#tool?.stepBack?.() ?? false;
  }

  showPanel(): void {
    this.#panel ??= new PainterPanel(this);
    void this.#panel.render({ force: true });
  }

  /* -------------------------------------- Pointer input -------------------------------------- */

  down(event: Parameters<Tool["down"]>[0]): void {
    this.#follow(event.points);
    if (this.#samples(event)) return this.#sample(event.points.at(-1)!);
    this.#before = this.#remembered();
    if (__DEV__) {
      const { brush, paint, fill, opacity, soft, smooth, lineWidth, sizes } = options;
      devLog.begin(view.tool, { brush, paint, fill, opacity, soft, smooth, lineWidth, size: sizes[sizeKey()], zoom: Math.round(this.zoom * 100) / 100 });
    }
    this.#tool?.down(event);
  }

  drag(event: Parameters<Tool["down"]>[0]): void {
    this.#follow(event.points);
    timed("input", () => this.#tool?.drag(event));
  }

  hover(event: Parameters<Tool["down"]>[0]): void {
    this.#follow(event.points);
    if (this.#samples(event)) {
      this.items.hover(null);
      return this.setCursor(PIPETTE);
    }
    if (isFreehand() || view.tool === "text") this.setCursor(this.#plainCursor);
    this.#tool?.hover?.(event);
  }

  up(event: Parameters<Tool["down"]>[0]): void {
    timed("commit", () => this.#tool?.up(event));
    devLog.end();
    this.#forgetOrKeep(this.#before);
    this.#before = null;
  }

  cancel(): void {
    for (const tool of [...Object.values(this.#tools), this.#strokes, this.#scatter]) tool.cancel();
  }

  /* ------------------------------------- Selections that are gone ------------------------------------- */

  /** A selection given up by mistake. Ctrl+Z brings it back, as long as nothing else was done since. */
  #lost: { latest: object | undefined; again: () => void } | null = null;
  #before: Remembered | null = null;

  #remembered(): Remembered | null {
    const tool = this.#tool;
    return tool?.selection ? { latest: this.#store?.latest, tool, selection: tool.selection } : null;
  }

  #forgetOrKeep(before: Remembered | null): void {
    const { tool, selection, latest } = before ?? {};
    // If it was moved or changed, then undoing that is what brings it back.
    if (!tool || !selection || tool !== this.#tool || latest !== this.#store?.latest || tool.selection === selection) return;
    this.#lost = { latest, again: () => tool === this.#tool && tool.reselect?.(selection) };
  }

  #reselect(): boolean {
    const lost = this.#lost;
    this.#lost = null;
    if (!lost || lost.latest !== this.#store?.latest) return false;
    lost.again();
    return true;
  }

  /** Stop what is being drawn, but keep a selection. */
  cancelStroke(): void {
    if (this.busy) this.cancel();
  }

  leave(): void {
    this.items.hover(null);
    this.#tool?.leave?.();
    this.#pointerAt = null;
    this.#drawCursor();
  }

  resize(direction: number): void {
    // With things selected, the same keys and wheel turn them instead.
    if (!this.#tool?.turn?.(direction)) {
      stepSize(direction);
      // Stamps and corridors are under the pointer already.
      if (!this.#pointerAt || (view.tool !== "stamp" && view.tool !== "dungeon")) this.preview(true, "dab", this.#pointerAt ?? undefined);
    }
    this.#drawCursor();
  }

  /* ---------------------------------------- Eyedropper ---------------------------------------- */

  /** The next click picks up a paint instead of drawing. */
  startSampling(): void {
    this.cancelStroke();
    view.sampling = !view.sampling;
    this.setCursor(view.sampling ? PIPETTE : this.#plainCursor);
    this.#drawCursor();
  }

  /** As in Photoshop, holding Alt turns the brush into an eyedropper. */
  #samples({ alt }: { alt: boolean }): boolean {
    return !this.busy && (view.sampling || (alt && (view.tool === "brush" || !!naturalStamp())));
  }

  #sample(at: Point): void {
    view.sampling = false;
    this.setCursor(this.#plainCursor);
    const paint = this.items.sample(at, 4 / this.zoom) ?? this.#mapColor(at);
    if (paint) this.usePaint(paint);
    else ui.notifications.warn(t("Warn.NoPaint"));
    this.#drawCursor();
  }

  /** Paint with this from now on, or if something is selected, paint that. */
  usePaint(paint: Paint): void {
    const image = paint.startsWith("img:") ? paint.slice(4) : null;
    if (image && !options.images.includes(image)) options.images.push(image);
    if (view.tool === "move" && this.#tool?.recolor?.(view.look?.fillable ? view.well : "line", paint)) return;
    if (view.tool === "eraser") void ui.controls.activate({ control: LAYER_NAME, tool: "brush" });
    const shape = view.tool === "rect" || view.tool === "ellipse" || view.tool === "polygon" || view.tool === "free" || view.tool === "dungeon";
    if (view.tool === "text") options.textPaint = paint;
    else if (view.tool === "fill" || (shape && view.well === "fill")) Object.assign(options, { fill: paint, fillOn: true });
    else if (naturalStamp()) options.nature[naturalStamp()!] = paint;
    else Object.assign(options, { paint, ...(shape && { lineOn: true }) });
  }

  recolor(well: Well, paint: Paint | null): void {
    this.#tool?.recolor?.(well, paint);
  }

  /** The color of the scene's background image at a point, or of the scene where it has none. */
  #mapColor({ x, y }: Point): Paint | null {
    const { width, height } = canvas.dimensions!.sceneRect;
    if (x < 0 || y < 0 || x >= width || y >= height) return null;
    const plain = canvas.scene!.backgroundColor;
    const fallback = plain ? foundry.utils.Color.from(plain).css.slice(0, 7) : null;
    try {
      const source = canvas.primary!.backgroundSource as HTMLImageElement | HTMLVideoElement | null;
      if (!source) return fallback;
      const size = source instanceof HTMLVideoElement ? [source.videoWidth, source.videoHeight] : [source.naturalWidth || source.width, source.naturalHeight || source.height];
      const ctx = scratchContext(1, 1);
      // A few pixels together, or a speck in the picture could give a surprising color.
      ctx.drawImage(source, (x / width) * size[0]! - 1, (y / height) * size[1]! - 1, 3, 3, 0, 0, 1, 1);
      const [red, green, blue, alpha] = ctx.getImageData(0, 0, 1, 1).data;
      return alpha! < 128 ? fallback : hexOf(red!, green!, blue!);
    } catch {
      // Images from other websites can't be read.
      return fallback;
    }
  }

  /**
   * Show what the tool would do in the middle of the screen, or under the pointer, when something about it changes.
   * @param done  Nothing is held any more, so it can disappear soon.
   */
  preview(done: boolean, kind: PreviewKind = "dab", at?: Point): void {
    if (!this.#active || !this.#store || this.busy || view.sampling) return;
    this.#previewer.show(kind, done, at);
    this.#drawCursor();
  }

  /** Another color, texture, brush or font was chosen. On the map, the next stroke will show it. */
  previewChoice(): void {
    if (!this.#pointerAt) this.preview(true, "stroke");
  }

  #endPreview(): void {
    if (!this.#previewer.at) return;
    this.#previewer.hide();
    this.#drawCursor();
  }

  #follow(points: Point[]): void {
    this.#endPreview();
    this.#pointerAt = points.at(-1)!;
    this.#drawCursor();
  }

  /** A ring the size of the brush, or around where stamps land: dark and light, so it shows on any map. */
  #drawCursor(): void {
    if (!this.#cursor || this.#cursor.destroyed) return;
    this.#cursor.clear();
    const at = this.#pointerAt ?? this.#previewer.at;
    if (!at || !(isFreehand() || scattering()) || view.sampling) return;
    // Around a sample stroke it would only be in the way.
    if (this.#previewer.at && this.#previewer.kind !== "dab" && !scattering()) return;
    const pixel = 1 / this.zoom;
    const radius = Math.max((scattering() ? this.stamp.across : options.sizes[sizeKey()]) / 2, 1.5 * pixel);
    this.#cursor.position.set(at.x + this.#origin.x, at.y + this.#origin.y);
    this.#cursor.lineStyle(pixel, 0x000000, 0.7).drawCircle(0, 0, radius + pixel);
    this.#cursor.lineStyle(pixel, 0xffffff, 0.9).drawCircle(0, 0, radius);
  }

  /* ------------------------------------------ Easel ------------------------------------------ */

  get zoom(): number {
    return canvas.stage!.scale.x;
  }

  get map(): Rect {
    const { width: w, height: h } = canvas.dimensions!.sceneRect;
    return { x: 0, y: 0, w, h };
  }

  begin(erasing: boolean): boolean {
    const store = this.#store;
    if (!store) return false;
    // Walls can be erased where nothing is painted yet.
    if (!view.selected && erasing && !options.walls) return false;
    const meta = this.target();
    if (!meta) return false;
    const id = view.selected!;
    const broadcast = (op: Op) => {
      if (!meta.gm) sendLive({ scene: store.scene.id!, layer: id, id: draft.id, op });
    };
    const draft = new Draft(id, this.#views.get(id)!.surface, broadcast);
    this.#draft = draft;
    return true;
  }

  target(): LayerMeta | null {
    // The first stroke on a fresh scene shouldn't need any setting up.
    if (!view.selected) this.#addLayer(false);
    return this.editable();
  }

  editable(): LayerMeta | null {
    const meta = view.selected ? this.#store?.doc.layers[view.selected] : undefined;
    if (!meta) return null;
    if (!meta.locked && meta.visible) return meta;
    ui.notifications.warn(t(meta.locked ? "Warn.Locked" : "Warn.Hidden", { name: meta.name }));
    return null;
  }

  show(op: OpDraft, points: Point[], dirty?: Rect): void {
    this.#draft?.show(this.#stencil ? { ...op, cuts: [frameOf(this.#stencil)] } : op, points, dirty);
    if (isEraser(op) && options.walls) this.#cutting ||= requestAnimationFrame(() => this.#showCut(op, points));
  }

  #cutting = 0;

  /** Show the walls with a gap where the eraser goes. */
  #showCut(op: OpDraft, points: Point[]): void {
    this.#cutting = 0;
    if (!this.#draft) return;
    const cut = this.#cutBy(op, points);
    this.walls.preview(cut && { before: cut.before, after: cut.left });
  }

  #cutBy(op: OpDraft, points: Point[]): CutWalls | null {
    if (op.k !== "stroke" || !options.walls || !this.#store) return null;
    const lines = this.#stencil ? runsInside(points, this.#stencil, 4) : [points];
    const cut = cutWalls(this.#store.docs.walls.values(), lines.map((line) => ({ line, reach: op.size / 2 })), () => foundry.utils.randomID());
    return cut.before.length ? cut : null;
  }

  commit(draftOp: OpDraft, points: Point[], walls: Wall[] = []): void {
    const [draft, store] = [this.#draft, this.#store];
    this.#draft = null;
    if (!draft || !store) return;
    draft.stop();
    cancelLive();
    const whole = { ...draftOp, t: store.clock(draft.layer)(), pts: encodePoints(points) } as Op;
    const op = this.#stencil ? confine(whole, this.#stencil) : whole;
    if (!op) {
      // All of it was outside the area.
      this.#draft = draft;
      return this.discard();
    }
    if (isEraser(draftOp)) return this.#commitErasing(draft, store, op, this.#cutBy(draftOp, points));
    const segments = options.walls && op.k === "shape" ? wallsAlongLines([prepareOp(draft.id, op)], ALL_PAINTED, this.#wallTolerance) : [];
    const own = this.#stencil ? walls.filter(({ c }) => inPolygon({ x: (c[0] + c[2]) / 2, y: (c[1] + c[3]) / 2 }, this.#stencil!)) : walls;
    const after = [...newWalls(segments, store.docs.walls.values()), ...own];
    store.commit([setOp(draft.layer, draft.id, op)], after.length ? [{ type: "Wall", before: [], after }] : []);
  }

  /** Save an eraser stroke, or rather what is left to save once everything it erased completely is gone. */
  #commitErasing({ layer, id, surface }: Draft, store: PaintStore, op: Op, cut: CutWalls | null): void {
    const eraser = prepareOp(id, op);
    const tidied = tidy(surface.ops, eraser);
    // On a layer that repeats, it may be the other end of the map where it erases something.
    const repeats = typeof store.doc.layers[layer]?.repeat === "number";
    const needed = tidied.needed || (repeats && surface.withCopies(eraser).some((copy) => surface.ops.some((o) => !isErase(o.op) && mayErase(copy, o))));
    if (repeats) tidied.gone = tidied.gone.filter((other) => !isErase(store.doc.ops[layer]?.[other] ?? op));
    // Rubbing on empty paper isn't worth an undo step, even if some old stroke could go on that occasion.
    const { ops } = store.doc;
    const gone = needed || tidied.gone.some((other) => !isErase(ops[layer]![other]!)) ? tidied.gone : [];
    const patches = gone.map((other): Patch => ({ path: ["ops", layer, other], value: DELETE }));
    if (needed) patches.push(setOp(layer, id, op));
    // The picture of the stroke goes when the stroke is saved. If it isn't, that has to be done here, and for
    // the players a moment later, or they would see the erased things again until the change arrives.
    else {
      surface.setLive(id, null);
      const scene = store.scene.id!;
      window.setTimeout(() => sendLive({ scene, layer, id, op: null }), 500);
    }
    if (patches.length || cut) store.commit(patches, cut ? [{ type: "Wall", before: cut.before, after: cut.left }] : []);
    this.walls.preview(null);
  }

  discard(): void {
    const draft = this.#draft;
    this.#draft = null;
    this.walls.preview(null);
    if (!draft) return;
    draft.discard();
    cancelLive();
    sendLive({ scene: this.#store!.scene.id!, layer: draft.layer, id: draft.id, op: null });
  }

  snap(point: Point, halves = false): Point {
    const origin = this.#origin;
    // For halves, the same places Foundry snaps its own tiles to.
    const { VERTEX, CENTER, CORNER, SIDE_MIDPOINT } = CONST.GRID_SNAPPING_MODES;
    const { x, y } = canvas.grid!.getSnappedPoint(
      { x: point.x + origin.x, y: point.y + origin.y },
      { mode: halves ? VERTEX | CENTER | CORNER | SIDE_MIDPOINT : VERTEX, resolution: 1 },
    );
    return { x: x - origin.x, y: y - origin.y };
  }

  magnet(point: Point): Point {
    if (!options.snap) return point;
    const near = this.snap(point);
    const pick = (free: number, snapped: number) => (Math.abs(snapped - free) * this.zoom <= MAGNET ? snapped : free);
    return { x: pick(point.x, near.x), y: pick(point.y, near.y) };
  }

  measure(size: { width: number; height?: number } | { angle: number } | null, at?: Point): void {
    const label = this.#label;
    if (!label) return;
    label.visible = !!size;
    if (!size || !at) return;
    const units = (px: number) => Math.round((px / canvas.dimensions!.distancePixels) * 10) / 10;
    if ("angle" in size) {
      label.text = `${((Math.round((size.angle * 180) / Math.PI) % 360) + 360) % 360}°`;
    } else {
      const text = [size.width, size.height].filter((v) => v !== undefined).map(units).join(" × ");
      label.text = `${text} ${canvas.scene!.grid.units ?? ""}`.trim();
    }
    label.scale.set(0.55 / this.zoom);
    label.position.set(at.x + this.#origin.x + 14 / this.zoom, at.y + this.#origin.y - 10 / this.zoom);
  }

  /** Close enough to follow a curve, coarse enough not to make a hundred walls out of it. */
  get #wallTolerance(): number {
    return canvas.dimensions!.size / 16;
  }

  #stamps: { id: string; mix: Piece[] } | null = null;

  /** A stroke in progress from another GM. */
  receive(message: LiveMessage): void {
    if (canvas.scene?.id !== message.scene || !this.#store) return;
    if ("ground" in message) return this.traveling.receive(message.ground);
    const { scene, layer, id, op } = message;
    const surface = this.#views.get(layer)?.surface;
    if (!surface) return;
    clearTimeout(this.#expiry.get(id));
    this.#expiry.delete(id);
    if (this.#store.doc.ops[layer]?.[id]) return; // Already saved, so this message is late.
    // The stamps of a scatter stroke come only with its first message.
    if (op && isScatter(op)) {
      if (op.mix.length) this.#stamps = { id, mix: op.mix };
      else if (this.#stamps?.id === id) op.mix = this.#stamps.mix;
    }
    surface.setLive(id, op && prepareOp(id, op, undefined, false));
    if (op) this.#expiry.set(id, window.setTimeout(() => this.receive({ scene, layer, id, op: null }), LIVE_TIMEOUT));
  }

  /* ------------------------------------- Layers, for the panel ------------------------------------- */

  /** In the middle of a polygon, undo takes back the last corner. */
  undo(): void {
    // Steps that are still gliding are done first, so that they can be taken back.
    if (!this.busy) this.traveling.finish();
    if (!this.busy) return void (this.#reselect() || this.#store?.undo());
    if (!this.stepBack()) this.cancel();
  }

  redo(): void {
    if (this.busy) return;
    this.traveling.finish();
    this.#store?.redo();
  }

  select(id: string): void {
    this.cancel();
    view.selected = id;
  }

  addLayer(): void {
    this.cancel();
    this.#addLayer(true);
  }

  #addLayer(undoable: boolean): void {
    const store = this.#store;
    if (!store) return;
    const { layers } = store.doc;
    const id = foundry.utils.randomID();
    const above = view.selected ? layers[view.selected] : undefined;
    const slot = above?.slot ?? "tiles";
    const names = new Set(Object.values(layers).map((l) => l.name));
    let n = Object.keys(layers).length + 1;
    while (names.has(t("Layer.Name", { n: String(n) }))) n++;
    const meta: LayerMeta = {
      name: t("Layer.Name", { n: String(n) }), slot, sort: topSort(layers, slot),
      opacity: 1, visible: true, gm: false, locked: false,
    };
    const patches = [setLayer(id, meta)];
    if (above) {
      // Like Photoshop, put it right on top of the selected one.
      const trial = { layers: { ...layers }, ops: {} };
      applyPatches(trial, patches);
      patches.push(...moveLayer(trial.layers, id, view.selected!, "above"));
    }
    view.selected = id;
    if (undoable) store.commit(patches);
    else store.adjust(patches);
  }

  /** Like Photoshop, the copy lies right on top and is selected. Walls don't belong to a layer, so they aren't doubled. */
  duplicateLayer(id: string): void {
    this.#change((layers) => {
      const { ops } = this.#store!.doc;
      const copy = foundry.utils.randomID();
      const names = new Set(Object.values(layers).map((l) => l.name));
      let name = t("Layer.Copy", { name: layers[id]!.name });
      for (let n = 2; names.has(name); n++) name = `${t("Layer.Copy", { name: layers[id]!.name })} ${n}`;
      const meta: LayerMeta = { ...layers[id]!, name, sort: topSort(layers, layers[id]!.slot) };
      const trial = { ...layers, [copy]: meta };
      view.selected = copy;
      return [
        setLayer(copy, meta), ...moveLayer(trial, copy, id, "above"),
        // As a whole, so that undo leaves nothing behind.
        { path: ["ops", copy], value: Object.fromEntries(Object.values(ops[id] ?? {}).map((op) => [foundry.utils.randomID(), op])) },
      ];
    });
  }

  /** Put a layer onto the one below it. */
  async mergeLayer(id: string): Promise<void> {
    this.cancel();
    const store = this.#store;
    const at = view.stack.findIndex((row) => row.id === id);
    const [upper, lower] = [view.stack[at], view.stack[at + 1]];
    if (!store || this.#flattening || upper?.kind !== "paint" || lower?.kind !== "paint") return;
    for (const { meta } of [upper, lower]) {
      if (meta.locked || !meta.visible) return void ui.notifications.warn(t(meta.locked ? "Warn.Locked" : "Warn.Hidden", { name: meta.name }));
    }
    // Otherwise players would suddenly see what is only for the GM, or no longer see what they could.
    if (upper.meta.gm !== lower.meta.gm) return void ui.notifications.warn(t("Warn.MergeGM"));
    this.#flattening = true;
    try {
      await mergeLayers(store, id, lower.id, (layer) => this.#views.get(layer)!.surface, this.#box!);
    } finally {
      this.#flattening = false;
    }
  }

  /** Change a layer's settings. Showing, hiding and fading aren't undo steps, just as in Photoshop. */
  setLayer<K extends keyof LayerMeta>(id: string, field: K, value: LayerMeta[K]): void {
    this.cancel();
    const patches = [setField(id, field, value)];
    if (field === "name" || field === "color") this.#store?.commit(patches);
    else this.#store?.adjust(patches);
  }

  moveLayer(id: string, target: string, side: "above" | "below"): void {
    this.#change((layers) => moveLayer(layers, id, target, side));
  }

  nudgeLayer(id: string, direction: "up" | "down"): void {
    this.#change((layers) => nudgeLayer(layers, id, direction));
  }

  clearLayer(id: string): void {
    this.#withWalls(id, () => this.#change(() => (this.#views.get(id)?.surface.ops.length ? [dropOps(id)] : [])));
  }

  deleteLayer(id: string): void {
    this.#withWalls(id, () => this.#change(() => dropLayer(id)));
  }

  /** Walls don't belong to a layer, so they stay when it goes. That is easy to forget, so point them out. */
  #withWalls(id: string, remove: () => void): void {
    const store = this.#store;
    const zones = this.#views.get(id)?.surface.ops.flatMap((item) => zonesOf(item, this.#wallTolerance + 2)) ?? [];
    const walls = store ? wallsOn(store.docs.walls.values(), zones) : [];
    remove();
    if (walls.length) this.offer("layer", walls.length, () => store!.amend([{ type: "Wall", before: walls, after: [] }]));
  }

  #change(plan: (layers: Record<string, LayerMeta>) => ReturnType<typeof moveLayer>): void {
    this.cancel();
    const patches = this.#store ? plan(this.#store.doc.layers) : [];
    if (patches.length) this.#store!.commit(patches);
  }

  async toTile(id: string): Promise<void> {
    this.cancel();
    await layerToTile(this.#store!, id, this.#views.get(id)!.surface);
  }

  /** An actor was dropped on the map. False if that has nothing to do with what is selected. */
  dropActor(data: { type?: string; x: number; y: number }, event: DragEvent): boolean {
    if (data.type !== "Actor" || view.tool !== "move" || this.busy) return false;
    if (!this.#tool?.covers?.({ x: data.x - this.#origin.x, y: data.y - this.#origin.y })) return false;
    void this.#toToken(data, { hide: event.altKey, snap: options.snap && !event.shiftKey });
    return true;
  }

  async #toToken(data: object, { hide, snap }: { hide: boolean; snap: boolean }): Promise<void> {
    const store = this.#store!;
    const layer = store.doc.layers[view.selected ?? ""];
    const tool = this.#tool!;
    const before = tool.clip?.();
    if (!layer || !before?.ops.length || this.#flattening || !this.items.editable()) return;
    this.#flattening = true;
    try {
      const actor = await droppedActor(data);
      if (!actor) return void ui.notifications.warn(t("Warn.NoActor"));
      const portrait = await portraitOf(before, layer.opacity, actor.name, this.#box!);
      if (!portrait) return;
      const token = await tokenOf(actor, portrait, { hidden: hide || layer.gm || !layer.visible, snap });
      // All this takes a moment, in which the drawing or the selection may have changed.
      const isSame = tool === this.#tool && store === this.#store && JSON.stringify(tool.clip?.()) === JSON.stringify(before);
      if (!isSame) return void ui.notifications.warn(t("Warn.Changed"));
      tool.remove?.([{ type: "Token", before: [], after: [token] }]);
      await store.docs.settled;
      if (store.scene.tokens.has(token._id)) ui.notifications.info(t("Done.Token", { name: String(token.name) }));
    } catch (error) {
      console.error(`${MODULE_ID} | Making a token failed`, error);
      ui.notifications.error(t("Error.Token"));
    } finally {
      this.#flattening = false;
    }
  }

  /** Show where actors are, for those who look for a button to make a token. */
  showActors(): void {
    (ui.actors as unknown as { activate(): void }).activate();
    ui.notifications.info(t("Done.DropActor"));
  }

  async flatten(id: string): Promise<void> {
    this.cancel();
    if (this.#flattening) return;
    this.#flattening = true;
    try {
      await flattenLayer(this.#store!, id, this.#views.get(id)!.surface, this.#box!);
    } finally {
      this.#flattening = false;
    }
  }

  #flattening = false;

  async toWalls(id: string, how: "lines" | "outline"): Promise<void> {
    this.cancel();
    await layerToWalls(this.#store!, this.#views.get(id)!.surface, how, this.#wallTolerance);
    // Show what came of it.
    this.setWalls(true);
  }
}

function urlFor(paint: Paint): string {
  const value = paint.slice(4);
  if (/^(https?|data|blob):/.test(value)) return value;
  return foundry.utils.getRoute(paint.startsWith("mat:") ? `modules/${MODULE_ID}/materials/${value}.webp` : value);
}

/** Would flattening be worth it? That is the case from about 300 KB, or some 1,000 strokes. */
function isHeavy(ops: Op[]): boolean {
  const size = (list: Op[]): number => list.reduce((sum, op) => sum + op.pts.length + 180 + (op.cuts?.length ? size(op.cuts) : 0), 0);
  return size(ops) > 300_000;
}

/** Sharp when zoomed in on a normal map, and still sane on a huge one. */
function resolution(): number {
  const setting = Number(game.settings.get(MODULE_ID, "resolution"));
  if (setting) return setting;
  const { width, height } = canvas.dimensions!.sceneRect;
  return Math.min(2, Math.max(0.5, Math.sqrt(24e6 / (width * height))));
}

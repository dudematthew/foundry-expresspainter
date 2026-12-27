import { between, isNear, matrixOf, NOWHERE, periodOf, travelled, type Trip } from "../core/ground";
import { setField, setPlace } from "../core/patch";
import { apply } from "../core/placement";
import type { Point } from "../core/types";
import { moveWall, wallsOn, zonesOf, type Wall } from "../core/wallcut";
import type { Traveling } from "../tools/tool";
import { options, view } from "../ui/state.svelte";
import type { ArrangerHost } from "./arranger";
import { t } from "./constants";
import { sendLive, type Ground } from "./live";
import type { DocChange } from "./scene-docs";

/** Presses of a key within this time are one trip. */
const PAUSE = 350;
/** How much of the way that is left is covered in each frame. */
const EASE = 0.25;
/** Another GM's trip ends if nothing is heard of it for this long. */
const TIMEOUT = 15000;
const ORANGE = 0xffa726;

interface Journey {
  layers: string[];
  /** Where it goes, and how far it has come. They only differ while it glides. */
  goal: Trip;
  at: Trip;
  tokens: string[];
}

/** Moves the ground: every layer that isn't locked, for all to see. */
export class Traveler implements Traveling {
  /** What we move, and what another GM moves. */
  #own: (Journey & { walls: Wall[]; pressed: boolean }) | null = null;
  #other: Journey | null = null;
  #frame = 0;
  #timer = 0;
  #expiry = 0;
  #rings: PIXI.Graphics | null = null;
  /** Tokens that stand on the ground. All others stay where they are. */
  readonly #grounded = new Set<string>();
  #hovered: string | null = null;

  constructor(private readonly host: ArrangerHost) {}

  open(overlay: PIXI.Container): void {
    this.#rings = overlay.addChild(new PIXI.Graphics());
    this.#grounded.clear();
  }

  close(): void {
    this.#stop();
    clearTimeout(this.#expiry);
    this.#own = this.#other = this.#rings = this.#hovered = null;
  }

  get busy(): boolean {
    return !!this.#own;
  }

  /* ---------------------------------------- Tokens ---------------------------------------- */

  tokenAt({ x, y }: Point): string | null {
    const { sceneX, sceneY } = canvas.dimensions!;
    const hit = tokens().filter(({ bounds }) => bounds.contains(x + sceneX, y + sceneY));
    return hit.sort((a, b) => (b.document.sort ?? 0) - (a.document.sort ?? 0))[0]?.id ?? null;
  }

  toggleToken(id: string): void {
    if (!this.#grounded.delete(id)) this.#grounded.add(id);
    this.redraw();
  }

  hover(id: string | null): void {
    if (id === this.#hovered) return;
    this.#hovered = id;
    this.redraw();
  }

  /** Rings around the tokens that go along, as long as the tool is in hand. */
  redraw(): void {
    const rings = this.#rings;
    if (!rings || rings.destroyed) return;
    rings.clear();
    if (view.tool !== "travel" || !this.host.active) return;
    const pixel = 1 / this.host.zoom;
    for (const { id, bounds: { x, y, width, height } } of tokens()) {
      const goes = this.#grounded.has(id);
      if (!goes && id !== this.#hovered) continue;
      const radius = Math.max(width, height) / 2 + 4 * pixel;
      const alpha = goes ? 1 : 0.5;
      rings.lineStyle(5 * pixel, 0x000000, 0.6 * alpha).drawCircle(x + width / 2, y + height / 2, radius);
      rings.lineStyle(3 * pixel, goes ? ORANGE : 0xffffff, alpha).drawCircle(x + width / 2, y + height / 2, radius);
    }
  }

  /* ---------------------------------------- Moving ---------------------------------------- */

  begin(): boolean {
    this.finish();
    return this.#start(false);
  }

  #start(pressed: boolean): boolean {
    const { store } = this.host;
    if (!store) return false;
    const all = Object.entries(store.doc.layers);
    const layers = all.filter(([, meta]) => !meta.locked).map(([id]) => id);
    if (!layers.some((id) => Object.keys(store.doc.ops[id] ?? {}).length)) {
      ui.notifications.warn(t("Warn.NoGround"));
      return false;
    }
    const there = new Set(tokens().map(({ id }) => id));
    // A wall goes with the paint it stands on, unless that is the paint of something that stays.
    const zones = (ids: string[]) => ids.flatMap((id) => this.host.prepared(id).flatMap((item) => zonesOf(item, canvas.dimensions!.size / 16 + 2)));
    const still = new Set(wallsOn(store.docs.walls.values(), zones(all.filter(([, meta]) => meta.locked).map(([id]) => id))).map(({ _id }) => _id));
    const walls = wallsOn(store.docs.walls.values(), zones(layers)).filter(({ _id }) => !still.has(_id));
    this.#own = { layers, goal: NOWHERE, at: NOWHERE, walls, pressed, tokens: [...this.#grounded].filter((id) => there.has(id)) };
    return true;
  }

  move(by: Point): void {
    if (!this.#own) return;
    this.#own.goal = this.#own.at = { ...NOWHERE, ...by };
    this.#show(this.#own);
    this.#tell();
  }

  /** One step with a key or the wheel. Several in a row are one trip, and it glides all the way. */
  step(change: (goal: Trip) => Trip): void {
    if (this.#own && !this.#own.pressed) return;
    if (!this.#own && !this.#start(true)) return;
    this.#own!.goal = change(this.#own!.goal);
    this.#tell();
    this.#glide();
    clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => this.finish(), PAUSE);
  }

  turn(angle: number, pivot: Point): void {
    // Turning around another point is another trip.
    if (this.#own?.pressed && this.#own.goal.angle && Math.hypot(this.#own.goal.pivot.x - pivot.x, this.#own.goal.pivot.y - pivot.y) > 1) this.finish();
    if (this.#own?.pressed && !this.#own.goal.angle && (this.#own.goal.x || this.#own.goal.y)) this.finish();
    this.step((goal) => ({ ...goal, angle: goal.angle + angle, pivot: goal.angle ? goal.pivot : pivot }));
  }

  /** Keep it where it is going. */
  finish(): void {
    clearTimeout(this.#timer);
    const own = this.#own;
    const { store } = this.host;
    if (!own || !store) return;
    this.#own = null;
    this.#stop();
    const { goal, layers, walls } = own;
    if (isNear(goal, NOWHERE)) return this.#give(own);
    // The last message may have been left out, as there are only so many in a second.
    this.#say({ ...this.#messageOf(own), final: true });

    const { layers: metas, ops } = store.doc;
    const { map } = this.host;
    const patches = layers.flatMap((layer) => {
      const repeat = metas[layer]?.repeat;
      const period = typeof repeat === "number" ? periodOf(map, repeat + goal.angle) : null;
      const places = this.host.prepared(layer).flatMap((item) => (ops[layer]?.[item.id] ? setPlace(layer, item.id, travelled(item, goal, map, period)) : []));
      return typeof repeat === "number" && goal.angle ? [...places, setField(layer, "repeat", (repeat + goal.angle) % (Math.PI * 2))] : places;
    });
    const matrix = matrixOf(goal);
    const change: DocChange[] = walls.length ? [{ type: "Wall", before: walls, after: walls.map((wall) => moveWall(wall, matrix)) }] : [];
    const docs = [...(options.walls ? change : []), ...this.#tokensMoved(own)];
    for (const layer of layers) this.host.viewOf(layer)?.land();
    this.host.walls.preview(null);
    store.commit(patches, docs);
    if (!options.walls && walls.length) this.host.offer("move", walls.length, () => store.amend(change));
    this.redraw();
  }

  discard(): void {
    clearTimeout(this.#timer);
    const own = this.#own;
    if (!own) return;
    this.#own = null;
    this.#stop();
    this.#say({ ...this.#messageOf(own), trip: null });
    this.#give(own);
  }

  /** Everything back to where it was. */
  #give({ layers, tokens: ids }: Journey): void {
    for (const layer of layers) this.host.viewOf(layer)?.land();
    this.host.walls.preview(null);
    for (const token of tokens()) if (ids.includes(token.id)) token.stopAnimation();
    this.host.redraw();
    this.redraw();
  }

  #tokensMoved({ goal, tokens: ids }: Journey): DocChange[] {
    const moved = tokens().filter(({ id }) => ids.includes(id)).map((token) => {
      const { x, y, rotation } = token.document._source;
      return { before: { _id: token.id, x, y, rotation }, after: { _id: token.id, ...placeOf(token, goal) } };
    });
    return moved.length ? [{ type: "Token", before: moved.map(({ before }) => before), after: moved.map(({ after }) => after) }] : [];
  }

  /* ---------------------------------------- Showing ---------------------------------------- */

  #show({ layers, at, tokens: ids }: Journey, own = true): void {
    const matrix = matrixOf(at);
    for (const layer of layers) this.host.viewOf(layer)?.scroll(matrix);
    for (const token of tokens()) if (ids.includes(token.id)) void token.animate(placeOf(token, at), { duration: 0, name: `express-painter ${token.id}` });
    if (!own) return;
    const { walls } = this.#own!;
    if (options.walls && walls.length) this.host.walls.carry({ before: walls, after: [] }, walls, matrix);
    this.redraw();
  }

  #glide(): void {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      let going = false;
      for (const journey of [this.#own, this.#other]) {
        if (!journey || journey.at === journey.goal) continue;
        journey.at = isNear(journey.at, journey.goal) ? journey.goal : between(journey.at, journey.goal, EASE);
        this.#show(journey, journey === this.#own);
        going ||= journey.at !== journey.goal;
      }
      if (going) this.#glide();
    });
  }

  #stop(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  /* ---------------------------------------- Other clients ---------------------------------------- */

  #tell(): void {
    this.#say(this.#messageOf(this.#own!));
  }

  #say(ground: Ground): void {
    sendLive({ scene: this.host.store!.scene.id!, ground });
  }

  /** Nothing about layers that players don't know of. */
  #messageOf({ layers, goal, tokens: ids }: Journey): Ground {
    const metas = this.host.store!.doc.layers;
    return { layers: layers.filter((id) => metas[id] && !metas[id].gm), trip: goal, tokens: ids };
  }

  /** Another GM moves the ground. */
  receive({ layers, trip, tokens: ids }: Ground): void {
    clearTimeout(this.#expiry);
    if (!trip) return this.settle();
    // Our own trip will be put on top once it is saved.
    if (this.#own) return;
    this.#other = { layers, goal: trip, at: this.#other?.at ?? { ...NOWHERE, pivot: trip.pivot }, tokens: ids };
    this.#glide();
    this.#expiry = window.setTimeout(() => this.settle(), TIMEOUT);
  }

  /** The scene is about to be shown as it was saved, which is where all this was going. */
  settle(saved = false): void {
    const other = this.#other;
    if (!other) return;
    this.#other = null;
    clearTimeout(this.#expiry);
    if (!saved) return this.#give(other);
    for (const layer of other.layers) this.host.viewOf(layer)?.land();
  }
}

interface TokenOnMap {
  id: string;
  bounds: PIXI.Rectangle;
  document: { sort: number; lockRotation: boolean; _source: { x: number; y: number; rotation: number } };
  w: number;
  h: number;
  animate(to: object, options: object): Promise<void>;
  stopAnimation(): void;
}

const tokens = (): TokenOnMap[] => (canvas.tokens?.placeables ?? []) as unknown as TokenOnMap[];

/** Where a token on the ground is after a trip. It turns along, unless it was set not to. */
function placeOf({ w, h, document }: TokenOnMap, trip: Trip): { x: number; y: number; rotation: number } {
  const { x, y, rotation } = document._source;
  const { sceneX, sceneY } = canvas.dimensions!;
  const middle = apply(matrixOf(trip), { x: x + w / 2 - sceneX, y: y + h / 2 - sceneY });
  const turned = document.lockRotation ? rotation : (((rotation + (trip.angle * 180) / Math.PI) % 360) + 360) % 360;
  return { x: Math.round(middle.x + sceneX - w / 2), y: Math.round(middle.y + sceneY - h / 2), rotation: Math.round(turned * 100) / 100 };
}

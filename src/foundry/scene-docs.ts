import { following, isPartOf, type Wall } from "../core/wallcut";
import type { Segment } from "../core/walls";
import { MODULE_ID } from "./constants";

type Doc = Record<string, unknown> & { _id: string };

/**
 * A change to Foundry documents, such as walls, that goes together with a change to the paint.
 * What is only in `before` is deleted, what is only in `after` is made, and what is in both is changed.
 * Walls are given as seen from the corner of the scene, like paint. Tiles and tokens are as Foundry has them.
 */
export interface DocChange {
  type: "Tile" | "Token" | "Wall";
  before: Doc[];
  after: Doc[];
}

export const reversed = ({ type, before, after }: DocChange): DocChange => ({ type, before: after, after: before });

/** Two changes, one after the other, as a single one. */
export function together(first: readonly DocChange[], second: readonly DocChange[]): DocChange[] {
  return (["Tile", "Token", "Wall"] as const).flatMap((type) => {
    const start = new Map<string, Doc | undefined>();
    const end = new Map<string, Doc | undefined>();
    for (const change of [...first, ...second]) {
      if (change.type !== type) continue;
      const [before, after] = [byId(change.before), byId(change.after)];
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        if (!start.has(id)) start.set(id, before.get(id));
        end.set(id, after.get(id));
      }
    }
    const there = (docs: Map<string, Doc | undefined>) => [...docs.values()].filter((doc) => !!doc);
    const [before, after] = [there(start), there(end)];
    return before.length || after.length ? [{ type, before, after }] : [];
  });
}

const byId = (docs: readonly Doc[]) => new Map(docs.map((doc) => [doc._id, doc]));

/** Only what a change is about. Someone may have opened a door in the meantime, and that should stay. */
function differences(before: Doc, after: Doc): Doc | null {
  const keys = Object.keys(after).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  return keys.length ? { _id: after._id, ...Object.fromEntries(keys.map((key) => [key, after[key]])) } : null;
}

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What has to change so that something goes from `was` to `doc`. If a wall was edited in the meantime, it isn't where
 * it was any more, and then it makes the same move from where it is now.
 */
function step(now: Doc, was: Doc, doc: Doc): Doc | null {
  const change = differences(was, doc);
  if (change?.c && !isSame(now.c, was.c)) change.c = following(now.c as Segment, was.c as Segment, doc.c as Segment);
  return change;
}

/** Makes changes one after the other, and knows what the scene will be like once they are all done. */
export class SceneDocs {
  #queue: DocChange[] = [];
  #busy = false;
  #walls: ReadonlyMap<string, Wall> | null = null;
  /** The walls look different now. */
  onWalls: () => void = () => {};
  /** Resolves once everything so far is on the server, or has failed. */
  settled: Promise<void> = Promise.resolve();

  constructor(
    private readonly scene: Scene.Implementation,
    /** @param lost  Tiles and tokens that were not made. */
    private readonly onError: (error: unknown, lost: string[]) => void,
  ) {}

  /** All walls of the scene, including changes that are still on their way to the server. */
  get walls(): ReadonlyMap<string, Wall> {
    if (this.#walls) return this.#walls;
    const walls = new Map<string, Doc>();
    for (const wall of this.scene.walls) walls.set(wall.id!, wall.toObject() as unknown as Doc);
    for (const { type, before, after } of this.#queue) {
      if (type !== "Wall") continue;
      const kept = byId(after);
      for (const { _id } of before) if (!kept.has(_id)) walls.delete(_id);
      const old = byId(before);
      for (const doc of after) {
        const now = walls.get(doc._id);
        const was = old.get(doc._id);
        if (now && was) walls.set(doc._id, { ...now, ...step(now, was, doc) });
        else if (!was) walls.set(doc._id, doc);
      }
    }
    return (this.#walls = new Map([...walls].map(([id, doc]) => [id, shifted(doc, -1) as Wall])));
  }

  /** The scene's walls changed, through us or anyone else. */
  refresh(): void {
    this.#walls = null;
    this.onWalls();
  }

  change(changes: readonly DocChange[]): void {
    if (!changes.length) return;
    for (const { type, before, after } of changes) {
      // The scene's place on the canvas can change later, so this is the moment to look.
      const place = (docs: Doc[]) => (type === "Wall" ? docs.map((doc) => shifted(doc, 1)) : docs);
      this.#queue.push({ type, before: place(before), after: place(after) });
    }
    this.refresh();
    if (!this.#busy) this.settled = this.#work();
  }

  async #work(): Promise<void> {
    this.#busy = true;
    let failed: { error: unknown; lost: string[] } | null = null;
    try {
      while (this.#queue.length) {
        // Whatever has piled up since the last trip to the server goes in one, as after a held Ctrl+Z.
        const count = this.#queue.length;
        for (const change of together(this.#queue, [])) await this.#carryOut(change);
        this.#queue.splice(0, count);
        this.#walls = null;
      }
    } catch (error) {
      const made = this.#queue.flatMap(({ type, after }) => (type === "Wall" ? [] : after.map(({ _id }) => [type, _id] as const)));
      failed = { error, lost: made.filter(([type, id]) => !this.#there(type).has(id)).map(([, id]) => id) };
      this.#queue = [];
    } finally {
      this.#busy = false;
      this.refresh();
    }
    if (failed) this.onError(failed.error, failed.lost);
  }

  #there(type: DocChange["type"]): Map<string, { toObject(): Doc }> {
    return this.scene.getEmbeddedCollection(type) as unknown as Map<string, { toObject(): Doc }>;
  }

  async #carryOut({ type, before, after }: DocChange): Promise<void> {
    const there = this.#there(type);
    const [old, next] = [byId(before), byId(after)];
    // Something that should be there but isn't was deleted by someone else. Moving it back is no reason to revive it.
    const made = after.filter(({ _id }) => !there.has(_id) && !old.has(_id));
    const changed = after.flatMap((doc) => {
      const was = old.get(doc._id);
      const now = there.get(doc._id);
      return (now && was && step(now.toObject(), was, doc)) || [];
    });
    const gone = before.map(({ _id }) => _id).filter((id) => !next.has(id) && there.has(id));
    // Foundry's own layers have an undo history too. Our changes stay out of it, since undoing only the wall half
    // of a change would tear it apart. A tile or token is all that is left of the paint, so there Foundry's undo is
    // welcome: PaintStore.onUndo then brings the paint back.
    const ours = { isUndo: true } as never;
    // First what is new, so that a wall in two pieces never has a hole for the players to look through.
    if (made.length) await this.scene.createEmbeddedDocuments(type, made as never, { keepId: true, ...(type === "Wall" && { isUndo: true }) } as never);
    if (type !== "Wall" && made.some(({ _id }) => !there.has(_id))) throw new Error(`The game system or a module didn't allow this ${type.toLowerCase()}`);
    if (changed.length) await this.scene.updateEmbeddedDocuments(type, changed as never, ours);
    if (gone.length) await this.scene.deleteEmbeddedDocuments(type, gone, ours);
  }
}

function shifted(doc: Doc, direction: 1 | -1): Doc {
  const { sceneX, sceneY } = canvas.dimensions!;
  const [x, y] = [sceneX * direction, sceneY * direction];
  const [x1, y1, x2, y2] = doc.c as number[];
  return { ...doc, c: [x1! + x, y1! + y, x2! + x, y2! + y].map(Math.round) };
}

/** One step in the undo history of Foundry's own layers: what to put back, or for a new wall only its id. */
interface NativeStep {
  data: Doc[];
}

const layerOf = (type: DocChange["type"]) =>
  ({ Tile: canvas.tiles, Token: canvas.tokens, Wall: canvas.walls })[type] as unknown as { history: NativeStep[] } | undefined;

/**
 * Every tool in Foundry has an undo history of its own, and it stays that way. But a step in the Walls controls
 * remembers where a wall was. Once painting has moved that wall, undoing the step would tear it off its room.
 * So the steps move along with their walls. Only those about a wall that is gone, because it was cut or deleted, are
 * taken out for as long as our change stands. Returns what makes everything as it was.
 */
export function adaptHistory(changes: readonly DocChange[]): () => void {
  const kept = changes.flatMap(({ type, before, after }) => {
    const layer = layerOf(type);
    if (!layer?.history?.length || !before.length) return [];
    const place = (docs: Doc[]) => byId(type === "Wall" ? docs.map((doc) => shifted(doc, 1)) : docs);
    const [old, next] = [place(before), place(after)];
    const adapted = (entry: Doc): Doc[] => {
      const [was, is] = [old.get(entry._id), next.get(entry._id)];
      if (!was) return [entry];
      if (!is) return [];
      if (!entry.c || !was.c || isSame(was.c, is.c)) return [entry];
      // Only a piece is left of it.
      if (isPartOf(is.c as Segment, was.c as Segment)) return [];
      return [{ ...entry, c: following(entry.c as Segment, was.c as Segment, is.c as Segment) }];
    };
    const steps = [...layer.history];
    const data = steps.map((step) => step.data);
    for (const step of steps) step.data = step.data.flatMap(adapted);
    const gone = new Set(steps.filter((step) => !step.data.length));
    layer.history = steps.filter((step) => !gone.has(step));
    return [{ layer, steps, data, gone }];
  });
  return () => {
    for (const { layer, steps, data, gone } of kept) {
      // What was done in the Walls controls since then goes on top, and what was undone there stays undone.
      const now = layer.history;
      const since = now.filter((step) => !steps.includes(step));
      steps.forEach((step, i) => (step.data = data[i]!));
      layer.history = [...steps.filter((step) => now.includes(step) || gone.has(step)), ...since];
    }
  };
}

/** For the console, when something could not be saved. */
export const logFailure = (error: unknown): void => console.error(`${MODULE_ID} | Changing walls or tiles failed`, error);

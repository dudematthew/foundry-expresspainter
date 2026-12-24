import type { Wall } from "../core/wallcut";
import { MODULE_ID } from "./constants";

type Doc = Record<string, unknown> & { _id: string };

/**
 * A change to Foundry documents, such as walls, that goes together with a change to the paint.
 * What is only in `before` is deleted, what is only in `after` is made, and what is in both is changed.
 * Walls are given as seen from the corner of the scene, like paint. Tiles are as Foundry has them.
 */
export interface DocChange {
  type: "Tile" | "Wall";
  before: Doc[];
  after: Doc[];
}

export const reversed = ({ type, before, after }: DocChange): DocChange => ({ type, before: after, after: before });

/** Two changes, one after the other, as a single one. */
export function together(first: readonly DocChange[], second: readonly DocChange[]): DocChange[] {
  return (["Tile", "Wall"] as const).flatMap((type) => {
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

/** Makes changes one after the other, and knows what the scene will be like once they are all done. */
export class SceneDocs {
  #queue: DocChange[] = [];
  #busy = false;
  #walls: ReadonlyMap<string, Wall> | null = null;
  /** The walls look different now. */
  onWalls: () => void = () => {};

  constructor(
    private readonly scene: Scene.Implementation,
    private readonly onError: (error: unknown) => void,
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
        if (now && was) walls.set(doc._id, { ...now, ...differences(was, doc) });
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
    void this.#work();
  }

  async #work(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      while (this.#queue.length) {
        // Whatever has piled up since the last trip to the server goes in one, as after a held Ctrl+Z.
        const count = this.#queue.length;
        for (const change of together(this.#queue, [])) await this.#carryOut(change);
        this.#queue.splice(0, count);
        this.#walls = null;
      }
    } catch (error) {
      this.#queue = [];
      this.onError(error);
    } finally {
      this.#busy = false;
      this.refresh();
    }
  }

  async #carryOut({ type, before, after }: DocChange): Promise<void> {
    const there = this.scene.getEmbeddedCollection(type) as unknown as Map<string, unknown>;
    const [old, next] = [byId(before), byId(after)];
    // Something that should be there but isn't was deleted by someone else. Moving it back is no reason to revive it.
    const made = after.filter(({ _id }) => !there.has(_id) && !old.has(_id));
    const changed = after.flatMap((doc) => {
      const was = old.get(doc._id);
      return (there.has(doc._id) && was && differences(was, doc)) || [];
    });
    const gone = before.map(({ _id }) => _id).filter((id) => !next.has(id) && there.has(id));
    // Foundry's own layers have an undo history too. Our changes stay out of it, since undoing only the wall half
    // of a change would tear it apart. A tile is all that is left of a layer, so there Foundry's undo is welcome:
    // PaintStore.onUndoTile then brings the layer back.
    const ours = { isUndo: true } as never;
    // First what is new, so that a wall in two pieces never has a hole for the players to look through.
    if (made.length) await this.scene.createEmbeddedDocuments(type, made as never, { keepId: true, ...(type === "Wall" && { isUndo: true }) } as never);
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

/** One step in the undo history of Foundry's own Walls or Tiles layer. */
interface NativeStep {
  data: Array<{ _id: string }>;
}

const layerOf = (type: DocChange["type"]) =>
  (type === "Tile" ? canvas.tiles : canvas.walls) as unknown as { history: NativeStep[] } | undefined;

/**
 * Every tool in Foundry has an undo history of its own, and it stays that way. But a step in the Walls controls
 * remembers where a wall was. Once painting has moved that wall, undoing the step would tear it off its room.
 * So such steps are taken out for as long as our change stands. Returns what puts them back.
 */
export function setAside(changes: readonly DocChange[]): () => void {
  const kept = changes.flatMap(({ type, before }) => {
    const layer = layerOf(type);
    if (!layer?.history?.length || !before.length) return [];
    const ids = new Set(before.map(({ _id }) => _id));
    const steps = [...layer.history];
    const data = steps.map((step) => step.data);
    for (const step of steps) step.data = step.data.filter(({ _id }) => !ids.has(_id));
    layer.history = steps.filter((step) => step.data.length);
    return data.some((d, i) => d.length !== steps[i]!.data.length) ? [{ layer, steps, data }] : [];
  });
  return () => {
    for (const { layer, steps, data } of kept) {
      // What was done in the Walls controls since then goes on top.
      const now = layer.history;
      const since = now.filter((step) => !steps.includes(step));
      // One that is missing although it had nothing to do with this was undone in the meantime.
      const back = steps.filter((step, i) => now.includes(step) || step.data.length < data[i]!.length);
      steps.forEach((step, i) => (step.data = data[i]!));
      layer.history = [...back, ...since];
    }
  };
}

/** For the console, when something could not be saved. */
export const logFailure = (error: unknown): void => console.error(`${MODULE_ID} | Changing walls or tiles failed`, error);

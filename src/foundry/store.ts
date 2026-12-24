import { applyPatches, PatchQueue, type Patch } from "../core/patch";
import type { PaintDoc } from "../core/types";
import { MODULE_ID, t } from "./constants";

/** Foundry documents made along with a change, so that undo can take them back. */
export interface Creation {
  type: "Tile" | "Wall";
  data: Array<Record<string, unknown> & { _id: string }>;
}

interface HistoryEntry {
  undo: Patch[];
  redo: Patch[];
  creations: Creation[];
  merge?: string | undefined;
  time: number;
}

const HISTORY_LIMIT = 200;
const MERGE_WITHIN = 1000;

/**
 * The paint of one scene. It lives in the scene's flags, so it is saved, copied, exported and sent to players
 * together with the scene. Changes show at once and are saved behind the scenes, merged into as few updates
 * as the connection needs.
 */
export class PaintStore {
  static readonly #stores = new Map<string, PaintStore>();

  /** Stores outlive the canvas, so undo still works after Foundry redraws the scene. */
  static for(scene: Scene.Implementation): PaintStore {
    let store = this.#stores.get(scene.id!);
    if (store?.scene !== scene) this.#stores.set(scene.id!, (store = new PaintStore(scene)));
    return store!;
  }

  static onUpdateScene(scene: Scene.Implementation, changed: object, userId: string): void {
    if (foundry.utils.hasProperty(changed, `flags.${MODULE_ID}`)) {
      this.#stores.get(scene.id!)?.onSaved(userId);
    }
  }

  doc: PaintDoc;
  onChange: () => void = () => {};
  readonly #queue = new PatchQueue();
  #sending = false;
  #stale = false;
  #undo: HistoryEntry[] = [];
  #redo: HistoryEntry[] = [];
  #clock = 0;

  private constructor(readonly scene: Scene.Implementation) {
    this.doc = this.#read();
  }

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  /** Gives out ever-increasing numbers that put new ops on top of all existing ones. */
  clock(layer: string): () => number {
    const newest = Object.values(this.doc.ops[layer] ?? {}).reduce((max, op) => Math.max(max, op.t), 0);
    return () => (this.#clock = Math.max(Date.now(), this.#clock + 1, newest + 1));
  }

  /**
   * Make a change that can be undone.
   * @param merge  Changes in quick succession with the same name become one undo step, as for a held arrow key.
   *               They have to replace the same things each time.
   */
  commit(patches: Patch[], creations: Creation[] = [], merge?: string): void {
    const undo = this.#apply(patches);
    const last = this.#undo.at(-1);
    const now = performance.now();
    if (merge && last?.merge === merge && now - last.time < MERGE_WITHIN && !this.#redo.length) {
      Object.assign(last, { redo: patches, time: now });
      return this.onChange();
    }
    this.#undo.push({ undo, redo: patches, creations, merge, time: now });
    if (this.#undo.length > HISTORY_LIMIT) this.#undo.shift();
    this.#redo = [];
    this.onChange();
    void this.#create(creations);
  }

  /** Make a change that isn't worth an undo step, such as every tick of a slider. */
  adjust(patches: Patch[]): void {
    this.#apply(patches);
    this.onChange();
  }

  undo(): boolean {
    const entry = this.#undo.pop();
    if (!entry) return false;
    this.#takeBack(entry);
    void this.#remove(entry.creations);
    return true;
  }

  redo(): boolean {
    const entry = this.#redo.pop();
    if (!entry) return false;
    entry.undo = this.#apply(entry.redo);
    this.#undo.push(entry);
    this.onChange();
    void this.#create(entry.creations);
    return true;
  }

  /**
   * A tile was taken back with Ctrl+Z on Foundry's Tiles layer, which keeps a history of its own. If the tile was
   * made from a paint layer, bring that back too: to the GM, converting was one step.
   */
  static onUndoTile(scene: Scene.Implementation | null, id: string): void {
    const store = this.#stores.get(scene?.id ?? "");
    const index = store ? store.#undo.findIndex(({ creations }) => creations.some((c) => c.type === "Tile" && c.data.some((d) => d._id === id))) : -1;
    if (index < 0) return;
    const [entry] = store!.#undo.splice(index, 1);
    store!.#takeBack(entry!);
  }

  #takeBack(entry: HistoryEntry): void {
    entry.redo = this.#apply(entry.undo);
    this.#redo.push(entry);
    this.onChange();
  }

  /** The scene's flags changed. Our own changes are already in `doc`; another GM's aren't. */
  onSaved(userId: string): void {
    if (this.#sending) {
      if (userId !== game.userId) this.#stale = true;
      return;
    }
    this.#reload();
  }

  #reload(): void {
    this.#stale = false;
    this.doc = this.#read();
    this.onChange();
  }

  /** A copy down to the ops, which are never modified. */
  #read(): PaintDoc {
    const saved = this.scene.flags[MODULE_ID];
    const copy = <T extends object>(from: Record<string, T> | undefined): Record<string, T> =>
      Object.fromEntries(Object.entries(from ?? {}).map(([id, value]) => [id, { ...value }]));
    return { layers: copy(saved?.layers), ops: copy(saved?.ops) };
  }

  #apply(patches: Patch[]): Patch[] {
    const inverse = applyPatches(this.doc, patches);
    for (const patch of patches) this.#queue.push(patch);
    void this.#send();
    return inverse;
  }

  async #send(): Promise<void> {
    if (this.#sending) return;
    this.#sending = true;
    try {
      let update: Record<string, unknown> | null;
      while ((update = this.#queue.shift(`flags.${MODULE_ID}`))) {
        await this.scene.update(update as Scene.UpdateData, { render: false });
      }
    } catch (error) {
      this.#queue.clear();
      this.#stale = true;
      console.error(`${MODULE_ID} | Saving failed`, error);
      ui.notifications.error(t("Error.Save"));
    } finally {
      this.#sending = false;
      if (this.#stale) this.#reload();
    }
  }

  async #create(creations: Creation[]): Promise<void> {
    for (const { type, data } of creations) {
      await this.scene.createEmbeddedDocuments(type, data as never, { keepId: true });
    }
  }

  async #remove(creations: Creation[]): Promise<void> {
    for (const { type, data } of creations) {
      const collection = this.scene.getEmbeddedCollection(type) as unknown as Map<string, unknown>;
      const ids = data.map((d) => d._id).filter((id) => collection.has(id));
      // Otherwise Ctrl+Z on the Tiles or Walls layer would bring them back, or stumble over what is gone.
      forget(this.scene, type, new Set(data.map((d) => d._id)));
      if (ids.length) await this.scene.deleteEmbeddedDocuments(type, ids, { isUndo: true } as never);
    }
  }
}

/** Take things out of the undo history of Foundry's own layer for them. */
function forget(scene: Scene.Implementation, type: Creation["type"], ids: ReadonlySet<string>): void {
  if (scene !== canvas.scene) return;
  const layer = (type === "Tile" ? canvas.tiles : canvas.walls) as unknown as
    { history: Array<{ data: Array<{ _id: string }> }> } | undefined;
  if (!layer?.history) return;
  for (const event of layer.history) event.data = event.data.filter(({ _id }) => !ids.has(_id));
  layer.history = layer.history.filter((event) => event.data.length);
}

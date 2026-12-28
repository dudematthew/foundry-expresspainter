import { isCopy } from "../core/ground";
import { isOutdated } from "../core/mix";
import { applyPatches, PatchQueue, type Patch } from "../core/patch";
import { note } from "../core/timing";
import type { PaintDoc } from "../core/types";
import { MODULE_ID, t } from "./constants";
import { logFailure, reversed, SceneDocs, adaptHistory, together, type DocChange } from "./scene-docs";

interface HistoryEntry {
  undo: Patch[];
  redo: Patch[];
  /** Walls and tiles that changed along with the paint. */
  docs: DocChange[];
  /** Makes the undo history of Foundry's own layers as it was before this. */
  restore?: () => void;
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
  readonly docs: SceneDocs;
  onChange: () => void = () => {};
  readonly #queue = new PatchQueue();
  #sending = false;
  #stale = false;
  #undo: HistoryEntry[] = [];
  #redo: HistoryEntry[] = [];
  #clock = 0;

  private constructor(readonly scene: Scene.Implementation) {
    this.doc = this.#read();
    this.docs = new SceneDocs(scene, (error, lost) => {
      logFailure(error);
      // Nothing took the place of the paint, so it has to come back.
      for (const id of lost) this.#undoOf(id);
      ui.notifications.error(t("Error.Walls"));
    });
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
  commit(patches: Patch[], docs: DocChange[] = [], merge?: string): void {
    const undo = this.#apply(patches);
    const last = this.#undo.at(-1);
    const now = performance.now();
    if (merge && last?.merge === merge && now - last.time < MERGE_WITHIN && !this.#redo.length) {
      Object.assign(last, { redo: patches, time: now });
      this.#add(last, docs);
      return this.onChange();
    }
    const entry: HistoryEntry = { undo, redo: patches, docs: [], merge, time: now };
    this.#undo.push(entry);
    if (this.#undo.length > HISTORY_LIMIT) this.#undo.shift();
    this.#redo = [];
    this.#add(entry, docs);
    this.onChange();
  }

  /** The last thing that was done. It is another one after every change, undo and redo. */
  get latest(): object | undefined {
    return this.#undo.at(-1);
  }

  /** Change walls as an afterthought to the last thing that was done, and as part of the same undo step. */
  amend(docs: DocChange[]): void {
    const last = this.#undo.at(-1);
    if (!last) return this.commit([], docs);
    delete last.merge;
    this.#add(last, docs);
  }

  #add(entry: HistoryEntry, docs: DocChange[]): void {
    if (!docs.length) return;
    const [before, now] = [entry.restore, adaptHistory(docs)];
    entry.restore = () => {
      now();
      before?.();
    };
    entry.docs = together(entry.docs, docs);
    this.docs.change(docs);
  }

  /** Make a change that isn't worth an undo step, such as every tick of a slider. */
  adjust(patches: Patch[]): void {
    this.#apply(patches);
    this.onChange();
  }

  undo(): boolean {
    const entry = this.#undo.pop();
    if (entry) this.#takeBack(entry);
    return !!entry;
  }

  redo(): boolean {
    const entry = this.#redo.pop();
    if (!entry) return false;
    entry.undo = this.#apply(entry.redo);
    this.#undo.push(entry);
    entry.restore = adaptHistory(entry.docs);
    this.docs.change(entry.docs);
    this.onChange();
    return true;
  }

  /**
   * A tile or token was taken back with Ctrl+Z on Foundry's own layer, which keeps a history of its own. If it was
   * made from paint, bring that back too: to the GM, converting was one step.
   */
  static onUndo(scene: Scene.Implementation | null, id: string): void {
    const store = this.#stores.get(scene?.id ?? "");
    if (store) store.#undoOf(id);
  }

  #undoOf(id: string): void {
    const index = this.#undo.findIndex(({ docs }) => docs.some(({ type, after }) => type !== "Wall" && after.some((doc) => doc._id === id)));
    if (index >= 0) this.#takeBack(this.#undo.splice(index, 1)[0]!);
  }

  #takeBack(entry: HistoryEntry): void {
    const docs = entry.docs.map(reversed);
    adaptHistory(docs);
    entry.restore?.();
    this.docs.change(docs);
    entry.redo = this.#apply(entry.undo);
    this.#redo.push(entry);
    this.onChange();
  }

  /** A wall was made, changed or deleted. */
  static onWalls(scene: Scene.Implementation | null): void {
    this.#stores.get(scene?.id ?? "")?.docs.refresh();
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
    const ops = copy(saved?.ops);
    for (const layer of Object.values(ops)) for (const id in layer) if (isOutdated(layer[id]!)) delete layer[id];
    return { layers: copy(saved?.layers), ops };
  }

  #apply(all: Patch[]): Patch[] {
    // What repeats is saved only once. A change to one of its copies means nothing.
    // And something that is gone by now can't be put anywhere.
    const patches = all.filter(({ path }) => path[0] !== "ops" || !path[2] || (!isCopy(path[2]) && (path.length < 4 || this.doc.ops[path[1]]?.[path[2]])));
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
        const start = performance.now();
        await this.scene.update(update as Scene.UpdateData, { render: false });
        note("save", performance.now() - start);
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
}

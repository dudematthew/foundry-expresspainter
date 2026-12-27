import type { LayerMeta, Op, PaintDoc } from "./types";

export const DELETE = Symbol("delete");

export type Path =
  | [root: "layers", layer: string]
  | [root: "layers", layer: string, field: keyof LayerMeta]
  | [root: "ops", layer: string]
  | [root: "ops", layer: string, op: string]
  | [root: "ops", layer: string, op: string, field: "dx" | "dy" | "r"];

/** The one way anything changes. Undo, syncing and saving all work on these. */
export interface Patch {
  path: Path;
  value: unknown;
}

export const setLayer = (id: string, meta: LayerMeta): Patch => ({ path: ["layers", id], value: meta });
export const setField = <K extends keyof LayerMeta>(id: string, field: K, value: LayerMeta[K]): Patch => ({
  path: ["layers", id, field],
  value,
});
export const setOp = (layer: string, id: string, op: Op): Patch => ({ path: ["ops", layer, id], value: op });
/** Only where something is. That keeps moving a whole layer cheap. */
export const setPlace = (layer: string, id: string, { dx = 0, dy = 0, r = 0 }: Op): Patch[] =>
  ([["dx", dx], ["dy", dy], ["r", r]] as const).map(([field, value]) => ({ path: ["ops", layer, id, field], value }));
export const dropOps = (layer: string): Patch => ({ path: ["ops", layer], value: DELETE });
export const dropLayer = (id: string): Patch[] => [{ path: ["layers", id], value: DELETE }, dropOps(id)];

/** Apply patches in place and return the patches that undo them. */
export function applyPatches(doc: PaintDoc, patches: readonly Patch[]): Patch[] {
  const inverse: Patch[] = [];
  for (const { path, value } of patches) {
    const key = path.at(-1)!;
    // Ops are never modified, or nobody would notice that they changed.
    if (path.length === 4) {
      const ops = doc.ops[path[1]];
      if (!ops?.[path[2]]) continue;
      ops[path[2]] = { ...ops[path[2]]! };
    }
    let parent = doc as unknown as Record<string, any>;
    for (const step of path.slice(0, -1)) {
      if (parent[step] === undefined) {
        if (value === DELETE) break;
        parent[step] = {};
      }
      parent = parent[step];
    }
    const before = parent?.[key];
    inverse.unshift({ path, value: before === undefined ? DELETE : clone(before) });
    if (value === DELETE) delete parent?.[key];
    else parent[key] = clone(value);
  }
  return inverse;
}

const spelledOut = (op: Op): Op => ({
  dx: 0, dy: 0, r: 0, cuts: [],
  ...(op.k === "shape" && { fill: "", line: "" }),
  ...op,
});

/** Ops are immutable, so copying the containers around them is enough. */
function clone(value: unknown): unknown {
  return value && typeof value === "object" ? { ...value } : value;
}

/**
 * Collects patches while an update is on its way to the server and hands them over in as few updates as
 * possible, in Foundry's `{"a.b.c": value, "a.b.-=c": null}` form.
 */
export class PatchQueue {
  #batches: Map<string, unknown>[] = [];

  get empty(): boolean {
    return !this.#batches.length;
  }

  push({ path, value }: Patch): void {
    const key = path.join(".");
    let batch = this.#batches.at(-1);
    // Foundry can't delete a key and write to it or below it in one update. Those need two.
    const clash =
      batch &&
      value !== DELETE &&
      path.some((_, i) => batch!.get(path.slice(0, i + 1).join(".")) === DELETE);
    if (!batch || clash) this.#batches.push((batch = new Map()));
    // The newest value wins, and deleting or replacing a parent makes writes below it pointless.
    for (const other of batch.keys()) if (other === key || other.startsWith(`${key}.`)) batch.delete(other);
    batch.set(key, value);
  }

  /** The next update to send, with every key under `prefix`. */
  shift(prefix: string): Record<string, unknown> | null {
    const batch = this.#batches.shift();
    if (!batch) return null;
    const update: Record<string, unknown> = {};
    for (const [key, value] of batch) {
      if (value !== DELETE) {
        // Foundry merges objects, so a key that is missing would keep its old value on the server.
        // For an op that was never moved, or a shape without a fill, "missing" has to be said out loud.
        const isOp = key.startsWith("ops.") && key.split(".").length === 3;
        update[`${prefix}.${key}`] = isOp ? spelledOut(value as Op) : value;
        continue;
      }
      const dot = key.lastIndexOf(".");
      update[`${prefix}.${key.slice(0, dot)}.-=${key.slice(dot + 1)}`] = null;
    }
    return update;
  }

  clear(): void {
    this.#batches = [];
  }
}

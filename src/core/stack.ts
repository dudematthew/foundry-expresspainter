import { setField, type Patch } from "./patch";
import { SLOTS, type LayerMeta, type Slot } from "./types";

export type StackRow = { kind: "paint"; id: string; meta: LayerMeta } | { kind: "fixed"; id: Slot };

/** The whole scene top to bottom, paint layers interleaved with Foundry's own. */
export function buildStack(layers: Record<string, LayerMeta>): StackRow[] {
  return [...SLOTS].reverse().flatMap((slot): StackRow[] => [
    ...Object.entries(layers)
      .filter(([, meta]) => meta.slot === slot)
      .sort(([a, x], [b, y]) => y.sort - x.sort || (a < b ? 1 : -1))
      .map(([id, meta]): StackRow => ({ kind: "paint", id, meta })),
    { kind: "fixed", id: slot },
  ]);
}

/**
 * Move a paint layer to just above or below another row, which may be one of Foundry's layers.
 * Returns the smallest set of changes that does it.
 */
export function moveLayer(
  layers: Record<string, LayerMeta>,
  id: string,
  target: string,
  side: "above" | "below",
): Patch[] {
  const moving = layers[id];
  if (!moving || id === target) return [];
  const rows = buildStack(layers).filter((row) => row.id !== id);
  const at = rows.findIndex((row) => row.id === target);
  if (at < 0) return [];
  // Nothing goes under the scene background.
  const index = Math.min(at + (side === "below" ? 1 : 0), rows.length - 1);
  rows.splice(index, 0, { kind: "paint", id, meta: moving });

  const slot = rows.slice(index).find((row) => row.kind === "fixed")!.id as Slot;
  const patches: Patch[] = [];
  if (slot !== moving.slot) patches.push(setField(id, "slot", slot));
  const end = rows.findIndex((row) => row.id === slot);
  for (let i = end - 1, sort = 0; i >= 0 && rows[i]!.kind === "paint"; i--, sort++) {
    const row = rows[i]!;
    if (layers[row.id]!.sort !== sort) patches.push(setField(row.id, "sort", sort));
  }
  return patches;
}

/** One step up or down through the visible stack. */
export function nudgeLayer(layers: Record<string, LayerMeta>, id: string, direction: "up" | "down"): Patch[] {
  const rows = buildStack(layers);
  const neighbour = rows[rows.findIndex((row) => row.id === id) + (direction === "up" ? -1 : 1)];
  return neighbour ? moveLayer(layers, id, neighbour.id, direction === "up" ? "above" : "below") : [];
}

export const topSort = (layers: Record<string, LayerMeta>, slot: Slot): number =>
  Math.max(-1, ...Object.values(layers).filter((l) => l.slot === slot).map((l) => l.sort)) + 1;

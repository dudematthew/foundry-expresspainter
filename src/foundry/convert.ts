import { encodePoints } from "../core/codec";
import { isPicture, type PaintBox } from "../core/materials";
import { DELETE, dropLayer, setOp, type Patch } from "../core/patch";
import { paintsOf, sameOp } from "../core/prepare";
import { pad } from "../core/rect";
import type { Surface } from "../core/surface";
import type { Op } from "../core/types";
import { withoutDoubles, type Wall } from "../core/wallcut";
import { options } from "../ui/state.svelte";
import { PaintMask, wallsAlongLines, wallsAroundPaint, type Segment } from "../core/walls";
import { MODULE_ID, t } from "./constants";
import { placeInScene } from "./layer-view";
import type { PaintStore } from "./store";
import { lookOfType } from "./wall-types";

/** Larger textures than this don't load on every graphics card. */
const MAX_TEXTURE = 8192;
/** Beyond this many walls Foundry's vision starts to slow down, so ask first. */
const MANY_WALLS = 400;

/** Turn a layer into an ordinary tile in the same place. Undo brings the layer back. */
export async function layerToTile(store: PaintStore, id: string, surface: Surface): Promise<void> {
  const meta = store.doc.layers[id];
  const area = surface.bounds;
  if (!meta || !area) return void ui.notifications.warn(t("Warn.Empty"));
  const x = Math.floor(area.x);
  const y = Math.floor(area.y);
  const width = Math.ceil(area.x + area.w) - x;
  const height = Math.ceil(area.y + area.h) - y;
  const scale = Math.min(Math.max(surface.resolution, 1), MAX_TEXTURE / Math.max(width, height));
  const src = await upload(surface.render({ x, y, w: width, h: height }, scale), meta.name);
  if (!src) return void ui.notifications.error(t("Error.Upload"));

  const { sceneX, sceneY } = canvas.dimensions!;
  const { elevation } = placeInScene(meta.slot, store.scene.foregroundElevation as number);
  const sorts = store.scene.tiles.filter((tile) => tile.elevation === elevation).map((tile) => tile.sort);
  const tile = {
    _id: foundry.utils.randomID(),
    texture: { src },
    x: x + sceneX,
    y: y + sceneY,
    width,
    height,
    elevation,
    sort: meta.slot === "background" ? Math.min(0, ...sorts) - 1 : Math.max(0, ...sorts) + 1,
    alpha: meta.opacity,
    hidden: meta.gm || !meta.visible,
  };
  store.commit(dropLayer(id), [{ type: "Tile", before: [], after: [tile] }]);
  ui.notifications.info(t("Done.Tile", { name: meta.name }));
}

/**
 * Turn everything on a layer into one picture, which looks the same and stays a layer.
 * It keeps the scene small, at the price of the single strokes.
 */
export async function flattenLayer(store: PaintStore, id: string, surface: Surface, box: PaintBox): Promise<void> {
  const meta = store.doc.layers[id];
  if (!meta || !surface.bounds) return void ui.notifications.warn(t("Warn.Empty"));
  await box.load(surface.ops.flatMap((o) => paintsOf(o.op)));
  // The GM may have gone to another scene while a texture was loading.
  if (!surface.bounds) return;
  const before = { ...store.doc.ops[id] };
  const ops = Object.values(before);
  if (ops.length === 1 && ops[0]!.k === "shape" && isPicture(ops[0]!.fill)) return void ui.notifications.info(t("Warn.Flat"));

  // A clear rim, so that the edge of the picture is never seen.
  const area = pad(surface.bounds, 2);
  const [x, y] = [Math.floor(area.x), Math.floor(area.y)];
  const [w, h] = [Math.ceil(area.x + area.w) - x, Math.ceil(area.y + area.h) - y];
  const scale = Math.min(surface.resolution, MAX_TEXTURE / Math.max(w, h));
  const src = await upload(surface.render({ x, y, w, h }, scale), meta.name);
  const paint = `pic:${src}`;
  if (src) await box.load([paint]);
  if (!src || !box.style(paint)) return void ui.notifications.error(t("Error.Upload"));

  // Uploading takes a moment, in which someone may have changed what is in the picture.
  const now = store.doc.ops[id] ?? {};
  if (!store.doc.layers[id] || Object.entries(before).some(([key, op]) => !now[key] || !sameOp(op, now[key]!))) {
    return void ui.notifications.warn(t("Warn.Changed"));
  }
  const picture: Op = {
    k: "shape", shape: "rect", fill: paint, width: 0, a: 1, soft: 0,
    t: Math.max(...ops.map((op) => op.t)), pts: encodePoints([{ x, y }, { x: x + w, y: y + h }]),
  };
  const drops = Object.keys(before).map((key): Patch => ({ path: ["ops", id, key], value: DELETE }));
  store.commit([...drops, setOp(id, foundry.utils.randomID(), picture)]);
  ui.notifications.info(t("Done.Flat", { name: meta.name }));
}

/** Build walls from a layer. The layer itself stays as it is. */
export async function layerToWalls(
  store: PaintStore,
  surface: Surface,
  how: "lines" | "outline",
  tolerance: number,
): Promise<void> {
  const area = surface.bounds;
  if (!area) return void ui.notifications.warn(t("Warn.Empty"));
  const scale = Math.min(0.5, 1500 / Math.max(area.w, area.h));
  const picture = surface.render(area, scale);
  const { data, width, height } = picture.getContext("2d")!.getImageData(0, 0, picture.width, picture.height);
  const mask = new PaintMask(width, height, data, area, scale);
  const square = canvas.dimensions!.size;
  const walls =
    how === "lines"
      ? wallsAlongLines(surface.ops, mask, tolerance)
      : wallsAroundPaint(mask, tolerance, (square / 4) ** 2);
  if (!walls.length) return void ui.notifications.warn(t("Warn.Empty"));
  if (walls.length > MANY_WALLS) {
    const go = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Confirm.WallsTitle") },
      content: `<p>${t("Confirm.Walls", { count: String(walls.length) })}</p>`,
    });
    if (!go) return;
  }
  const after = newWalls(store, walls);
  if (!after.length) return void ui.notifications.info(t("Warn.WallsThere"));
  store.commit([], [{ type: "Wall", before: [], after }]);
  ui.notifications.info(t("Done.Walls", { count: String(after.length) }));
}

/** Walls of the chosen kind, leaving out where there are some already. */
export function newWalls(store: PaintStore, segments: Segment[]): Wall[] {
  const look = lookOfType(options.wallType);
  return withoutDoubles(segments, store.docs.walls.values()).map((c) => ({ _id: foundry.utils.randomID(), c, ...look }));
}

/** Save a picture in the world's own folder, which unlike the module's folder survives updates and moves with the world. */
async function upload(picture: HTMLCanvasElement, name: string): Promise<string | null> {
  const blob = await new Promise<Blob | null>((done) => picture.toBlob(done, "image/webp", 0.92));
  if (!blob) return null;
  const extension = blob.type === "image/webp" ? "webp" : "png";
  const picker = foundry.applications.apps.FilePicker.implementation;
  const folder = `worlds/${game.world.id}/${MODULE_ID}`;
  try {
    await picker.browse("data", folder);
  } catch {
    await picker.createDirectory("data", folder);
  }
  const file = new File([blob], `${name.slugify({ strict: true }) || "layer"}-${Date.now()}.${extension}`, { type: blob.type });
  const result = await picker.upload("data", folder, file, {}, { notify: false });
  return result && "path" in result && result.path ? result.path : null;
}

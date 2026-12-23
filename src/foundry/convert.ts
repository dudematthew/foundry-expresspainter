import { dropLayer } from "../core/patch";
import type { Surface } from "../core/surface";
import { PaintMask, wallsAlongLines, wallsAroundPaint, type Segment } from "../core/walls";
import { MODULE_ID, t } from "./constants";
import { placeInScene } from "./layer-view";
import type { Creation, PaintStore } from "./store";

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
  store.commit(dropLayer(id), [{ type: "Tile", data: [tile] }]);
  ui.notifications.info(t("Done.Tile", { name: meta.name }));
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
  store.commit([], [wallData(walls)]);
  ui.notifications.info(t("Done.Walls", { count: String(walls.length) }));
}

export function wallData(segments: Segment[]): Creation {
  const { sceneX, sceneY } = canvas.dimensions!;
  return {
    type: "Wall",
    data: segments.map(([x1, y1, x2, y2]) => ({
      _id: foundry.utils.randomID(),
      c: [x1 + sceneX, y1 + sceneY, x2 + sceneX, y2 + sceneY].map(Math.round),
    })),
  };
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

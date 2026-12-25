import type { Clip } from "../core/clip";
import { scratchContext, type PaintBox } from "../core/materials";
import { paintsOf, prepareOp } from "../core/prepare";
import { drawOp } from "../core/rasterize";
import { boundsOf, pad } from "../core/rect";
import type { Rect } from "../core/types";
import { t } from "./constants";
import { asDataUrl, fingerprint, saveInWorld } from "./files";

/** Tokens are looked at up close, so they get twice the pixels of the map, up to this size. */
const LARGEST = 2048;
const SHARPNESS = 2;

/** A drawing, cut to what can be seen of it. */
export interface Portrait {
  src: string;
  /** Where that is on the map. */
  area: Rect;
}

/** Save what is selected as a picture. Null if there is nothing to see, after telling the GM. */
export async function portraitOf(clip: Clip, opacity: number, name: string, box: PaintBox): Promise<Portrait | null> {
  await box.load(clip.ops.flatMap(paintsOf));
  const items = clip.ops.map((op, i) => prepareOp(String(i), op));
  const around = pad(boundsOf(items.flatMap(({ bounds: { x, y, w, h } }) => [{ x, y }, { x: x + w, y: y + h }])), 1);
  const scale = Math.min(SHARPNESS, LARGEST / Math.max(around.w, around.h, 1));
  const ctx = scratchContext(Math.ceil(around.w * scale), Math.ceil(around.h * scale), { willReadFrequently: true });
  ctx.setTransform(scale, 0, 0, scale, -around.x * scale, -around.y * scale);
  for (const item of items) drawOp(ctx, item, box);

  let seen: Rect | null;
  let blob: Blob | null = null;
  try {
    seen = visiblePart(ctx);
    if (!seen) {
      ui.notifications.warn(t("Warn.NothingToToken"));
      return null;
    }
    const { x, y, w, h } = seen;
    const picture = scratchContext(w, h);
    picture.globalAlpha = opacity;
    picture.drawImage(ctx.canvas, x, y, w, h, 0, 0, w, h);
    blob = await new Promise<Blob | null>((done) => picture.canvas.toBlob(done, "image/webp", 0.92));
  } catch {
    // Textures from other websites may be shown but not copied.
    ui.notifications.error(t("Error.Upload"));
    return null;
  }
  // Five times the same goblin is one file, since Foundry can't delete files.
  const src = blob && (await saveInWorld(blob, name, fingerprint(await asDataUrl(blob))));
  if (!src) {
    ui.notifications.error(t("Error.Upload"));
    return null;
  }
  return { src, area: { x: around.x + seen.x / scale, y: around.y + seen.y / scale, w: seen.w / scale, h: seen.h / scale } };
}

/** The smallest box around everything that isn't clear. */
function visiblePart(ctx: CanvasRenderingContext2D): Rect | null {
  const { width, height } = ctx.canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0, i = 3; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (data[i]! < 8) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Movement and range count in squares, so tokens are whole squares large, or half a square if they are tiny. */
export const inSquares = (length: number, square: number): number => (length < square * 0.75 ? 0.5 : Math.round(length / square));

/** The actor that was dropped, or null if this GM can't make a token of it. */
export async function droppedActor(data: object): Promise<Actor.Implementation | null> {
  if (!game.user.can("TOKEN_CREATE")) return null;
  const actor = (await Actor.implementation.fromDropData(data as never)) as Actor.Implementation | undefined;
  return actor?.isOwner ? actor : null;
}

/**
 * A token of an actor that looks like a drawing, in the same place and just as large.
 * Everything else comes from the actor. The actor itself stays as it is.
 */
export async function tokenOf(
  actor: Actor.Implementation,
  { src, area }: Portrait,
  { hidden, snap }: { hidden: boolean; snap: boolean },
): Promise<Record<string, unknown> & { _id: string }> {
  // As Foundry does when an actor from a compendium is dropped on the map.
  const own = actor.inCompendium
    ? ((await Actor.implementation.create(game.actors.fromCompendium(actor as never) as never, { fromCompendium: true } as never)) as unknown as Actor.Implementation)
    : actor;
  const { size, sceneX, sceneY } = canvas.dimensions!;
  const [width, height] = [inSquares(area.w, size), inSquares(area.h, size)];
  // The picture keeps its size and shape, even though the token under it is made of whole squares.
  const scale = 1 / Math.min((width * size) / area.w, (height * size) / area.h);
  const token = await own.getTokenDocument(
    {
      width, height, hidden, rotation: 0,
      texture: { src, scaleX: scale, scaleY: scale, fit: "contain", anchorX: 0.5, anchorY: 0.5, offsetX: 0, offsetY: 0, rotation: 0, tint: "#ffffff" },
      // The ring would lie on top of the drawing.
      ring: { enabled: false },
      sort: Math.max(canvas.tokens!.getMaxSort() + 1, 0),
      // In these systems the size of the creature decides, unless the token says otherwise.
      ...(["pf2e", "sf2e"].includes(game.system.id) && { flags: { [game.system.id]: { linkToActorSize: false, autoscale: false } } }),
    } as never,
    { parent: canvas.scene } as never,
  );
  const center = { x: area.x + area.w / 2 + sceneX, y: area.y + area.h / 2 + sceneY };
  const { x, y } = (CONFIG.Token.objectClass as unknown as DropPosition)._getDropActorPosition(token, center, { snap });
  return { ...(token.toObject() as object), x, y, _id: foundry.utils.randomID() };
}

interface DropPosition {
  _getDropActorPosition(token: TokenDocument.Implementation, center: { x: number; y: number }, options: { snap: boolean }): { x: number; y: number };
}

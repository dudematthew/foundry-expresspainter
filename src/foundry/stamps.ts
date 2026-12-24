import type { Clip } from "../core/clip";
import { filesIn, packStamps, unpackStamps, withFiles } from "../core/stampfile";
import { view } from "../ui/state.svelte";
import { MODULE_ID, t } from "./constants";
import { saveFile } from "./convert";

/** Something saved to be used again: a table, a tree, a campfire. */
export interface Stamp {
  name: string;
  clip: Clip;
  /** A small picture, as a data URL. */
  thumb: string;
}

const KEY = "stamps";
/** All stamps are sent to everyone who joins, so a single one shouldn't be huge. */
const LARGEST = 500_000;

/** Kept at hand, because Foundry makes a new copy each time it is asked. */
let known: Record<string, Stamp> = {};

/** The world's stamps, shared by its GMs. */
export const stamps = {
  register(): void {
    game.settings.register(MODULE_ID, KEY, {
      scope: "world", config: false, type: Object, default: {}, onChange: () => stamps.refresh(),
    });
  },

  all: (): Readonly<Record<string, Stamp>> => known,

  /** Read what is saved and tell the panel. */
  refresh(): void {
    known = (game.settings.get(MODULE_ID, KEY) ?? {}) as Record<string, Stamp>;
    view.stamps = Object.entries(known).map(([id, { name, thumb, clip }]) => ({ id, name, thumb, walls: !!clip.walls?.length }));
  },

  async add(clip: Clip, thumb: string): Promise<void> {
    if (JSON.stringify(clip).length > LARGEST) return void ui.notifications.warn(t("Warn.LargeStamp"));
    const names = new Set(Object.values(stamps.all()).map((s) => s.name));
    let n = names.size + 1;
    while (names.has(t("Stamp.Name", { n: String(n) }))) n++;
    const name = t("Stamp.Name", { n: String(n) });
    if (await save({ ...stamps.all(), [foundry.utils.randomID()]: { name, clip, thumb } })) {
      ui.notifications.info(t("Done.Stamp", { name }));
    }
  },

  /** Save stamps as a file, together with the pictures they need. That is all of them, or just one. */
  async export(id?: string): Promise<void> {
    const chosen = id ? [known[id]!] : Object.values(known);
    const files: Record<string, string> = {};
    for (const path of new Set(chosen.flatMap(({ clip }) => clip.ops.flatMap(filesIn)))) {
      const data = await read(path);
      if (data) files[path] = data;
    }
    const name = id ? known[id]!.name.slugify({ strict: true }) || "stamp" : `stamps-${game.world.id}`;
    foundry.utils.saveDataToFile(JSON.stringify(packStamps(chosen, files)), "application/json", `${name}.json`);
  },

  async import(file: File): Promise<void> {
    const found = unpackStamps(await foundry.utils.readTextFromFile(file).catch(() => ""));
    if (!found) return void ui.notifications.error(t("Error.StampFile", { name: file.name }));
    // The same file twice, or stamps from this very world, would only make doubles.
    const there = new Set(Object.values(known).map(({ clip }) => JSON.stringify(clip)));
    const places = new Map<string, string>();
    const added: Record<string, Stamp> = {};
    for (const stamp of found.stamps) {
      if (JSON.stringify(stamp.clip).length > LARGEST) continue;
      for (const path of stamp.clip.ops.flatMap(filesIn)) {
        if (!places.has(path)) places.set(path, await settle(path, found.files[path]));
      }
      const clip = { ...stamp.clip, ops: stamp.clip.ops.map((op) => withFiles(op, places)) };
      if (there.has(JSON.stringify(stamp.clip)) || there.has(JSON.stringify(clip))) continue;
      added[foundry.utils.randomID()] = { ...stamp, clip };
    }
    const count = Object.keys(added).length;
    if (!count) return void ui.notifications.info(t("Done.NoNewStamps"));
    if (await save({ ...known, ...added })) ui.notifications.info(t("Done.Imported", { count: String(count) }));
  },

  async rename(id: string, name: string): Promise<void> {
    const all = stamps.all();
    const stamp = all[id];
    if (!stamp || !name.trim() || stamp.name === name.trim()) return;
    await save({ ...all, [id]: { ...stamp, name: name.trim() } });
  },

  async remove(id: string): Promise<void> {
    const { [id]: stamp, ...rest } = stamps.all();
    if (!stamp) return;
    // This can't be undone, unlike everything on the canvas.
    const go = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Stamp.remove") },
      content: `<p>${t("Confirm.Stamp", { name: foundry.utils.escapeHTML(stamp.name) })}</p>`,
    });
    if (go) await save(rest);
  },
};

/** A picture as a data URL, or null if it can't be read. */
async function read(path: string): Promise<string | null> {
  if (/^https?:/.test(path)) return null; // It is just as good at its address.
  try {
    const answer = await fetch(foundry.utils.getRoute(path));
    if (!answer.ok) return null;
    const blob = await answer.blob();
    return await new Promise((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(reader.result as string);
      reader.onerror = fail;
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** Where a picture is from now on. One that belongs to another world goes when that world is deleted, so it is copied. */
async function settle(path: string, data: string | undefined): Promise<string> {
  if (!data) return path;
  const foreign = path.startsWith("worlds/") && !path.startsWith(`worlds/${game.world.id}/`);
  if (!foreign && (await read(path)) === data) return path;
  const blob = await (await fetch(data)).blob();
  return (await saveFile(blob, path.split("/").at(-1)!.replace(/\.\w+$/, ""))) ?? path;
}

async function save(all: Record<string, Stamp>): Promise<boolean> {
  try {
    await game.settings.set(MODULE_ID, KEY, all);
    stamps.refresh();
    return true;
  } catch (error) {
    // Assistant GMs may not be allowed to change the world's settings.
    console.error(`${MODULE_ID} | Saving stamps failed`, error);
    ui.notifications.error(t("Error.Stamp"));
    return false;
  }
}

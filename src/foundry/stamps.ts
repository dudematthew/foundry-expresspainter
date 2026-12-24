import type { Clip } from "../core/clip";
import { filesIn, packStamps, unpackStamps, withFiles } from "../core/stampfile";
import { options, view } from "../ui/state.svelte";
import { MODULE_ID, t } from "./constants";
import { asDataUrl, extensionOf, readFile, saveInWorld, type Folder } from "./files";
import { StampFolder, type Stamp } from "./stamp-folder";

const KEY = "stamps";
const FOLDER_KEY = "stampFolder";
/** All stamps are sent to everyone who joins, so a single one shouldn't be huge. */
const LARGEST = 500_000;

/** Kept at hand, because Foundry makes a new copy each time it is asked. */
let known: Record<string, Stamp> = {};
/** The folder they are in, if the GM chose one. Otherwise they are kept in the world. */
let shared: StampFolder | null = null;

type Place = Folder & { changed?: number; by?: string };

const ofWorld = () => (game.settings.get(MODULE_ID, KEY) ?? {}) as Record<string, Stamp>;
const keyOf = ({ clip }: Stamp): string => JSON.stringify(clip);

/** The stamps to choose from, shared by all GMs of the world. */
export const stamps = {
  /** Draws the picture of a stamp. Set by the painter, which has the textures. */
  draw: null as ((clip: Clip) => Promise<Blob | null>) | null,

  register(): void {
    game.settings.register(MODULE_ID, KEY, {
      scope: "world", config: false, type: Object, default: {}, onChange: () => shared || stamps.refresh(),
    });
    // Every change of a file counts up, which is how the other GMs hear of it.
    game.settings.register(MODULE_ID, FOLDER_KEY, {
      scope: "world", config: false, type: Object, default: {}, onChange: (value: unknown) => stamps.refresh((value as Place).by !== game.userId),
    });
  },

  all: (): Readonly<Record<string, Stamp>> => known,

  /**
   * Read what is saved and tell the panel.
   * @param again  Read files that are known already once more, since they may have changed.
   */
  refresh(again = false): void {
    // Players never use stamps, so there is no need to load any.
    if (!game.user?.isGM) return;
    const place = game.settings.get(MODULE_ID, FOLDER_KEY) as Partial<Place> | null;
    if (!place?.source) {
      shared = view.stampFolder = null;
      return show(ofWorld());
    }
    const { source, path = "", bucket } = place;
    const same = shared?.folder.source === source && shared.folder.path === path && shared.folder.bucket === bucket;
    if (!same || again) shared = new StampFolder({ source, path, ...(bucket && { bucket }) });
    if (!same) known = {};
    view.stampFolder = path || source;
    // Reading a folder takes a moment, so wait until it is needed.
    if (view.tool === "stamp") void stamps.load();
  },

  /** Look into the folder. Someone may have put files there since. */
  async load(): Promise<void> {
    const folder = shared;
    if (!folder) return;
    const found = await folder.load();
    if (folder !== shared) return;
    if (found) return show(found);
    show({});
    ui.notifications.warn(t("Warn.StampFolder", { path: folder.folder.path }));
  },

  /** Let the GM choose a folder. */
  choose(): void {
    const last = shared?.folder ?? options.stampFolder;
    void new foundry.applications.apps.FilePicker.implementation({
      type: "folder",
      ...(last?.path && { current: last.path, activeSource: last.source as "data" }),
      callback: (path: string, picker: { activeSource: string; source?: { bucket?: string } }) => {
        const bucket = picker.activeSource === "s3" ? picker.source?.bucket : undefined;
        void stamps.use({ source: picker.activeSource, path: decodeURIComponent(path), ...(bucket && { bucket }) });
      },
    } as never).render({ force: true });
  },

  /** Use the stamps in a folder from now on. Those of the world are copied there, and also stay where they are. */
  async use(folder: Folder): Promise<void> {
    const next = new StampFolder(folder);
    const there = await next.load();
    if (!there) return void ui.notifications.warn(t("Warn.StampFolder", { path: folder.path }));
    const doubles = new Set(Object.values(there).map(keyOf));
    let [added, failed] = [0, 0];
    for (const stamp of Object.values(ofWorld())) {
      if (doubles.has(keyOf(stamp))) continue;
      const picture = await stamps.draw?.(stamp.clip);
      if (picture && (await next.add(stamp, picture).catch(() => null))) added++;
      else failed++;
    }
    if (failed) return void ui.notifications.error(t("Error.StampFolder"));
    options.stampFolder = folder;
    if (!(await tell(folder))) return;
    if (added) ui.notifications.info(t("Done.StampsCopied", { count: String(added), path: folder.path }));
  },

  /** Go back to the world's own stamps. The files stay in the folder. */
  async leave(): Promise<void> {
    await tell(null);
  },

  async add(clip: Clip, thumb: string): Promise<void> {
    if (JSON.stringify(clip).length > LARGEST) return void ui.notifications.warn(t("Warn.LargeStamp"));
    // The names in the folder have to be known to find a new one.
    if (shared) await stamps.load();
    const names = new Set(Object.values(known).map((s) => s.name));
    let n = names.size + 1;
    while (names.has(t("Stamp.Name", { n: String(n) }))) n++;
    const name = t("Stamp.Name", { n: String(n) });
    if (await insert([{ name, clip, thumb }])) ui.notifications.info(t("Done.Stamp", { name }));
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
    if (shared) await stamps.load();
    // The same file twice, or stamps from this very world, would only make doubles.
    const there = new Set(Object.values(known).map(({ clip }) => JSON.stringify(clip)));
    const places = new Map<string, string>();
    const added: Stamp[] = [];
    for (const stamp of found.stamps) {
      if (JSON.stringify(stamp.clip).length > LARGEST) continue;
      for (const path of stamp.clip.ops.flatMap(filesIn)) {
        if (!places.has(path)) places.set(path, await settle(path, found.files[path]));
      }
      const clip = { ...stamp.clip, ops: stamp.clip.ops.map((op) => withFiles(op, places)) };
      if (there.has(JSON.stringify(stamp.clip)) || there.has(JSON.stringify(clip))) continue;
      added.push({ ...stamp, clip });
    }
    if (!added.length) return void ui.notifications.info(t("Done.NoNewStamps"));
    if (await insert(added)) ui.notifications.info(t("Done.Imported", { count: String(added.length) }));
  },

  async rename(id: string, name: string): Promise<void> {
    const all = stamps.all();
    const stamp = all[id];
    if (!stamp || !name.trim() || stamp.name === name.trim()) return;
    if (shared) await inFolder(shared.rename(id, name.trim()));
    else await save({ ...all, [id]: { ...stamp, name: name.trim() } });
  },

  async remove(id: string): Promise<void> {
    const { [id]: stamp, ...rest } = stamps.all();
    if (!stamp) return;
    // This can't be undone, unlike everything on the canvas.
    const go = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Stamp.remove") },
      content: `<p>${t("Confirm.Stamp", { name: foundry.utils.escapeHTML(stamp.name) })}</p>${shared ? `<p>${t("Confirm.StampFile", { file: foundry.utils.escapeHTML(decodeURIComponent(id)) })}</p>` : ""}`,
    });
    if (!go) return;
    if (shared) await inFolder(shared.remove(id));
    else await save(rest);
  },
};

const show = (all: Record<string, Stamp>): void => {
  known = all;
  view.stamps = Object.entries(all).map(([id, { name, thumb, clip }]) => ({ id, name, thumb, walls: !!clip.walls?.length }));
};

/** Add stamps, wherever they are kept. */
async function insert(list: Stamp[]): Promise<boolean> {
  if (!shared) return save({ ...known, ...Object.fromEntries(list.map((stamp) => [foundry.utils.randomID(), stamp])) });
  const folder = shared;
  return inFolder(
    (async () => {
      for (const stamp of list) {
        const picture = await stamps.draw?.(stamp.clip);
        if (!picture || !(await folder.add(stamp, picture))) return false;
      }
      return true;
    })(),
  );
}

/** Wait for a change in the folder, then show it here and to the other GMs. */
async function inFolder(change: Promise<boolean>): Promise<boolean> {
  const done = await change.catch((error: unknown) => {
    console.error(`${MODULE_ID} | Saving a stamp failed`, error);
    return false;
  });
  if (!done) ui.notifications.error(t("Error.StampFolder"));
  const all = await shared?.load();
  if (all) show(all);
  // Assistant GMs may not be allowed to change settings. The others then see it when they reload.
  if (done) await tell(shared!.folder, true);
  return done;
}

async function tell(folder: Folder | null, quiet = false): Promise<boolean> {
  try {
    // Foundry replaces the whole value, so an empty one means no folder.
    await game.settings.set(MODULE_ID, FOLDER_KEY, folder ? { ...folder, changed: Date.now(), by: game.userId } : {});
    stamps.refresh();
    if (!quiet) await stamps.load();
    return true;
  } catch (error) {
    if (!quiet) failed(error);
    return false;
  }
}

/** A picture as a data URL, or null if it can't be read. */
async function read(path: string): Promise<string | null> {
  if (/^https?:/.test(path)) return null; // It is just as good at its address.
  const blob = await readFile(path);
  return blob && extensionOf(blob.type) ? asDataUrl(blob) : null;
}

/** Where a picture is from now on. One that belongs to another world goes when that world is deleted, so it is copied. */
async function settle(path: string, data: string | undefined): Promise<string> {
  if (!data) return path;
  const foreign = path.startsWith("worlds/") && !path.startsWith(`worlds/${game.world.id}/`);
  if (!foreign && (await read(path)) === data) return path;
  const blob = await (await fetch(data)).blob();
  return (await saveInWorld(blob, path.split("/").at(-1)!.replace(/\.\w+$/, ""))) ?? path;
}

async function save(all: Record<string, Stamp>): Promise<boolean> {
  try {
    await game.settings.set(MODULE_ID, KEY, all);
    stamps.refresh();
    return true;
  } catch (error) {
    failed(error);
    return false;
  }
}

/** Assistant GMs may not be allowed to change the world's settings. */
function failed(error: unknown): void {
  console.error(`${MODULE_ID} | Saving stamps failed`, error);
  ui.notifications.error(t("Error.Stamp"));
}

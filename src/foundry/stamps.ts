import type { Clip } from "../core/clip";
import { filesIn, packStamps, unpackStamps, withFiles } from "../core/stampfile";
import { view } from "../ui/state.svelte";
import { MODULE_ID, t } from "./constants";
import { asDataUrl, extensionOf, readFile, saveInWorld } from "./files";
import { StampLibrary, type Stamp } from "./stamp-library";

/** Stamps used to be kept in the world. They still are where there is no compendium for them. */
const KEY = "stamps";
const COPIED_KEY = "stampsCopied";
/** Large enough for a whole house, and small enough to load many. */
const LARGEST = 500_000;

/** Kept at hand, so that nothing has to be loaded while drawing. */
let known: Record<string, Stamp> = {};
let library: StampLibrary | null = null;

const ofWorld = () => (game.settings.get(MODULE_ID, KEY) ?? {}) as Record<string, Stamp>;
const keyOf = ({ clip }: Pick<Stamp, "clip">): string => JSON.stringify(clip);

/** The stamps to choose from. */
export const stamps = {
  register(): void {
    game.settings.register(MODULE_ID, KEY, {
      scope: "world", config: false, type: Object, default: {}, onChange: () => library || show(ofWorld()),
    });
    game.settings.register(MODULE_ID, COPIED_KEY, { scope: "world", config: false, type: Boolean, default: false });
  },

  all: (): Readonly<Record<string, Stamp>> => known,

  /** Find out where stamps are kept. They are loaded once they are needed. */
  open(): void {
    // Players never use stamps.
    if (!game.user.isGM) return;
    library = StampLibrary.open();
    view.stampLibrary = !!library;
    if (!library) show(ofWorld());
    else if (view.tool === "stamp") void stamps.load();
  },

  async load(): Promise<void> {
    if (!library) return;
    try {
      await copyFromWorld(library);
      show(await library.load());
    } catch (error) {
      failed(error);
    }
  },

  /** Something in the compendium was changed, here or by someone else. */
  changed: foundry.utils.debounce(() => {
    if (view.tool === "stamp" || Object.keys(known).length) void stamps.load();
  }, 100),

  /** Open the compendium window. */
  browse: (): void => library?.show(),

  async add(clip: Clip, thumb: string): Promise<void> {
    if (keyOf({ clip }).length > LARGEST) return void ui.notifications.warn(t("Warn.LargeStamp"));
    // The names that are taken have to be known to find a new one.
    await stamps.load();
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
    const name = (id && known[id]!.name.slugify({ strict: true })) || "stamps";
    const plain = chosen.map(({ name, clip, thumb }) => ({ name, clip, thumb }));
    foundry.utils.saveDataToFile(JSON.stringify(packStamps(plain, files)), "application/json", `${name}.json`);
  },

  async import(file: File): Promise<void> {
    const found = unpackStamps(await foundry.utils.readTextFromFile(file).catch(() => ""));
    if (!found) return void ui.notifications.error(t("Error.StampFile", { name: file.name }));
    await stamps.load();
    // The same file twice, or stamps from this very place, would only make doubles.
    const there = new Set(Object.values(known).map(keyOf));
    const places = new Map<string, string>();
    const added: Stamp[] = [];
    for (const stamp of found.stamps) {
      if (keyOf(stamp).length > LARGEST) continue;
      for (const path of stamp.clip.ops.flatMap(filesIn)) {
        if (!places.has(path)) places.set(path, await settle(path, found.files[path]));
      }
      const clip = { ...stamp.clip, ops: stamp.clip.ops.map((op) => withFiles(op, places)) };
      if (there.has(keyOf(stamp)) || there.has(keyOf({ clip }))) continue;
      added.push({ ...stamp, clip });
    }
    if (!added.length) return void ui.notifications.info(t("Done.NoNewStamps"));
    if (await insert(added)) ui.notifications.info(t("Done.Imported", { count: String(added.length) }));
  },

  async rename(id: string, name: string): Promise<void> {
    const stamp = known[id];
    if (!stamp || !name.trim() || stamp.name === name.trim()) return;
    await change(
      (library) => library.rename(id, name.trim()),
      (all) => ({ ...all, [id]: { ...stamp, name: name.trim() } }),
    );
  },

  async remove(id: string): Promise<void> {
    const stamp = known[id];
    if (!stamp) return;
    // This can't be undone, unlike everything on the canvas.
    const go = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Stamp.remove") },
      content: `<p>${t("Confirm.Stamp", { name: foundry.utils.escapeHTML(stamp.name) })}</p>`,
    });
    if (!go) return;
    await change(
      (library) => library.remove(id),
      ({ [id]: _, ...rest }) => rest,
    );
  },
};

const show = (all: Record<string, Stamp>): void => {
  known = all;
  view.stamps = Object.entries(all).map(([id, { name, thumb, clip, group = "" }]) => ({ id, name, thumb, group, walls: !!clip.walls?.length }));
};

const insert = (list: Stamp[]): Promise<boolean> =>
  change(
    (library) => library.add(list),
    (all) => ({ ...all, ...Object.fromEntries(list.map((stamp) => [foundry.utils.randomID(), stamp])) }),
  );

/** Change the stamps wherever they are kept. */
async function change(shared: (library: StampLibrary) => Promise<void>, inWorld: (all: Record<string, Stamp>) => Record<string, Stamp>): Promise<boolean> {
  try {
    if (library) {
      await shared(library);
      show(await library.load());
    } else {
      const all = inWorld(known);
      await game.settings.set(MODULE_ID, KEY, all as never);
      show(all);
    }
    return true;
  } catch (error) {
    failed(error);
    return false;
  }
}

function failed(error: unknown): void {
  console.error(`${MODULE_ID} | Stamps could not be loaded or saved`, error);
  ui.notifications.error(t("Error.Stamp"));
}

let copying: Promise<void> | null = null;

/** Once per world: bring along what was made before there was a compendium. The originals stay as they are. */
function copyFromWorld(library: StampLibrary): Promise<void> {
  // With two GMs in the world, both would do it.
  if (game.settings.get(MODULE_ID, COPIED_KEY) || !game.users.activeGM?.isSelf) return Promise.resolve();
  return (copying ??= (async () => {
    const old = Object.values(ofWorld());
    if (old.length) {
      const there = new Set(Object.values(await library.load()).map(keyOf));
      const missing = old.filter((stamp) => !there.has(keyOf(stamp)));
      if (missing.length) await library.add(missing);
    }
    await game.settings.set(MODULE_ID, COPIED_KEY, true);
  })().finally(() => (copying = null)));
}

/** A picture as a data URL, or null if it can't be read. */
async function read(path: string): Promise<string | null> {
  if (/^https?:/.test(path)) return null; // It is just as good at its address.
  const blob = await readFile(path);
  return blob && extensionOf(blob.type) ? asDataUrl(blob) : null;
}

/** Where a picture from a file is from now on. It is saved unless the very same one is here already. */
async function settle(path: string, data: string | undefined): Promise<string> {
  if (!data) return path;
  const foreign = path.startsWith("worlds/") && !path.startsWith(`worlds/${game.world.id}/`);
  if (!foreign && (await read(path)) === data) return path;
  if (library) return (await library.keep(data)) ?? path;
  const blob = await (await fetch(data)).blob();
  return (await saveInWorld(blob, path.split("/").at(-1)!.replace(/\.\w+$/, ""))) ?? path;
}

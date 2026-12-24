import type { Clip } from "../core/clip";
import { view } from "../ui/state.svelte";
import { MODULE_ID, t } from "./constants";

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

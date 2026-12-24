import type { Clip } from "../core/clip";
import { filesIn, readStamp, withFiles } from "../core/stampfile";
import { MODULE_ID, t } from "./constants";
import { asDataUrl, ensureFolder, extensionOf, listFiles, putFile, readFile } from "./files";

/** Something saved to be used again: a table, a tree, a campfire. */
export interface Stamp {
  name: string;
  clip: Clip;
  /** A small picture, as a data URL. */
  thumb: string;
  /** The folder it is in, with those around it. */
  group?: string;
}

/** The compendium that comes with the module, see module.json. */
export const PACK = `${MODULE_ID}.stamps`;
const PICTURES = { source: "data", path: `modules/${MODULE_ID}/storage/pictures` };

/** The parts of a compendium and its entries that are used here. */
interface Entry {
  id: string;
  name: string;
  flags: Record<string, { stamp?: unknown } | undefined>;
  _source: { folder?: string | null };
  update(change: object): Promise<unknown>;
  delete(): Promise<unknown>;
}
interface PackFolder {
  name: string;
  folder?: PackFolder | null;
}
interface Pack {
  config: { locked?: boolean };
  folders: { get(id: string): PackFolder | undefined };
  configure(change: { locked: boolean }): Promise<void>;
  getDocuments(): Promise<Entry[]>;
  getDocument(id: string): Promise<Entry | null | undefined>;
  render(force: boolean): unknown;
}

/**
 * The stamps of all worlds. They are entries of a compendium, which is Foundry's own way to share things between
 * worlds. A module's compendium is normally replaced when the module is updated, but this one is in the module's
 * storage folder, which Foundry leaves alone.
 */
export class StampLibrary {
  private constructor(private readonly pack: Pack) {}

  /** Null where the compendium couldn't be opened, as on servers where modules can't save anything. */
  static open(): StampLibrary | null {
    const pack = game.packs.get(PACK) as unknown as Pack | undefined;
    return pack ? new StampLibrary(pack) : null;
  }

  async load(): Promise<Record<string, Stamp>> {
    const found = (await this.pack.getDocuments()).flatMap((entry): Array<[string, Stamp]> => {
      const stamp = readStamp({ ...(entry.flags[MODULE_ID]?.stamp as object | undefined), name: entry.name });
      if (!stamp) return [];
      const group = this.#groupOf(entry);
      return [[entry.id, { ...stamp, ...(group && { group }) }]];
    });
    const compare = new Intl.Collator(game.i18n.lang, { numeric: true }).compare;
    // Those that are in no folder come first.
    found.sort(([, a], [, b]) => compare(a.group ?? "", b.group ?? "") || compare(a.name, b.name));
    return Object.fromEntries(found);
  }

  #groupOf(entry: Entry): string {
    const names: string[] = [];
    let folder = entry._source.folder ? this.pack.folders.get(entry._source.folder) : null;
    for (; folder && names.length < 10; folder = folder.folder) names.unshift(folder.name);
    return names.join(" / ");
  }

  async add(stamps: Stamp[]): Promise<void> {
    await this.#unlock();
    const data = await Promise.all(
      stamps.map(async ({ name, clip, thumb }) => ({
        name,
        flags: { [MODULE_ID]: { stamp: { clip: await this.#withOwnPictures(clip), thumb } } },
        // For those who open it in the sidebar and wonder what it is.
        pages: [{ name, type: "text", text: { content: `<p>${t("Stamp.entry")}</p>` } }],
      })),
    );
    await JournalEntry.implementation.createDocuments(data as never, { pack: PACK } as never);
  }

  async rename(id: string, name: string): Promise<void> {
    await this.#unlock();
    await (await this.pack.getDocument(id))?.update({ name });
  }

  async remove(id: string): Promise<void> {
    await this.#unlock();
    await (await this.pack.getDocument(id))?.delete();
  }

  /** Foundry's own window for a compendium, for folders and everything else it can do. */
  show(): void {
    this.pack.render(true);
  }

  /** The compendiums of modules are locked until someone says otherwise. If the GM locked it, it stays that way. */
  async #unlock(): Promise<void> {
    if (this.pack.config.locked === undefined) await this.pack.configure({ locked: false });
  }

  /** Pictures in the folder of a world go when that world is deleted, so take a copy. Others stay where they are. */
  async #withOwnPictures(clip: Clip): Promise<Clip> {
    const places = new Map<string, string>();
    for (const path of new Set(clip.ops.flatMap(filesIn))) {
      if (!path.startsWith("worlds/")) continue;
      const blob = await readFile(path);
      const place = blob && (await this.keep(await asDataUrl(blob)));
      if (place) places.set(path, place);
    }
    return places.size ? { ...clip, ops: clip.ops.map((op) => withFiles(op, places)) } : clip;
  }

  #pictures: Promise<string[]> | null = null;

  /** Save a picture next to the compendium. Its name depends on what is in it, so the same one is there only once. */
  async keep(data: string): Promise<string | null> {
    const blob = await (await fetch(data)).blob();
    const extension = extensionOf(blob.type);
    if (!extension) return null;
    const pictures = await (this.#pictures ??= listPictures());
    const name = `${fingerprint(data)}.${extension}`;
    const there = pictures.find((path) => path.endsWith(`/${name}`));
    if (there) return there;
    const path = await putFile(PICTURES, name, blob);
    if (path) pictures.push(path);
    return path;
  }
}

async function listPictures(): Promise<string[]> {
  await ensureFolder(PICTURES);
  const lists = await Promise.all([".webp", ".png", ".jpg"].map((ending) => listFiles(PICTURES, ending)));
  return lists.flatMap((list) => list ?? []);
}

/** A short name for some data. The browser's own way to do this isn't there on plain http, which many games run on. */
function fingerprint(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [a, b].map((v) => (v >>> 0).toString(16).padStart(8, "0")).join("");
}

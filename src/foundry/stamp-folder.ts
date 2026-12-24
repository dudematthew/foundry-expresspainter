import type { Clip } from "../core/clip";
import { putText, textIn } from "../core/pngbox";
import { filesIn, packStamps, unpackStamps, withFiles } from "../core/stampfile";
import { asDataUrl, ensureFolder, extensionOf, listFiles, putFile, readFile, type Folder } from "./files";

/** Something saved to be used again: a table, a tree, a campfire. */
export interface Stamp {
  name: string;
  clip: Clip;
  /** A small picture, as a data URL. */
  thumb: string;
}

const ENDING = ".stamp.png";
/** Larger pictures than this stay where they are, or a stamp would take long to load. */
const LARGEST_PICTURE = 6e6;
/** A picture of a single clear pixel, for a stamp that was deleted. */
const BLANK = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==";

const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());

/**
 * Stamps in a folder of Foundry's own file storage, which every world can use. Each is a picture with the stamp inside,
 * so the file browser shows what it is, and to share one you only have to pass the file on.
 */
export class StampFolder {
  /** Files that were read, so that opening the tool again doesn't read them all once more. */
  readonly #read = new Map<string, Stamp | null>();
  #pictures: Promise<Set<string>> | null = null;

  constructor(readonly folder: Folder) {}

  /** Everything in it, or null if the folder isn't there. */
  async load(): Promise<Record<string, Stamp> | null> {
    const paths = await this.#list();
    if (!paths) return null;
    for (const path of [...this.#read.keys()]) if (!paths.includes(path)) this.#read.delete(path);
    // A few at a time, since there can be hundreds.
    const waiting = paths.filter((path) => !this.#read.has(path));
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        for (let path; (path = waiting.shift()); ) this.#read.set(path, await this.#open(path));
      }),
    );
    return Object.fromEntries(paths.flatMap((path) => (this.#read.get(path) ? [[path, this.#read.get(path)!]] : [])));
  }

  #last: Promise<unknown> = Promise.resolve();

  /** One after the other, or two of them could get the same name. */
  add(stamp: Stamp, picture: Blob): Promise<string | null> {
    const added = this.#last.then(() => this.#add(stamp, picture));
    this.#last = added.catch(() => {});
    return added;
  }

  async #add(stamp: Stamp, picture: Blob): Promise<string | null> {
    const taken = new Set((await this.#list())?.map(nameOf));
    const base = stamp.name.slugify({ strict: true }) || "stamp";
    let name = base + ENDING;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}${ENDING}`;
    const files: Record<string, string> = {};
    for (const path of new Set(stamp.clip.ops.flatMap(filesIn))) {
      if (/^https?:/.test(path)) continue; // It is just as good at its address.
      const blob = await readFile(path);
      if (blob && blob.size <= LARGEST_PICTURE && extensionOf(blob.type)) files[path] = await asDataUrl(blob);
    }
    return this.#write(name, await bytesOf(picture), stamp, files);
  }

  async rename(path: string, name: string): Promise<boolean> {
    const blob = await readFile(path);
    const png = blob && (await bytesOf(blob));
    const found = png && unpackStamps(textIn(png) ?? "");
    return !!found && !!(await this.#write(nameOf(path), png, { ...found.stamps[0]!, name }, found.files));
  }

  /** Foundry can't delete files, so an empty picture is all that can be left. */
  async remove(path: string): Promise<boolean> {
    const blank = await (await fetch(`data:image/png;base64,${BLANK}`)).blob();
    if (!(await putFile(this.folder, nameOf(path), blank))) return false;
    this.#read.set(path, null);
    return true;
  }

  async #write(name: string, png: Uint8Array, stamp: Stamp, files: Record<string, string>): Promise<string | null> {
    const full = putText(png, JSON.stringify(packStamps([stamp], files)));
    const path = full && (await putFile(this.folder, name, new Blob([full], { type: "image/png" })));
    if (path) this.#read.set(path, await this.#settled(stamp, files));
    return path;
  }

  #list = async () => (await listFiles(this.folder, ".png"))?.filter((path) => path.toLowerCase().endsWith(ENDING)) ?? null;

  async #open(path: string): Promise<Stamp | null> {
    const blob = await readFile(path);
    const found = blob && unpackStamps(textIn(await bytesOf(blob)) ?? "");
    return found ? this.#settled(found.stamps[0]!, found.files) : null;
  }

  /**
   * The pictures that a stamp uses go into a folder next to it. They may come from a world that is deleted one day, or
   * from someone else's computer. Their names depend on what is in them, so each is there only once.
   */
  async #settled(stamp: Stamp, files: Record<string, string>): Promise<Stamp> {
    const places = new Map<string, string>();
    for (const path of new Set(stamp.clip.ops.flatMap(filesIn))) {
      const data = files[path];
      const place = data && (await this.#place(data).catch(() => null));
      if (place) places.set(path, place);
    }
    return places.size ? { ...stamp, clip: { ...stamp.clip, ops: stamp.clip.ops.map((op) => withFiles(op, places)) } } : stamp;
  }

  async #listPictures(folder: Folder): Promise<Set<string>> {
    await ensureFolder(folder);
    const lists = await Promise.all([".webp", ".png", ".jpg"].map((ending) => listFiles(folder, ending)));
    return new Set(lists.flatMap((list) => list ?? []));
  }

  async #place(data: string): Promise<string | null> {
    const blob = await (await fetch(data)).blob();
    const folder = { ...this.folder, path: `${this.folder.path ? `${this.folder.path}/` : ""}pictures` };
    const extension = extensionOf(blob.type)!;
    const pictures = await (this.#pictures ??= this.#listPictures(folder));
    const name = `${fingerprint(data)}.${extension}`;
    const there = [...pictures].find((path) => nameOf(path) === name);
    if (there) return there;
    const path = await putFile(folder, name, blob);
    if (path) pictures.add(path);
    return path;
  }
}

const nameOf = (path: string): string => decodeURIComponent(path.split("/").at(-1)!);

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

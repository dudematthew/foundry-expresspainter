import { MODULE_ID } from "./constants";

/** A folder in one of Foundry's file storages. */
export interface Folder {
  source: string;
  path: string;
}

const EXTENSIONS: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };

const picker = () => foundry.applications.apps.FilePicker.implementation;

export const extensionOf = (type: string): string | null => EXTENSIONS[type] ?? null;

/** The files in a folder, or null if it isn't there. */
export async function listFiles({ source, path }: Folder, extension: string): Promise<string[] | null> {
  try {
    const found = await picker().browse(source as "data", path, { extensions: [extension] });
    return found.files;
  } catch {
    return null;
  }
}

/** Save a file, over one with the same name if there is one. Foundry allows that only for pictures. Returns where it is. */
export async function putFile({ source, path }: Folder, name: string, blob: Blob): Promise<string | null> {
  const result = await picker().upload(source as "data", path, new File([blob], name, { type: blob.type }), {}, { notify: false });
  return result && "path" in result && result.path ? result.path : null;
}

/** Make a folder unless it exists. */
export async function ensureFolder(folder: Folder): Promise<void> {
  if (await listFiles(folder, ".webp")) return;
  await picker().createDirectory(folder.source as "data", folder.path);
}

/**
 * Save a picture in the world's own folder, which unlike the module's folder survives updates and moves with the world.
 * @param ending  What tells it from others with the same name. The same ending replaces the file.
 */
export async function saveInWorld(blob: Blob, name: string, ending: string | number = Date.now()): Promise<string | null> {
  const extension = extensionOf(blob.type);
  if (!extension) return null;
  const folder = { source: "data", path: `worlds/${game.world.id}/${MODULE_ID}` };
  await ensureFolder(folder);
  return putFile(folder, `${name.slugify({ strict: true }) || "layer"}-${ending}.${extension}`, blob);
}

/** What is in a file, or null if it can't be read. Asks the server again even if the browser has seen it before. */
export async function readFile(path: string): Promise<Blob | null> {
  try {
    const answer = await fetch(/^(https?|data|blob):/.test(path) ? path : foundry.utils.getRoute(path), { cache: "no-cache" });
    return answer.ok ? await answer.blob() : null;
  } catch {
    return null;
  }
}

export const asDataUrl = (blob: Blob): Promise<string> =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = fail;
    reader.readAsDataURL(blob);
  });

/** A short name for some data. The browser's own way to do this isn't there on plain http, which many games run on. */
export function fingerprint(text: string): string {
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

/**
 * Text inside a PNG picture. Such a file is a normal picture to everyone else, because programs skip parts they
 * don't know. Foundry lets modules replace pictures but not text files, and shows them in its file browser.
 */

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** By the rules of PNG, these capitals mean: not needed to see the picture, private, and safe to copy along. */
const NAME = "epSt";

interface Chunk {
  name: string;
  from: number;
  to: number;
}

function chunksOf(png: Uint8Array): Chunk[] | null {
  if (SIGNATURE.some((byte, i) => png[i] !== byte)) return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks: Chunk[] = [];
  for (let at = 8; at + 12 <= png.length; ) {
    const to = at + 12 + view.getUint32(at);
    if (to > png.length) return null;
    const name = String.fromCharCode(...png.subarray(at + 4, at + 8));
    chunks.push({ name, from: at, to });
    if (name === "IEND") return chunks;
    at = to;
  }
  return null;
}

/** Put text into a picture, instead of any that is already there. Null if it isn't a PNG. */
export function putText(png: Uint8Array, text: string): Uint8Array<ArrayBuffer> | null {
  const chunks = chunksOf(png);
  if (!chunks) return null;
  const data = new TextEncoder().encode(text);
  const box = new Uint8Array(12 + data.length);
  const view = new DataView(box.buffer);
  view.setUint32(0, data.length);
  box.set([...NAME].map((c) => c.charCodeAt(0)), 4);
  box.set(data, 8);
  view.setUint32(8 + data.length, checksum(box.subarray(4, 8 + data.length)));
  const parts = [png.subarray(0, 8), ...chunks.flatMap(({ name, from, to }) => (name === NAME ? [] : name === "IEND" ? [box, png.subarray(from, to)] : [png.subarray(from, to)]))];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The text in a picture, or null if there is none. */
export function textIn(png: Uint8Array): string | null {
  const chunk = chunksOf(png)?.find(({ name }) => name === NAME);
  if (!chunk) return null;
  const inside = png.subarray(chunk.from + 4, chunk.to - 4);
  const sum = new DataView(png.buffer, png.byteOffset + chunk.to - 4, 4).getUint32(0);
  return sum === checksum(inside) ? new TextDecoder().decode(inside.subarray(4)) : null;
}

let table: Uint32Array | undefined;

/** CRC-32, as PNG wants it. */
function checksum(bytes: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

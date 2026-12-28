import type { Clip } from "./clip";
import { isScatter, isThing, type Piece } from "./mix";
import { prepareOp } from "./prepare";
import type { Op, Paint } from "./types";

/** Stamps on their way to another world, as a file. */

interface Packed {
  name: string;
  clip: Clip;
  thumb: string;
}

const FORMAT = "express-painter-stamps";

export const packStamps = (stamps: readonly Packed[], files: Record<string, string>) => ({ format: FORMAT, version: 1, stamps, files });

const pathOf = (paint: Paint | undefined): string[] => (paint && /^(img|pic):/.test(paint) ? [paint.slice(4)] : []);

/** The pictures that something needs. */
export const filesIn = (op: Op): string[] =>
  isScatter(op) ? op.mix.flatMap((piece) => (isThing(piece) ? pathOf(piece.paint) : piece.ops.flatMap(filesIn))) : (op.k === "stroke" ? pathOf(op.paint) : [...pathOf(op.fill), ...pathOf(op.line)]);

/** The same thing, with its pictures in another place. */
export function withFiles<T extends Op>(op: T, places: ReadonlyMap<string, string>): T {
  const moved = (paint: Paint): Paint => {
    const [path] = pathOf(paint);
    return path ? paint.slice(0, 4) + (places.get(path) ?? path) : paint;
  };
  if (isScatter(op)) {
    const mix = op.mix.map((piece): Piece =>
      isThing(piece) ? { ...piece, paint: moved(piece.paint) } : { ...piece, ops: piece.ops.map((op) => withFiles(op, places)) });
    return { ...op, mix };
  }
  if (op.k === "stroke") return { ...op, paint: moved(op.paint) };
  return { ...op, ...(op.fill && { fill: moved(op.fill) }), ...(op.line && { line: moved(op.line) }) };
}

const PICTURE = /^data:image\/(webp|png|jpeg);base64,[\w+/=]*$/;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Read such a file. Files come from anywhere, so nothing in it is taken for granted. Null if it isn't one. */
export function unpackStamps(text: string): { stamps: Packed[]; files: Record<string, string> } | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data) || data.format !== FORMAT || !Array.isArray(data.stamps)) return null;
  const stamps = data.stamps.flatMap((v) => readStamp(v) ?? []);
  const files = Object.entries(isRecord(data.files) ? data.files : {}).filter((f): f is [string, string] => typeof f[1] === "string" && PICTURE.test(f[1]));
  return stamps.length ? { stamps, files: Object.fromEntries(files) } : null;
}

/** A stamp from anywhere, or null if it isn't one. */
export const readStamp = (v: unknown): Packed | null =>
  isStamp(v) ? { name: v.name.slice(0, 100), clip: v.clip, thumb: PICTURE.test(v.thumb) ? v.thumb : "" } : null;

function isStamp(v: unknown): v is Packed {
  if (!isRecord(v) || typeof v.name !== "string" || typeof v.thumb !== "string" || !isRecord(v.clip)) return false;
  const { ops, grid, outline, walls } = v.clip;
  const isPoint = (p: unknown) => isRecord(p) && Number.isFinite(p.x) && Number.isFinite(p.y);
  const isWall = (w: unknown) => isRecord(w) && Array.isArray(w.c) && w.c.length === 4 && w.c.every(Number.isFinite);
  return (
    typeof grid === "number" && grid > 0 && Array.isArray(ops) && ops.every(isOp) &&
    (outline === undefined || (Array.isArray(outline) && outline.length > 2 && outline.every(isPoint))) &&
    (walls === undefined || (Array.isArray(walls) && walls.every(isWall))) && (ops.length > 0 || !!(walls as unknown[] | undefined)?.length)
  );
}

const isPiece = (v: unknown): boolean =>
  isRecord(v) && ["w", "h", "share"].every((key) => Number.isFinite(v[key])) &&
  (typeof v.thing === "string" ? typeof v.paint === "string" : Array.isArray(v.ops) && v.ops.every(isOp));

function isOp(v: unknown): v is Op {
  if (!isRecord(v) || typeof v.pts !== "string" || !["t", "a", "soft"].every((key) => Number.isFinite(v[key]))) return false;
  if (!["dx", "dy", "r"].every((key) => v[key] === undefined || Number.isFinite(v[key]))) return false;
  if (!["fill", "line", "text", "font"].every((key) => v[key] === undefined || typeof v[key] === "string")) return false;
  if (v.k === "stroke" ? !Number.isFinite(v.size) || typeof v.paint !== "string" : v.k !== "shape" || !Number.isFinite(v.width)) return false;
  if (!["seed", "vary", "angle", "turn"].every((key) => v[key] === undefined || Number.isFinite(v[key]))) return false;
  if (v.brush === "scatter" ? !(Array.isArray(v.mix) && v.mix.every(isPiece)) : v.mix !== undefined) return false;
  if (v.cuts !== undefined && !(Array.isArray(v.cuts) && v.cuts.every(isOp))) return false;
  try {
    const { x, y, w, h } = prepareOp("", v as unknown as Op).bounds;
    return [x, y, w, h].every(Number.isFinite);
  } catch {
    return false;
  }
}

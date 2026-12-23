import type { Point } from "./types";

/**
 * Strokes are stored as delta-encoded varints in base64. A 100-point stroke takes roughly 300 bytes,
 * against 3 KB or more as JSON, and Foundry can clone and diff it as a single string.
 */
const PRECISION = 8; // 1/8 px
const HAS_PRESSURE = 1;

export function encodePoints(points: readonly Point[]): string {
  const pressure = points.length > 0 && points.every((p) => p.p !== undefined);
  const bytes: number[] = [pressure ? HAS_PRESSURE : 0];
  let px = 0;
  let py = 0;
  for (const point of points) {
    const x = Math.round(point.x * PRECISION);
    const y = Math.round(point.y * PRECISION);
    writeVarint(bytes, x - px);
    writeVarint(bytes, y - py);
    if (pressure) bytes.push(Math.round(Math.min(Math.max(point.p!, 0), 1) * 255));
    px = x;
    py = y;
  }
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodePoints(encoded: string): Point[] {
  const binary = atob(encoded);
  const pressure = binary.charCodeAt(0) === HAS_PRESSURE;
  const points: Point[] = [];
  let i = 1;
  let x = 0;
  let y = 0;
  const read = () => {
    let value = 0;
    let factor = 1;
    let byte: number;
    do {
      byte = binary.charCodeAt(i++);
      value += (byte & 127) * factor;
      factor *= 128;
    } while (byte & 128);
    return value % 2 ? -(value + 1) / 2 : value / 2;
  };
  while (i < binary.length) {
    x += read();
    y += read();
    const point: Point = { x: x / PRECISION, y: y / PRECISION };
    if (pressure) point.p = binary.charCodeAt(i++) / 255;
    points.push(point);
  }
  return points;
}

function writeVarint(bytes: number[], signed: number): void {
  let value = signed < 0 ? -signed * 2 - 1 : signed * 2;
  while (value > 127) {
    bytes.push((value % 128) | 128);
    value = Math.floor(value / 128);
  }
  bytes.push(value);
}

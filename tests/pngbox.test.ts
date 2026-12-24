import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { putText, textIn } from "../src/core/pngbox";

function chunk(name: string, data: Uint8Array): Uint8Array {
  const body = Buffer.concat([Buffer.from(name), data]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}
const png = new Uint8Array(Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])),
  chunk("IDAT", deflateSync(Buffer.alloc(5))), chunk("IEND", Buffer.alloc(0)),
]));

describe("text in a picture", () => {
  it("comes back as it was", () => {
    const text = JSON.stringify({ name: "Świątynia 🌲", long: "x".repeat(200_000) });
    expect(textIn(putText(png, text)!)).toBe(text);
  });

  it("is replaced and not piled up, and the picture stays the same", () => {
    const once = putText(png, "first")!;
    const twice = putText(once, "other")!;
    expect(textIn(twice)).toBe("other");
    expect(twice).toHaveLength(once.length);
    // Without its text it is the old file again, byte for byte.
    expect(Buffer.concat([twice.subarray(0, -12 - 12 - 5), twice.subarray(-12)]).equals(Buffer.from(png))).toBe(true);
  });

  it("has a checksum that other programs accept", () => {
    const full = Buffer.from(putText(png, "hello")!);
    const at = full.indexOf("epSt");
    expect(full.readUInt32BE(at + 4 + 5)).toBe(crc32(full.subarray(at, at + 4 + 5)));
  });

  it("isn't found in anything else", () => {
    expect(textIn(png)).toBeNull();
    expect(textIn(new Uint8Array(3))).toBeNull();
    expect(putText(new Uint8Array(40), "x")).toBeNull();
    const broken = putText(png, "hello")!;
    broken[broken.length - 20]! ^= 1;
    expect(textIn(broken)).toBeNull();
    expect(textIn(putText(png, "hello")!.subarray(0, -15))).toBeNull();
  });
});

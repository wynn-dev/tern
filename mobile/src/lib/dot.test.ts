import type { Shape } from "./accountMark";
import { describe, expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import { base64, dotImage, png, rgbOf } from "./dot";

/** The PNG's chunks, as a decoder reads them. */
function chunks(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset);
  const out: { type: string; data: Uint8Array }[] = [];
  for (let o = 8; o < bytes.length; ) {
    const len = dv.getUint32(o);
    out.push({ type: String.fromCharCode(...bytes.subarray(o + 4, o + 8)), data: bytes.subarray(o + 8, o + 8 + len) });
    o += 12 + len;
  }
  return out;
}

describe("account colour dots", () => {
  test("reads #rgb and #rrggbb, and nothing else", () => {
    expect(rgbOf("#6366f1")).toEqual([0x63, 0x66, 0xf1]);
    expect(rgbOf("#0f8")).toEqual([0, 0xff, 0x88]);
    expect(rgbOf("indigo")).toBeNull();
    expect(dotImage("rgb(1,2,3)")).toBeNull();
  });

  test("base64 matches the platform's", () => {
    for (const s of ["", "a", "ab", "abc", "abcd", "\u0000ÿ\u0080"]) {
      const bytes = new Uint8Array([...s].map((c) => c.charCodeAt(0)));
      expect(base64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    }
  });

  test("a valid PNG: signature, header, data a real inflater reads", () => {
    const bytes = png(3, 2, (x, y) => [x * 10, y * 10, 7, 255]);
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const [ihdr, idat, iend] = chunks(bytes);
    expect([ihdr.type, idat.type, iend.type]).toEqual(["IHDR", "IDAT", "IEND"]);
    const raw = inflateSync(idat.data);
    expect(raw.length).toBe(2 * (1 + 3 * 4));
    // row 1, pixel 2: after row 0 (13 bytes) and row 1's filter byte
    expect([...raw.subarray(13 + 1 + 8, 13 + 1 + 12)]).toEqual([20, 10, 7, 255]);
  });

  test("the dot is the account's colour in the middle and clear at the corners, at 3x", () => {
    const src = dotImage("#ec4899")!;
    expect(src).toMatchObject({ width: 18, height: 18, scale: 3 });
    const bytes = new Uint8Array(Buffer.from(src.uri.replace(/^data:image\/png;base64,/, ""), "base64"));
    const raw = inflateSync(chunks(bytes)[1].data);
    const w = 54;
    const at = (x: number, y: number) => [...raw.subarray(y * (1 + w * 4) + 1 + x * 4, y * (1 + w * 4) + 1 + x * 4 + 4)];
    expect(at(27, 27)).toEqual([0xec, 0x48, 0x99, 255]);
    expect(at(0, 0)[3]).toBe(0);
    expect(at(27, 8)[3]).toBe(0);
    // the same colour is drawn once
    expect(dotImage("#EC4899")).toBe(src);
  });
  test("without colour, each account's shape is drawn: filled in the middle but for the ring, each its own outline", () => {
    const alpha = (shape: Shape) => {
      const src = dotImage("#ec4899", shape)!;
      const bytes = new Uint8Array(Buffer.from(src.uri.replace(/^data:image\/png;base64,/, ""), "base64"));
      const raw = inflateSync(chunks(bytes)[1].data);
      return (x: number, y: number) => raw[y * (1 + 54 * 4) + 1 + x * 4 + 3];
    };
    const shapes = ["circle", "square", "triangle", "diamond", "ring"] as const;
    for (const s of shapes) expect(alpha(s)(27, 27)).toBe(s === "ring" ? 0 : 255);
    // a square fills a corner of the dot's box that a circle leaves clear; a diamond leaves it clear too
    expect(alpha("square")(13, 13)).toBe(255);
    expect(alpha("circle")(13, 13)).toBe(0);
    expect(alpha("diamond")(13, 13)).toBe(0);
    // a triangle is wide at its foot and a point at its top
    expect(alpha("triangle")(10, 40)).toBeGreaterThan(200);
    expect(alpha("triangle")(16, 12)).toBe(0);
    // the ring is drawn round its edge
    expect(alpha("ring")(27, 11)).toBe(255);
    // each shape and colour is drawn once
    expect(dotImage("#ec4899", "square")).toBe(dotImage("#ec4899", "square"));
    expect(dotImage("#ec4899", "square")).not.toBe(dotImage("#ec4899"));
  });
});

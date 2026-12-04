/**
 * An account's colour as a menu item's image: a filled dot, as Mail and Calendar mark accounts and calendars in their
 * menus. A toolbar menu takes an SF Symbol (tinted with the menu's colour, never the account's) or an image source, so
 * the dot is drawn here as a small PNG, in a data URI the image loader reads as it would a file.
 */

import type { Shape } from "./accountMark";

/** The canvas, in points: a menu item's image well, with the dot in its middle the size of Settings' account dots. */
const BOX = 18;
const DOT = 12;
const SCALE = 3;

/** `#rgb` or `#rrggbb` as [r, g, b], or null. */
export function rgbOf(color: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

const made = new Map<string, { uri: string; width: number; height: number; scale: number }>();

/**
 * The dot's image source for `color`; null for a colour it can't read (the menu then shows its plain symbol). With
 * Differentiate Without Color on, the account's `shape` (lib/accountMark) instead of a dot.
 */
export function dotImage(color: string, shape: Shape = "circle") {
  const rgb = rgbOf(color);
  if (!rgb) return null;
  const key = `${rgb.join(",")}:${shape}`;
  let src = made.get(key);
  if (!src) {
    src = { uri: `data:image/png;base64,${base64(png(BOX * SCALE, BOX * SCALE, (x, y) => dotPixel(x, y, rgb, shape)))}`, width: BOX, height: BOX, scale: SCALE };
    made.set(key, src);
  }
  return src;
}

/**
 * How far a point (in points, from the box's middle) is outside the shape: negative inside. Each is sized to look as
 * big as the 12 pt dot beside the others, as SF Symbols' own shapes are.
 */
export function shapeDistance(shape: Shape, x: number, y: number): number {
  const r = DOT / 2;
  switch (shape) {
    case "square": {
      // a square with softened corners, a little smaller than the dot as it fills more of its box
      const half = r * 0.88, corner = 1.5;
      const qx = Math.abs(x) - (half - corner), qy = Math.abs(y) - (half - corner);
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - corner;
    }
    case "diamond":
      return (Math.abs(x) + Math.abs(y) - r * 1.25) / Math.SQRT2;
    case "triangle": {
      // pointing up, raised a little so its weight, not its box, sits in the middle
      const h = r * 2.1, w = h / Math.sqrt(3);
      const ty = y + h * 0.08;
      const slant = Math.hypot(h, w);
      return Math.max(ty - h / 2, (h * Math.abs(x) - w * ty - (w * h) / 2) / slant);
    }
    case "ring":
      return Math.abs(Math.hypot(x, y) - (r - 1)) - 1;
    default:
      return Math.hypot(x, y) - r;
  }
}

/** One pixel of the mark: its colour, with the edge smoothed over a pixel's width. */
function dotPixel(x: number, y: number, [r, g, b]: [number, number, number], shape: Shape): [number, number, number, number] {
  const c = (BOX * SCALE) / 2;
  const d = shapeDistance(shape, (x + 0.5 - c) / SCALE, (y + 0.5 - c) / SCALE) * SCALE;
  const a = Math.max(0, Math.min(1, 0.5 - d));
  return [r, g, b, Math.round(a * 255)];
}

// ---- a minimal PNG: 8-bit RGBA, no filter, deflate's stored blocks (a few kB, drawn once per colour)

export function png(w: number, h: number, pixel: (x: number, y: number) => [number, number, number, number]): Uint8Array {
  const raw = new Uint8Array(h * (1 + w * 4));
  let o = 0;
  for (let y = 0; y < h; y++) {
    raw[o++] = 0;
    for (let x = 0; x < w; x++) for (const v of pixel(x, y)) raw[o++] = v;
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlibStored(raw)), chunk("IEND", new Uint8Array(0))]);
}

function zlibStored(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  for (let i = 0; i < data.length || i === 0; i += 0xffff) {
    const block = data.subarray(i, i + 0xffff);
    const last = i + 0xffff >= data.length ? 1 : 0;
    parts.push(new Uint8Array([last, block.length & 0xff, block.length >> 8, ~block.length & 0xff, (~block.length >> 8) & 0xff]), block);
    if (last) break;
  }
  let a = 1, b = 0;
  for (const v of data) {
    a = (a + v) % 65521;
    b = (b + a) % 65521;
  }
  parts.push(u32(((b << 16) | a) >>> 0));
  return concat(parts);
}

let table: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const v of bytes) c = table[(c ^ v) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typed = concat([new Uint8Array([...type].map((c) => c.charCodeAt(0))), data]);
  return concat([u32(data.length), typed, u32(crc32(typed))]);
}

const u32 = (n: number) => new Uint8Array([n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s += ABC[n >> 18] + ABC[(n >> 12) & 63] + (i + 1 < bytes.length ? ABC[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? ABC[n & 63] : "=");
  }
  return s;
}

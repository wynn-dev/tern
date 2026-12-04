import type { SFSymbol } from "expo-symbols";
import { attachmentKind, isSvg } from "./format";

type Named = { filename: string; mimeType: string; size: number };

/**
 * How the viewer shows an attachment: a photo (fitted, pinched to zoom), a drawing (an SVG, which the image view
 * can't draw), a page (what Safari shows: a PDF, an Office or iWork file, text, a video), or none: a kind the phone
 * has nothing to show with (a zip, an invite file, an unknown type), which it offers to share instead.
 */
export function previewOf(a: Named): "photo" | "drawing" | "page" | "none" {
  if (isSvg(a)) return "drawing";
  switch (attachmentKind(a)) {
    case "image":
      return "photo";
    case "archive":
    case "calendar":
    case "file":
      return "none";
    default:
      return "page";
  }
}

/**
 * Does the viewer keep a page's preview drawn while it's beside the one in view? Yes, so a swipe back finds it ready;
 * but a video or a song only on its own page: swiped away, it goes, rather than playing on unseen.
 */
export function keepsBeside(a: Named): boolean {
  const kind = attachmentKind(a);
  return kind !== "video" && kind !== "audio";
}

/** Past this, an attachment's row keeps its icon: a thumbnail isn't worth a big download over a phone's data. */
export const THUMB_MAX = 10 * 1024 * 1024;

/**
 * While data is dear (cellular, a hotspot, Low Data Mode), a row fetches a file for its thumbnail only this small, as
 * Mail leaves a big attachment for a tap there. A picture already on the phone shows whatever the size.
 */
export const THUMB_DEAR_MAX = 1024 * 1024;

/** May a row (or the viewer, ahead of a swipe) fetch this file without being asked to: up to 10 MB on Wi-Fi, 1 MB while data is dear. */
export const fetchesUnasked = (a: Named, dear: boolean) => a.size <= (dear ? THUMB_DEAR_MAX : THUMB_MAX);

/** Kinds Quick Look draws a thumbnail of: a document's first page, a sheet, a slide, a video's frame, a drawing. */
const PAGES = new Set(["pdf", "document", "spreadsheet", "presentation", "video"]);

/**
 * What an attachment's row shows in place of its kind's icon, as Mail's and Files' do: a photo's picture, or a page
 * (a PDF's or a document's first page, a video's frame) as Quick Look draws it. A file too big to fetch for that,
 * and kinds with nothing to draw (a zip, an invite, a song), keep the icon.
 */
export function thumbOf(a: Named): "photo" | "page" | null {
  if (a.size > THUMB_MAX) return null;
  const kind = attachmentKind(a);
  if (kind === "image") return isSvg(a) ? "page" : "photo";
  return PAGES.has(kind) ? "page" : null;
}

/**
 * A page's thumbnail fitted in a square `box` points wide at its own shape, as Files draws a document: a portrait page
 * stands in it at full height, a slide lies across it at full width. Unknown sizes fill the box.
 */
export function fitIn(width: number, height: number, box: number): { width: number; height: number } {
  if (!(width > 0 && height > 0)) return { width: box, height: box };
  const k = box / Math.max(width, height);
  return { width: Math.round(width * k), height: Math.round(height * k) };
}

export type AttachmentItem = { id: "look" | "share" | "photos" | "save" | "copy"; title: string; icon: SFSymbol };

/**
 * What the photo library takes of an attachment, as Mail's Save Image and Save Video offer: a picture (not a drawing,
 * an SVG), or a video Photos plays (QuickTime or MPEG-4); null for the rest.
 */
export function toPhotos(a: { filename: string; mimeType: string }): "photo" | "video" | null {
  const kind = attachmentKind(a);
  if (kind === "image") return isSvg(a) ? null : "photo";
  if (kind === "video") return /^video\/(quicktime|mp4|x-m4v)$/i.test(a.mimeType) || /\.(mov|mp4|m4v)$/i.test(a.filename) ? "video" : null;
  return null;
}

/**
 * An attachment row's long-press menu, as Mail's: Quick Look, then what to do with the file. Save to Files and Copy
 * need the app's own Quick Look module (`native`); without it, Share's sheet has both. Save to Photos, for a photo or
 * a video, needs the module's `photos` too (builds from before it lack it). Copy is for a picture only.
 */
export function attachmentMenu(a: Named, native: boolean, photos = native): AttachmentItem[] {
  return [
    { id: "look", title: "Quick Look", icon: "eye" },
    { id: "share", title: "Share", icon: "square.and.arrow.up" },
    ...(native && photos && toPhotos(a) ? [{ id: "photos", title: "Save to Photos", icon: "square.and.arrow.down" } as const] : []),
    ...(native ? [{ id: "save", title: "Save to Files", icon: "folder" } as const] : []),
    ...(native && attachmentKind(a) === "image" && !isSvg(a) ? [{ id: "copy", title: "Copy", icon: "doc.on.doc" } as const] : []),
  ];
}

/**
 * Does the viewer's page `i` fetch its file while `at` is showing? The one showing always does; the ones either side
 * do when they're small, so a swipe through photos lands on a photo, not a spinner. A big file waits to be looked at,
 * and while data is (`dear`), so does any but a small one.
 */
export const fetches = (i: number, at: number, a: Named, dear = false) => i === at || (Math.abs(i - at) === 1 && fetchesUnasked(a, dear));

/** The viewer's place in a mail's attachments, as Photos says it: "3 of 11"; nothing for one alone. */
export const placeIn = (i: number, n: number) => (n > 1 ? `${i + 1} of ${n}` : "");

/**
 * The page a swipe came to rest on, from how far the pager has scrolled. Rounded, and kept in range: the pager
 * bounces past either end.
 */
export const pageAt = (x: number, width: number, n: number) => (width > 0 ? Math.min(n - 1, Math.max(0, Math.round(x / width))) : 0);

/**
 * One fetch per key at a time: a row's thumbnail and the viewer asking for the same file share the one download,
 * rather than racing two into the same place. Settled, the key is free again (an error can be tried again).
 */
export function sharing<T>() {
  const going = new Map<string, Promise<T>>();
  return (key: string, start: () => Promise<T>): Promise<T> => {
    const now = going.get(key);
    if (now) return now;
    const p = start().finally(() => going.delete(key));
    going.set(key, p);
    return p;
  };
}

/** What a file is, in a word or two, for one the viewer can't show: "ZIP archive", "Calendar invite", "DAT file". */
export function kindName(a: { filename: string; mimeType: string }): string {
  const ext = /\.([a-z0-9]{1,6})$/i.exec(a.filename)?.[1]?.toUpperCase();
  switch (attachmentKind(a)) {
    case "archive":
      return `${ext ?? "ZIP"} archive`;
    case "calendar":
      return "Calendar invite";
    default:
      return ext ? `${ext} file` : "File";
  }
}

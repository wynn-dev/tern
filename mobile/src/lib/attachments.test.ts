import { expect, test } from "bun:test";
import { attachmentMenu, toPhotos, fetches, fitIn, keepsBeside, kindName, pageAt, placeIn, previewOf, sharing, THUMB_DEAR_MAX, THUMB_MAX, thumbOf, fetchesUnasked } from "./attachments";

const f = (filename: string, mimeType: string, size = 100_000) => ({ filename, mimeType, size });

test("the viewer shows what the phone can draw, and offers the rest to share", () => {
  expect(previewOf(f("Lobby.jpg", "image/jpeg"))).toBe("photo");
  expect(previewOf(f("chart.svg", "image/svg+xml"))).toBe("drawing");
  expect(previewOf(f("contract.pdf", "application/pdf"))).toBe("page");
  expect(previewOf(f("Q4.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))).toBe("page");
  expect(previewOf(f("Terrace.mov", "video/quicktime"))).toBe("page");
  // a zip used to open in the page view and say "Couldn't open"
  expect(previewOf(f("Floor plans.zip", "application/zip"))).toBe("none");
  expect(previewOf(f("invite.ics", "text/calendar"))).toBe("none");
  expect(previewOf(f("blob", "application/octet-stream"))).toBe("none");
});

test("rows show a photo's picture and a document's page, never a big file's or a kind with nothing to draw", () => {
  expect(thumbOf(f("Lobby.jpg", "image/jpeg"))).toBe("photo");
  expect(thumbOf(f("IMG_2041.HEIC", "application/octet-stream"))).toBe("photo");
  // a PDF's first page, as Quick Look draws it (a web view painted nothing at a row's size)
  expect(thumbOf(f("contract.pdf", "application/pdf"))).toBe("page");
  expect(thumbOf(f("notes.docx", "application/msword"))).toBe("page");
  expect(thumbOf(f("Q4.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))).toBe("page");
  expect(thumbOf(f("Deck.key", "application/octet-stream"))).toBe("page");
  expect(thumbOf(f("clip.mov", "video/quicktime"))).toBe("page");
  // the image view can't draw an SVG; Quick Look can
  expect(thumbOf(f("chart.svg", "image/svg+xml"))).toBe("page");
  expect(thumbOf(f("Floor plans.zip", "application/zip"))).toBeNull();
  expect(thumbOf(f("invite.ics", "text/calendar"))).toBeNull();
  expect(thumbOf(f("memo.m4a", "audio/mp4"))).toBeNull();
  expect(thumbOf(f("panorama.jpg", "image/jpeg", THUMB_MAX + 1))).toBeNull();
  expect(thumbOf(f("contract.pdf", "application/pdf", THUMB_MAX + 1))).toBeNull();
  expect(thumbOf(f("panorama.jpg", "image/jpeg", THUMB_MAX))).toBe("photo");
});

test("a page's thumbnail keeps its shape in the row's square", () => {
  // an A4 page stands at full height; a slide lies at full width
  expect(fitIn(84, 120, 40)).toEqual({ width: 28, height: 40 });
  expect(fitIn(160, 90, 40)).toEqual({ width: 40, height: 23 });
  expect(fitIn(0, 0, 40)).toEqual({ width: 40, height: 40 });
});

test("an attachment's long-press menu: Quick Look, Share, Save to Files, and Copy for a picture", () => {
  const ids = (a: Parameters<typeof attachmentMenu>[0], native = true, photos = native) => attachmentMenu(a, native, photos).map((i) => i.id);
  expect(ids(f("Lobby.jpg", "image/jpeg"))).toEqual(["look", "share", "photos", "save", "copy"]);
  expect(ids(f("Terrace.mov", "video/quicktime"))).toEqual(["look", "share", "photos", "save"]);
  expect(ids(f("contract.pdf", "application/pdf"))).toEqual(["look", "share", "save"]);
  expect(ids(f("chart.svg", "image/svg+xml"))).toEqual(["look", "share", "save"]);
  // a build without the Quick Look module: Share's sheet saves and copies
  expect(ids(f("Lobby.jpg", "image/jpeg"), false)).toEqual(["look", "share"]);
  // a build from before Save to Photos, running newer JavaScript: no item that would do nothing
  expect(ids(f("Lobby.jpg", "image/jpeg"), true, false)).toEqual(["look", "share", "save", "copy"]);
});

test("Save to Photos takes pictures and the videos Photos plays, nothing else", () => {
  expect(toPhotos(f("Lobby.jpg", "image/jpeg"))).toBe("photo");
  expect(toPhotos(f("IMG_0042.HEIC", "image/heic"))).toBe("photo");
  expect(toPhotos(f("chart.svg", "image/svg+xml"))).toBeNull();
  expect(toPhotos(f("Terrace.mov", "video/quicktime"))).toBe("video");
  expect(toPhotos(f("clip.mp4", "application/octet-stream"))).toBe("video");
  expect(toPhotos(f("old.avi", "video/x-msvideo"))).toBeNull();
  expect(toPhotos(f("contract.pdf", "application/pdf"))).toBeNull();
});

test("the viewer fetches the page in view, and the small ones either side of it", () => {
  const small = f("a.jpg", "image/jpeg");
  const big = f("Terrace.mov", "video/quicktime", 148_220_412);
  expect(fetches(3, 3, big)).toBe(true);
  expect(fetches(2, 3, small)).toBe(true);
  expect(fetches(4, 3, small)).toBe(true);
  expect(fetches(4, 3, big)).toBe(false);
  expect(fetches(5, 3, small)).toBe(false);
});

test("while data is dear, only a small file is fetched for a thumbnail or ahead of a swipe", () => {
  const pdf = (size: number) => f("contract.pdf", "application/pdf", size);
  // Wi-Fi: anything up to 10 MB draws its thumbnail
  expect(fetchesUnasked(pdf(THUMB_MAX), false)).toBe(true);
  expect(fetchesUnasked(pdf(THUMB_MAX + 1), false)).toBe(false);
  // cellular or Low Data Mode: a 4 MB deck keeps its icon until it's opened, a 300 KB PDF still draws
  expect(fetchesUnasked(pdf(4_000_000), true)).toBe(false);
  expect(fetchesUnasked(pdf(300_000), true)).toBe(true);
  expect(fetchesUnasked(pdf(THUMB_DEAR_MAX), true)).toBe(true);
  // the viewer: the page in view always comes; a 4 MB neighbour waits for the swipe while data is dear
  expect(fetches(3, 3, pdf(4_000_000), true)).toBe(true);
  expect(fetches(4, 3, pdf(4_000_000), true)).toBe(false);
  expect(fetches(4, 3, pdf(4_000_000), false)).toBe(true);
  expect(fetches(4, 3, pdf(300_000), true)).toBe(true);
});

test("the page a swipe rests on, and where it is in the mail's attachments", () => {
  expect(pageAt(0, 390, 11)).toBe(0);
  expect(pageAt(780, 390, 11)).toBe(2);
  expect(pageAt(800, 390, 11)).toBe(2);
  // past either end in a bounce, and before the pager has its width
  expect(pageAt(-40, 390, 11)).toBe(0);
  expect(pageAt(390 * 12, 390, 11)).toBe(10);
  expect(pageAt(500, 0, 11)).toBe(0);
  expect(placeIn(2, 11)).toBe("3 of 11");
  expect(placeIn(0, 1)).toBe("");
});

test("a thumbnail and the viewer asking for the same file share one download", async () => {
  const once = sharing<string>();
  let started = 0;
  let finish!: (v: string) => void;
  const start = () => {
    started++;
    return new Promise<string>((done) => (finish = done));
  };
  const a = once("x", start);
  const b = once("x", start);
  expect(started).toBe(1);
  finish("file");
  expect(await a).toBe("file");
  expect(await b).toBe("file");
  // settled, the next ask fetches again (after a failure, Try Again can)
  void once("x", start);
  expect(started).toBe(2);
});

test("a failed download frees its file for another try", async () => {
  const once = sharing<string>();
  await expect(once("y", () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
  expect(await once("y", async () => "ok")).toBe("ok");
});

test("a file the viewer can't show says what it is", () => {
  expect(kindName(f("Floor plans.zip", "application/zip"))).toBe("ZIP archive");
  expect(kindName(f("invite.ics", "text/calendar"))).toBe("Calendar invite");
  expect(kindName(f("dump.dat", "application/octet-stream"))).toBe("DAT file");
  expect(kindName(f("blob", "application/octet-stream"))).toBe("File");
});

test("a video or a song beside the page in view is put away, so it doesn't play on unseen; a PDF stays drawn", () => {
  expect(keepsBeside({ filename: "Terrace at sunset.mov", mimeType: "video/quicktime", size: 1 })).toBe(false);
  expect(keepsBeside({ filename: "voice memo.m4a", mimeType: "audio/mp4", size: 1 })).toBe(false);
  expect(keepsBeside({ filename: "contract.pdf", mimeType: "application/pdf", size: 1 })).toBe(true);
  expect(keepsBeside({ filename: "notes.txt", mimeType: "text/plain", size: 1 })).toBe(true);
});

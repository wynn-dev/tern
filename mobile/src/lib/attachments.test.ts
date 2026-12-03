import { expect, test } from "bun:test";
import { fetches, keepsBeside, kindName, pageAt, placeIn, previewOf, sharing, THUMB_MAX, thumbOf } from "./attachments";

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

test("rows show a photo's picture and a PDF's page, never a big file's or another kind's", () => {
  expect(thumbOf(f("Lobby.jpg", "image/jpeg"))).toBe("photo");
  expect(thumbOf(f("IMG_2041.HEIC", "application/octet-stream"))).toBe("photo");
  // a PDF keeps its icon: a web view paints nothing for its page at a row's size
  expect(thumbOf(f("contract.pdf", "application/pdf"))).toBeNull();
  expect(thumbOf(f("chart.svg", "image/svg+xml"))).toBeNull();
  expect(thumbOf(f("notes.docx", "application/msword"))).toBeNull();
  expect(thumbOf(f("panorama.jpg", "image/jpeg", THUMB_MAX + 1))).toBeNull();
  expect(thumbOf(f("panorama.jpg", "image/jpeg", THUMB_MAX))).toBe("photo");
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

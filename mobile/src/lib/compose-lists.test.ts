import { expect, test } from "bun:test";
import { continueList, fitting, listAt, MAX_ATTACHMENTS, nextPhoto, photoName, toggleList } from "./compose";

const at = (text: string, i: number) => ({ start: i, end: i });

test("the list button makes the cursor's line a list item, and again makes it plain", () => {
  const one = toggleList("Milk", at("Milk", 4), "bullet");
  expect(one).toEqual({ text: "• Milk", selection: { start: 6, end: 6 } });
  expect(toggleList(one.text, one.selection, "bullet")).toEqual({ text: "Milk", selection: { start: 4, end: 4 } });
  // an empty body starts a list with the cursor after the bullet
  expect(toggleList("", at("", 0), "number")).toEqual({ text: "1. ", selection: { start: 3, end: 3 } });
});

test("a selection over lines numbers each, and switches a bulleted list to numbers", () => {
  const text = "Hi\nMilk\nEggs\nBye";
  const r = toggleList(text, { start: 4, end: 10 }, "number");
  expect(r.text).toBe("Hi\n1. Milk\n2. Eggs\nBye");
  expect(r.text.slice(r.selection.start, r.selection.end)).toBe("ilk\n2. Eg");
  expect(toggleList("• Milk\n• Eggs", { start: 0, end: 13 }, "number").text).toBe("1. Milk\n2. Eggs");
  expect(listAt("Hi\n1. Milk", 10)).toBe("number");
  expect(listAt("Hi\n1. Milk", 2)).toBeNull();
});

test("return in a list carries it on; return on an empty item ends it", () => {
  expect(continueList("• Milk", "• Milk\n", 6)).toEqual({ text: "• Milk\n• ", selection: { start: 9, end: 9 } });
  expect(continueList("1. Milk\nRest", "1. Milk\n\nRest", 7)).toEqual({ text: "1. Milk\n2. \nRest", selection: { start: 11, end: 11 } });
  expect(continueList("• Milk\n• ", "• Milk\n• \n", 9)).toEqual({ text: "• Milk\n", selection: { start: 7, end: 7 } });
  // not a list, or not a return
  expect(continueList("Milk", "Milk\n", 4)).toBeNull();
  expect(continueList("• Milk", "• Milks", 6)).toBeNull();
  // the cursor already reported after the return, or not at all
  expect(continueList("1. Milk\nRest", "1. Milk\n\nRest", 8)?.text).toBe("1. Milk\n2. \nRest");
  expect(continueList("• Milk", "• Milk\n", 0)?.text).toBe("• Milk\n• ");
});

test("files that would take the message over 25 MB are left out, the rest attached", () => {
  const mb = 1024 * 1024;
  const r = fitting(20 * mb, [{ size: 3 * mb }, { size: 4 * mb }, { size: 1 * mb }]);
  expect(r.fit.map((f) => f.size)).toEqual([3 * mb, 1 * mb]);
  expect(r.over.map((f) => f.size)).toEqual([4 * mb]);
  expect(fitting(0, [{ size: MAX_ATTACHMENTS + 1 }]).fit).toEqual([]);
});

test("a photo keeps its name, with the extension of what it was saved as", () => {
  expect(photoName("IMG_0042.HEIC", "image/jpeg", 1)).toBe("IMG_0042.jpg");
  expect(photoName(null, "image/jpeg", 2)).toBe("Photo 2.jpg");
  expect(photoName(undefined, "video/quicktime", 1)).toBe("Video 1.mov");
  expect(photoName("scan.png", undefined, 1)).toBe("scan.png");
});

test("a photo taken with the camera gets the next number after the ones already attached", () => {
  expect(nextPhoto([])).toBe(1);
  expect(nextPhoto(["IMG_0042.jpg", "notes.pdf"])).toBe(1);
  expect(nextPhoto(["Photo 1.jpg", "IMG_0042.jpg"])).toBe(2);
  // one removed in between leaves its number unused, rather than giving a later one the same name as one still there
  expect(nextPhoto(["Photo 3.jpg", "Photo 1.jpg"])).toBe(4);
  expect(nextPhoto(["Photo album.jpg", "My Photo 2.jpg"])).toBe(1);
});

test("a body opening with a blank line: the list goes on that line, and a blank line above a list isn't in it", () => {
  expect(toggleList("\nHello", { start: 0, end: 0 }, "bullet")).toEqual({ text: "• \nHello", selection: { start: 2, end: 2 } });
  expect(listAt("Hello\n\n• Milk", 6)).toBeNull();
  expect(listAt("Hello\n\n• Milk", 7)).toBe("bullet");
  expect(listAt("\n1. Milk", 0)).toBeNull();
});

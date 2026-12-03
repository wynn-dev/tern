import { expect, test } from "bun:test";
import { DEFAULT_LINES, densityName, pinchPassed, pinchStep } from "./density";
import { bulkOffer, clampScroll, doneMany, dragPick, edgeScroll, inBatches, pickTitle, pinchHolds, rowAt } from "./select";

const frames = [
  { y: 40, height: 90 },
  { y: 130, height: 110 },
  { y: 240, height: 90 },
];

test("a point finds the row under it, and past either end the nearest one", () => {
  expect(rowAt(frames, 60)).toBe(0);
  expect(rowAt(frames, 130)).toBe(1);
  expect(rowAt(frames, 239.5)).toBe(1);
  expect(rowAt(frames, 300)).toBe(2);
  // above the first row (the scope line over the list), and past the last loaded one
  expect(rowAt(frames, 10)).toBe(0);
  expect(rowAt(frames, 900)).toBe(2);
  expect(rowAt([], 10)).toBe(-1);
});

test("a row not laid out yet (off screen) is skipped, not taken for the row at its place", () => {
  expect(rowAt([frames[0], undefined, frames[2]], 250)).toBe(2);
  expect(rowAt([undefined, frames[1]], 10)).toBe(1);
});

const keys = ["a", "b", "c", "d", "e"];

test("a drag picks every row it has passed, and going back up unpicks what it added", () => {
  const before = new Set(["e"]);
  expect([...dragPick(before, keys, 1, 3)].sort()).toEqual(["b", "c", "d", "e"]);
  // back up past where it began: only the rows between are picked, and what was picked before stays
  expect([...dragPick(before, keys, 1, 0)].sort()).toEqual(["a", "b", "e"]);
  expect([...dragPick(before, keys, 1, 1)].sort()).toEqual(["b", "e"]);
});

test("a drag begun on a picked row unpicks instead", () => {
  const before = new Set(["b", "c", "d"]);
  expect([...dragPick(before, keys, 2, 3)]).toEqual(["b"]);
  // it never changes what it was given
  expect(before.size).toBe(3);
});

test("a drag outside the rows changes nothing", () => {
  expect([...dragPick(new Set(["a"]), keys, -1, 2)]).toEqual(["a"]);
});

test("near an edge the list scrolls toward it, faster the deeper in", () => {
  expect(edgeScroll(400, 100, 800)).toBe(0);
  expect(edgeScroll(100, 100, 800)).toBe(-14);
  expect(edgeScroll(128, 100, 800)).toBe(-7);
  expect(edgeScroll(800, 100, 800)).toBe(14);
  expect(edgeScroll(1000, 100, 800)).toBe(14);
});

test("the list's content changing never lifts it from where it rests under the large title", () => {
  // iOS reports no top inset for the bars and large title, so at the top the list rests at a negative offset
  const v = { top: 0, height: 700, insetBottom: 0 };
  expect(clampScroll(-140, -140, v, 3000)).toBe(-140);
  expect(clampScroll(-140, -140, v, 200)).toBe(-140);
  // a pinch's jump may still go up to the top it knows, and no further than where it already is above it
  expect(clampScroll(-60, 40, v, 3000)).toBe(0);
  expect(clampScroll(-200, -140, v, 3000)).toBe(-140);
});

test("once the rows shrink, the list comes back to its foot rather than staying past it", () => {
  const v = { top: 0, height: 700, insetBottom: 50 };
  expect(clampScroll(2500, 2500, v, 2000)).toBe(1350);
  expect(clampScroll(900, 900, v, 2000)).toBe(900);
  // shorter than the screen: back to the top
  expect(clampScroll(300, 300, v, 400)).toBe(0);
});

test("a pinch at the top of the list keeps the top; scrolled down, it holds the row under the fingers", () => {
  expect(pinchHolds(-140)).toBe(false);
  expect(pinchHolds(0)).toBe(false);
  expect(pinchHolds(320)).toBe(true);
});

test("the title counts what's picked", () => {
  expect(pickTitle(0)).toBe("Select Messages");
  expect(pickTitle(3)).toBe("3 Selected");
});

test("the pill says what happened to how many", () => {
  expect(doneMany("archive", 3)).toBe("Archived 3 conversations");
  expect(doneMany("trash", 1)).toBe("Moved 1 conversation to Trash");
  expect(doneMany("star", 4)).toBeNull();
});

const row = (o: Partial<{ unread: number; starred: number; in_inbox: number; in_trash: number }>) => ({ unread: 0, starred: 0, in_inbox: 1, in_trash: 0, ...o });

test("bulk actions offer what changes something", () => {
  expect(bulkOffer([row({ unread: 1 }), row({})])).toEqual({ archive: "archive", trash: "trash", read: "read", star: "star" });
  expect(bulkOffer([row({ starred: 1, in_inbox: 0 })])).toEqual({ archive: "inbox", trash: "trash", read: "unread", star: "unstar" });
  expect(bulkOffer([row({ in_trash: 1, in_inbox: 0 })]).trash).toBe("untrash");
  expect(bulkOffer([]).trash).toBe("trash");
});

test("batches run a few at a time and count what failed", async () => {
  let running = 0;
  let most = 0;
  const task = (fail: boolean) => async () => {
    running++;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 2));
    running--;
    if (fail) throw new Error("no");
  };
  const failed = await inBatches([false, true, false, false, true, false, false].map(task), 3);
  expect(failed).toBe(2);
  expect(most).toBe(3);
  expect(await inBatches([])).toBe(0);
});

test("a pinch steps the preview one line at a time, and stops at either end", () => {
  expect(pinchStep(DEFAULT_LINES, 0.75)).toBe(1);
  expect(pinchStep(DEFAULT_LINES, 1.3)).toBe(3);
  expect(pinchStep(DEFAULT_LINES, 0.9)).toBe(2);
  expect(pinchStep(0, 0.5)).toBe(0);
  expect(pinchStep(3, 2)).toBe(3);
  expect(pinchPassed(0.95)).toBe(false);
  expect(pinchPassed(1.3)).toBe(true);
  expect(densityName(0)).toBe("No preview");
  expect(densityName(1)).toBe("1 line of preview");
});

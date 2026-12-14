import { expect, test } from "bun:test";
import { DEFAULT_LINES, densityName, pinchPassed, pinchStep } from "./density";
import { bulkOffer, clampScroll, doneMany, dragPick, edgeScroll, holding, inBatches, pickTitle, pinchHolds, refreshAnchor, revealScroll, rowAt, type Hold } from "./select";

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

// What the list's gestures give clampScroll: the room the bars take as UIKit's adjusted inset (the nav bar with its large
// title above, the toolbar with the search field and the home indicator below), not the scroll events' contentInset,
// which is the scroll view's own (0 here: RCTScrollViewComponentView reports `_scrollView.contentInset`).
const BARS = { top: 140, height: 700, insetBottom: 49 + 34 };

test("the list's content changing never lifts it from where it rests under the large title", () => {
  expect(clampScroll(-140, -140, BARS, 3000)).toBe(-140);
  expect(clampScroll(-140, -140, BARS, 200)).toBe(-140);
  // a pinch's jump may go up to the list's top under the bars, just short of 0 included, and no further
  expect(clampScroll(-60, 40, BARS, 3000)).toBe(-60);
  expect(clampScroll(-200, 40, BARS, 3000)).toBe(-140);
  expect(clampScroll(-200, -140, BARS, 3000)).toBe(-140);
});

test("scrolled down, a list that shrinks shorter than the screen comes back to its top under the bars, not under them", () => {
  expect(clampScroll(300, 300, BARS, 250)).toBe(-140);
});

test("once the rows shrink, the list comes back to its foot above the toolbar rather than staying past it", () => {
  const foot = 2000 - 700 + 83;
  expect(clampScroll(2500, 2500, BARS, 2000)).toBe(foot);
  expect(clampScroll(900, 900, BARS, 2000)).toBe(900);
});

test("resting at its foot above the bottom bar, a content change never pulls the list's end under the bar", () => {
  // the list at its foot with the next page's spinner showing; the page fails and the footer grows by ~22pt into
  // "Couldn't load more mail. / Try Again"
  const content = 3000;
  const foot = content - BARS.height + BARS.insetBottom;
  expect(clampScroll(foot, foot, BARS, content + 22)).toBe(foot);
  expect(clampScroll(foot, foot, BARS, content)).toBe(foot);
});

test("dragging two fingers down at the foot never scrolls the list back up", () => {
  const content = 3000;
  const foot = content - BARS.height + BARS.insetBottom;
  // the edge zone sits just above the toolbar, not under it
  const bottom = BARS.height - BARS.insetBottom;
  expect(edgeScroll(bottom - 10, BARS.top, bottom)).toBeGreaterThan(0);
  expect(edgeScroll(bottom - 60, BARS.top, bottom)).toBe(0);
  const step = edgeScroll(bottom - 10, BARS.top, bottom);
  expect(clampScroll(foot + step, foot, BARS, content)).toBe(foot);
  // and up, it starts just under the large title, not in the status bar
  expect(edgeScroll(BARS.top + 10, BARS.top, bottom)).toBeLessThan(0);
});

test("a pinch at the top of the list keeps the top; scrolled down, it holds the row under the fingers", () => {
  // folded on the iPhone Duo, the bars and the large title take 82: the list rests at -82
  expect(pinchHolds(-82, 82)).toBe(false);
  expect(pinchHolds(-81.67, 82)).toBe(false);
  expect(pinchHolds(320, 82)).toBe(true);
});

test("a pinch on a list scrolled a little, its first rows half under the title, holds the row under the fingers", () => {
  // round 4 left these alone (offset at or below 0), so the denser rows slid up under the title
  expect(pinchHolds(-40, 82)).toBe(true);
  expect(pinchHolds(0, 82)).toBe(true);
  // the title collapsed and the bar minimised: the bars take 24, and the list's top moves with them
  expect(pinchHolds(-13, 24)).toBe(true);
  expect(pinchHolds(-24, 24)).toBe(false);
});

test("a two-finger pick ending in the middle of a pinch leaves the list held until the pinch ends too", () => {
  let held: ReadonlySet<Hold> = new Set();
  held = holding(held, "pinch", true);
  held = holding(held, "pick", true);
  held = holding(held, "pick", false);
  // round 4 turned scrolling back on here, under the pinch
  expect(held.size).toBe(1);
  held = holding(held, "pinch", false);
  expect(held.size).toBe(0);
  // ending what never started changes nothing, and is the same set, so the list doesn't render again
  const none = held;
  expect(holding(none, "pick", false)).toBe(none);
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
  expect(pinchStep(DEFAULT_LINES, 0.75)).toBe(0);
  expect(pinchStep(DEFAULT_LINES, 1.3)).toBe(2);
  expect(pinchStep(DEFAULT_LINES, 0.9)).toBe(1);
  expect(pinchStep(0, 0.5)).toBe(0);
  expect(pinchStep(3, 2)).toBe(3);
  expect(pinchPassed(0.95)).toBe(false);
  expect(pinchPassed(1.3)).toBe(true);
  expect(densityName(0)).toBe("No preview");
  expect(densityName(1)).toBe("1 line of preview");
});

test("a live refresh keeps the visible selection still without dragging a scrolled-away thread back", () => {
  const view = { top: 82, bottom: 620 };
  const row = { y: 15360, height: 80 };
  expect(refreshAnchor(row, 15070, view, 192, 157)).toBe(290);
  expect(refreshAnchor(row, 15070, view, 192, 192)).toBeNull();
  expect(refreshAnchor(row, 15070, view, 192, -1)).toBeNull();
  expect(refreshAnchor(row, 15450, view, 192, 157)).toBeNull();
  expect(refreshAnchor(row, 14000, view, 192, 157)).toBeNull();
  expect(refreshAnchor({ y: 0, height: 80 }, -82, view, 0, 3)).toBeNull();
});

test("the open row comes into view as little as it takes, and a row already in view leaves the list where it is", () => {
  // the bars cover the list's top 100 and its foot under 700; scrolled to 500
  const v = { top: 100, bottom: 700 };
  expect(revealScroll({ y: 700, height: 90 }, 500, v)).toBeNull();
  // under the bars at the top: it moves down to just under them
  expect(revealScroll({ y: 560, height: 90 }, 500, v)).toBe(460);
  // past the foot (the next thread after an archive, just off the bottom): just enough to show it whole
  expect(revealScroll({ y: 1150, height: 90 }, 500, v)).toBe(540);
  // a row taller than the room between the bars shows from its top
  expect(revealScroll({ y: 1150, height: 900 }, 500, v)).toBe(1050);
});

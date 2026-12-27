import { expect, test } from "bun:test";
import { keyboardHeight, keyboardLift, listColumnWidth, onSizeClassChange, parkedRoom, pillBottom, replyBodyHeight, searchAtFoot, readerPaneWidth, sheetSides, sizeClass, subjectClear } from "./layout";

test("size class follows the window's width, not the device", () => {
  expect(sizeClass(375)).toBe("compact");
  expect(sizeClass(440)).toBe("compact");
  expect(sizeClass(599)).toBe("compact");
  expect(sizeClass(600)).toBe("regular");
  expect(sizeClass(820)).toBe("regular");
});

test("the list column stays readable", () => {
  expect(listColumnWidth(600)).toBe(320);
  expect(listColumnWidth(900)).toBe(360);
  expect(listColumnWidth(1400)).toBe(420);
});

test("an open thread survives folding and unfolding", () => {
  expect(onSizeClassChange("regular", { selected: true, threadPushed: true })).toBe("pop");
  expect(onSizeClassChange("compact", { selected: true, threadPushed: false })).toBe("push");
  expect(onSizeClassChange("compact", { selected: false, threadPushed: false })).toBe("none");
  expect(onSizeClassChange("regular", { selected: true, threadPushed: false })).toBe("none");
});

test("the pills sit over a bottom toolbar, and low beside the Duo's rail", () => {
  // an iPhone in portrait, and in landscape (an inset either side, the toolbar still along the bottom)
  expect(pillBottom({ left: 0, right: 0 })).toBe(64);
  expect(pillBottom({ left: 62, right: 62 })).toBe(64);
  // the iPhone Duo, folded or unfolded: the rail's inset on the right
  expect(pillBottom({ left: 0, right: 64 })).toBe(20);
  // with a search open its field runs along the foot, out of the rail: the pills sit over it, not half under it
  expect(pillBottom({ left: 0, right: 64 }, true)).toBe(64);
  expect(pillBottom({ left: 0, right: 0 }, true)).toBe(64);
});

test("over a search field that grows with larger text, the pills keep the same gap above it", () => {
  // the field iOS draws, measured on the simulator: 48 pt up to the first accessibility sizes, 79 pt at the largest
  // (React Native's font scale 3.571), its top 8 pt over the keyboard or the screen's foot plus its height
  for (const [scale, field] of [[1, 48], [1.786, 48], [2.143, 51], [2.643, 61], [3.143, 71.3], [3.571, 79]]) {
    const bottom = pillBottom({ left: 0, right: 0 }, true, scale);
    expect(bottom - (8 + field)).toBeGreaterThanOrEqual(7);
    expect(bottom - (8 + field)).toBeLessThanOrEqual(10);
  }
  // with no search, larger text leaves them where they were: the toolbar's buttons don't grow
  expect(pillBottom({ left: 0, right: 0 }, false, 3.571)).toBe(64);
  expect(pillBottom({ left: 0, right: 64 }, false, 3.571)).toBe(20);
});

test("the search field stays along the foot while anything is typed in it, so the pills stay over it", () => {
  expect(searchAtFoot(true, "")).toBe(true);
  expect(searchAtFoot(false, "roadmap")).toBe(true);
  // a stray space and the keyboard put away: iOS keeps the field out with its space, so the pills mustn't drop
  // back low beside the Duo's rail, half under it
  expect(searchAtFoot(false, " ")).toBe(true);
  expect(searchAtFoot(false, "")).toBe(false);
});

test("a keyboard lifts the pills only on the screen in front, not on one a sheet with its own keyboard covers", () => {
  expect(keyboardLift(336, 34, true)).toBe(302);
  expect(keyboardLift(0, 34, true)).toBe(0);
  // a hardware keyboard's shortcut bar shorter than the home indicator's inset: nothing to rise over
  expect(keyboardLift(20, 34, true)).toBe(0);
  // compose, New Event or Settings open over the list, typing: the list's Outbox bar stays where it was
  expect(keyboardLift(336, 34, false)).toBe(0);
});

test("the reader pane is what the list column and the rail leave", () => {
  expect(readerPaneWidth(900, { left: 0, right: 0 })).toBe(540);
  expect(readerPaneWidth(900, { left: 0, right: 64 })).toBe(476);
  expect(readerPaneWidth(700, { left: 0, right: 64 })).toBe(316);
});

test("a long subject wraps beside the pane's arrows only when its lines stay a few words wide", () => {
  // no arrows (folded, or a thread opened on its own): nothing to clear
  expect(subjectClear(0, 50, 476, 18)).toBeNull();
  // a wide pane: the subject's lines stop short of the arrows
  expect(subjectClear(108, 42, 476, 18)).toEqual({ paddingRight: 98 });
  // a narrow pane (landscape beside the list): a word a line beside the arrows, so the subject starts under them
  expect(subjectClear(108, 42, 316, 18)).toEqual({ paddingTop: 42 });
  // exactly at the narrowest line still wraps beside them
  expect(subjectClear(108, 42, 36 + 98 + 220, 18)).toEqual({ paddingRight: 98 });
});

test("a sheet pads by the safe area's sides only where it fills the screen", () => {
  const rail = { left: 0, right: 84 };
  // the Duo folded: the sheet spans the screen under the rail
  expect(sheetSides({ width: 420, height: 880 }, rail)).toEqual({ left: 0, right: 84 });
  // the Duo unfolded: a card in the middle, which the rail doesn't reach
  expect(sheetSides({ width: 951, height: 669 }, rail)).toEqual({ left: 0, right: 0 });
  // a wide iPhone turned sideways: the sheet fills the screen, clear of the camera on either side
  expect(sheetSides({ width: 932, height: 430 }, { left: 59, right: 59 })).toEqual({ left: 59, right: 59 });
});

test("the keyboard's height reads keyboard-controller's value, which runs from 0 down to minus the height", () => {
  expect(keyboardHeight(0)).toBe(0);
  expect(keyboardHeight(-336)).toBe(336);
  // a value just past rest as it settles never lowers the pills under where they sat
  expect(keyboardHeight(0.5)).toBe(0);
});

test("nothing uses Reanimated's deprecated keyboard hook: a Reanimated upgrade removes it", async () => {
  const { Glob } = await import("bun");
  const users: string[] = [];
  for await (const f of new Glob("**/*.{ts,tsx}").scan(`${import.meta.dir}/..`)) {
    if ((await Bun.file(`${import.meta.dir}/../${f}`).text()).match(new RegExp("useAnimated" + "Keyboard\\s*\\(")) !== null) users.push(f);
  }
  expect(users).toEqual([]);
});

test("the list and the reader pane keep above the keyboard by its height, not by KeyboardAvoidingView", async () => {
  // unfolding as the keyboard goes down, iOS reports a keyboard 0 pt tall from part-way up the screen, or above it, and
  // nothing after: KeyboardAvoidingView, which goes by where that frame starts, pushed "No Message Selected" off the
  // top and grew without end. Both run to the screen's foot, so useKeyboardPadding is the whole of it.
  for (const f of ["app/(places)/(mail)/index.tsx", "components/ThreadList.tsx"]) {
    const src = await Bun.file(`${import.meta.dir}/../${f}`).text();
    expect([f, src.includes("<KeyboardAvoidingView")]).toEqual([f, false]);
    expect([f, src.includes("useKeyboardPadding()")]).toEqual([f, true]);
  }
});

test("search results never extend behind the parked reply, including while the keyboard moves", () => {
  const bottom = pillBottom({ left: 0, right: 64 }, true);
  expect(parkedRoom(0, bottom, 34, 306, true)).toBe(0);
  expect(parkedRoom(48, bottom, 34, 306, true)).toBe(426);
  expect(parkedRoom(64, bottom, 34, 140, true)).toBe(276);
  expect(parkedRoom(48, bottom, 34, 306, false)).toBe(154);
});

test("the scrolling inline body has whole lines of space even at the largest Dynamic Type size", () => {
  expect(replyBodyHeight(1)).toBe(5 * 22);
  expect(replyBodyHeight(1.65)).toBe(3 * 37);
  expect(replyBodyHeight(3.571)).toBe(79);
});

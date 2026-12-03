import { expect, test } from "bun:test";
import { listColumnWidth, onSizeClassChange, pillBottom, sizeClass } from "./layout";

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
});

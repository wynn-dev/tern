import { expect, test } from "bun:test";
import { listColumnWidth, onSizeClassChange, sizeClass } from "./layout";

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

import { expect, test } from "bun:test";
import { drawn, firstPage, stacked, want } from "./pages";

test("the first page draws out of sight, then goes on screen", () => {
  let p = firstPage("a");
  expect(p.live).toBeNull();
  expect(p.next?.value).toBe("a");
  p = drawn(p, p.next!.n);
  expect(p.live?.value).toBe("a");
  expect(p.next).toBeNull();
});

test("a changed page keeps the old one on screen until the new one has drawn", () => {
  let p = drawn(firstPage("plain"), 1);
  p = want(p, "images");
  expect(p.live?.value).toBe("plain");
  expect(p.next?.value).toBe("images");
  // a height from the old page changes nothing
  expect(drawn(p, p.live!.n)).toBe(p);
  p = drawn(p, p.next!.n);
  expect(p.live?.value).toBe("images");
  expect(p.next).toBeNull();
});

test("asking for the same page again starts nothing new", () => {
  const p = want(drawn(firstPage("a"), 1), "a");
  expect(p.next).toBeNull();
  const q = want(p, "b");
  expect(want(q, "b")).toBe(q);
});

test("changing back before the new page drew drops it; a late height from it is ignored", () => {
  let p = want(drawn(firstPage("a"), 1), "b");
  const late = p.next!.n;
  p = want(p, "a");
  expect(p.next).toBeNull();
  expect(p.live?.value).toBe("a");
  expect(drawn(p, late)).toBe(p);
});

test("a newer change replaces the one still drawing, with a page of its own", () => {
  let p = want(drawn(firstPage("a"), 1), "b");
  const b = p.next!.n;
  p = want(p, "c");
  expect(p.next?.value).toBe("c");
  expect(p.next!.n).not.toBe(b);
  expect(drawn(p, b).live?.value).toBe("a");
});

test("a changed page draws under the one on screen, so it has painted by the time it takes its place", () => {
  let p = drawn(firstPage("plain"), 1);
  p = want(p, "images");
  expect(stacked(p).map((s) => [s.page.value, s.as])).toEqual([
    ["images", "under"],
    ["plain", "live"],
  ]);
  // swapped: the new page stays where it was drawn (it isn't moved, which would draw it again), the old one goes
  p = drawn(p, p.next!.n);
  expect(stacked(p).map((s) => [s.page.value, s.as])).toEqual([["images", "live"]]);
});

test("the first page waits see-through behind the placeholder: there's no page over it to hide it", () => {
  expect(stacked(firstPage("a")).map((s) => s.as)).toEqual(["hidden"]);
});

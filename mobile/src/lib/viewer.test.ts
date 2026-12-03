import { expect, test } from "bun:test";
import type { Attachment } from "./types";
import { pagerOffset, useViewer } from "./viewer";

const items = ["a.jpg", "b.pdf", "c.zip"].map((filename, i) => ({ id: `x${i}`, filename, mimeType: "", size: 1 }) as Attachment);

test("the viewer's place lives outside the reader: a fold that swaps the reader leaves it open on the same attachment", () => {
  const v = useViewer.getState();
  v.open({ account: "a", message: "m", items, at: 1 });
  useViewer.getState().go(2);
  // the reader that opened it unmounts (a fold) and another mounts: nothing it does closes or resets the viewer
  expect(useViewer.getState().showing).toMatchObject({ message: "m", at: 2 });
  useViewer.getState().go(9);
  expect(useViewer.getState().showing?.at).toBe(2);
  useViewer.getState().close();
  expect(useViewer.getState().showing).toBeNull();
});

test("a new width puts the pager on the page in view, never between two", () => {
  // folded 390 pt wide on page 3, unfolded to 712: 2136, where 3 × 390 = 1170 sat across pages 1 and 2
  expect(pagerOffset(3, 712)).toBe(2136);
  expect(pagerOffset(0, 712)).toBe(0);
});

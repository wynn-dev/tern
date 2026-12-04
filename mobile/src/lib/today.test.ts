import { expect, test } from "bun:test";
import { listDate } from "./format";
import { today, untilTomorrow } from "./today";

test("the day turns over at the next midnight, a moment after", () => {
  expect(untilTomorrow(new Date(2026, 11, 3, 23, 59, 0))).toBe(61_000);
  expect(untilTomorrow(new Date(2026, 11, 31, 0, 0, 0))).toBe(86_401_000);
});

test("a row drawn again with the new day says Yesterday, not last night's time", () => {
  const sent = new Date(2026, 11, 3, 21, 14).getTime();
  const evening = today(new Date(2026, 11, 3, 22, 0));
  const morning = today(new Date(2026, 11, 4, 7, 30));
  expect(listDate(sent, new Date(evening))).not.toBe("Yesterday");
  expect(listDate(sent, new Date(morning))).toBe("Yesterday");
});

import { expect, test } from "bun:test";
import { PLACES } from "./places";

test("the three places, in Tern's order, each with a word and a symbol", () => {
  expect(PLACES.map((p) => p.place)).toEqual(["mail", "calendar", "money"]);
  expect(PLACES.map((p) => p.title)).toEqual(["Mail", "Calendar", "Money"]);
  for (const p of PLACES) expect(p.icon && p.on).toBeTruthy();
});

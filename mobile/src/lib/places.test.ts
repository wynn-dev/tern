import { expect, test } from "bun:test";
import { moneyArrive, onMail, PLACES, placeMove } from "./places";

test("the three places, in Tern's order, each with a word and a symbol", () => {
  expect(PLACES.map((p) => p.title)).toEqual(["Mail", "Calendar", "Money"]);
  expect(PLACES.map((p) => p.path)).toEqual(["/", "/calendar", "/money"]);
});

test("the place you're in, tapped, goes nowhere", () => {
  for (const p of ["mail", "calendar", "money"] as const) expect(placeMove(p, p)).toEqual({ kind: "none" });
});

test("Mail is back down the stack, to where it was left, from either other place", () => {
  expect(placeMove("calendar", "mail", ["index", "calendar"])).toEqual({ kind: "back", count: 1 });
  expect(placeMove("money", "mail", ["index", "money"])).toEqual({ kind: "back", count: 1 });
  // the thread Calendar was opened from, folded, is still open
  expect(placeMove("calendar", "mail", ["index", "thread/[account]/[thread]", "calendar"])).toEqual({ kind: "back", count: 1 });
  // through Find, which Money was opened from
  expect(placeMove("money", "mail", ["index", "calendar", "find", "money"])).toEqual({ kind: "back", count: 3 });
  // with no Mail screen on the stack (a link opened Calendar first), to Mail's list
  expect(placeMove("calendar", "mail", ["calendar"])).toEqual({ kind: "home" });
  expect(placeMove("calendar", "mail")).toEqual({ kind: "home" });
});

test("from Mail, Calendar and Money go on top of it", () => {
  expect(placeMove("mail", "calendar")).toEqual({ kind: "push", path: "/calendar" });
  expect(placeMove("mail", "money")).toEqual({ kind: "push", path: "/money" });
});

test("between Calendar and Money, one takes the other's place, so Back still leads to Mail", () => {
  expect(placeMove("calendar", "money")).toEqual({ kind: "replace", path: "/money" });
  expect(placeMove("money", "calendar")).toEqual({ kind: "replace", path: "/calendar" });
});

const stack = (...names: string[]) => ({ index: names.length - 1, routes: names.map((name, i) => ({ key: `${name}-${i}`, name })) });

test("Calendar or Money straight on Mail is a place: Mail beside it is the way back", () => {
  expect(onMail(stack("index", "calendar"), "calendar")).toBe(true);
  expect(onMail(stack("index", "money"), "money")).toBe(true);
  // a sheet over it (a new event) leaves it a place
  expect(onMail(stack("index", "calendar", "event/new"), "calendar")).toBe(true);
});

test("over a thread or Find, Back leads there and stays", () => {
  expect(onMail(stack("index", "thread/[account]/[thread]", "calendar"), "calendar")).toBe(false);
  expect(onMail(stack("index", "calendar", "find", "money"), "money")).toBe(false);
  expect(onMail(stack("calendar"), "calendar")).toBe(false);
  expect(onMail(undefined, "calendar")).toBe(false);
});

test("Money opens again where it was left, in the same Money only", () => {
  expect(moneyArrive("owner:a", "/", true)).toBeNull();
  expect(moneyArrive("owner:a", "/budget", false)).toBeNull();
  // to Calendar and back: a new Money opens at Home, then goes to Budget
  expect(moneyArrive("owner:a", "/", true)).toBe("/budget");
  expect(moneyArrive("owner:a", "/budget", false)).toBeNull();
  // another ledger, or a role it no longer has, starts at its own Home
  expect(moneyArrive("ledger:b", "/", true)).toBeNull();
  expect(moneyArrive("owner:a", "/", true)).toBeNull();
});

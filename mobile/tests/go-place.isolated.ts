// It mocks the router and haptics for the whole process, so it is not a *.test file: go-place.test.ts runs it.
import { beforeEach, expect, mock, test } from "bun:test";

const went: unknown[][] = [];
mock.module("expo-router", () => ({
  router: {
    dismiss: (n: number) => went.push(["dismiss", n]),
    dismissTo: (to: string) => went.push(["dismissTo", to]),
    push: (to: string) => went.push(["push", to]),
    replace: (to: string) => went.push(["replace", to]),
  },
}));
let buzzed = 0;
mock.module("@/lib/haptics", () => ({ haptic: { select: () => buzzed++ } }));

const { setLeaveGuard } = await import("../src/lib/leave");
const { goPlace } = await import("../src/lib/goPlace");

let clear = () => {};
beforeEach(() => {
  clear();
  went.length = 0;
  buzzed = 0;
});

test("one tap from Mail opens Calendar or Money on it", () => {
  goPlace("mail", "calendar", ["index"]);
  goPlace("mail", "money", ["index"]);
  expect(went).toEqual([["push", "/calendar"], ["push", "/money"]]);
  expect(buzzed).toBe(2);
});

test("one tap back to Mail lands where it was left, the thread Calendar came from included", () => {
  goPlace("calendar", "mail", ["index", "thread/[account]/[thread]", "calendar"]);
  expect(went).toEqual([["dismiss", 1]]);
});

test("the place you're in does nothing, and doesn't buzz", () => {
  goPlace("money", "money", ["index", "money"]);
  expect(went).toEqual([]);
  expect(buzzed).toBe(0);
});

test("over unsaved Money changes, a place tapped asks first and only goes once they may be lost", () => {
  const asked: (() => void)[] = [];
  clear = setLeaveGuard((go) => asked.push(go));
  goPlace("money", "calendar", ["index", "money"]);
  expect(went).toEqual([]);
  expect(asked).toHaveLength(1);
  asked[0]();
  expect(went).toEqual([["replace", "/calendar"]]);
});

test("Keep Editing leaves Money where it is", () => {
  clear = setLeaveGuard(() => {});
  goPlace("money", "mail", ["index", "money"]);
  expect(went).toEqual([]);
});

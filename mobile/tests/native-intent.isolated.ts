// It mocks the session and the router for the whole process, so it is not a *.test file.
import { beforeEach, expect, mock, test } from "bun:test";

let paired = true;
const went: string[] = [];
mock.module("@/lib/session", () => ({ useSession: { getState: () => ({ pairing: paired ? { server: "https://phone.example.test" } : null }) } }));
mock.module("expo-router", () => ({ router: { navigate: (to: string) => went.push(to) } }));

const { setLeaveGuard } = await import("../src/lib/leave");
const { redirectSystemPath } = await import("../src/app/+native-intent");

let clear = () => {};
beforeEach(() => {
  clear();
  went.length = 0;
  paired = true;
});

test("with nothing to ask about, a warm link goes straight to the router, as before", () => {
  expect(redirectSystemPath({ path: "tern://calendar", initial: false })).toBe("tern://calendar");
});

test("over unsaved Money changes, a warm tern:// link asks first and only goes once they may be lost", () => {
  const asked: (() => void)[] = [];
  clear = setLeaveGuard((go) => asked.push(go));
  expect(redirectSystemPath({ path: "tern://calendar", initial: false })).toBeNull();
  expect(asked).toHaveLength(1);
  expect(went).toEqual([]);
  asked[0]();
  expect(went).toEqual(["/calendar"]);
});

test("Keep Editing leaves Money where it is", () => {
  clear = setLeaveGuard(() => {});
  expect(redirectSystemPath({ path: "tern:///thread/work/t1?x=1", initial: false })).toBeNull();
  expect(went).toEqual([]);
});

test("a path without the scheme is guarded too, and keeps its query", () => {
  clear = setLeaveGuard((go) => go());
  expect(redirectSystemPath({ path: "/thread/work/t1?x=1", initial: false })).toBeNull();
  expect(went).toEqual(["/thread/work/t1?x=1"]);
});

test("a launch link and a link of another scheme pass through untouched", () => {
  clear = setLeaveGuard(() => {});
  expect(redirectSystemPath({ path: "tern://calendar", initial: true })).toBe("tern://calendar");
  expect(redirectSystemPath({ path: "mailto:a@example.test", initial: false })).toBe("mailto:a@example.test");
});

test("a pairing link while paired is still held for its own question, not navigated", () => {
  clear = setLeaveGuard(() => {});
  expect(redirectSystemPath({ path: "tern://pair?url=https%3A%2F%2Fother.example.test&code=ABCD1234", initial: false })).toBeNull();
  expect(went).toEqual([]);
});

// It mocks the session and the router for the whole process, so it is not a *.test file.
import { beforeEach, expect, mock, test } from "bun:test";

let paired = true;
const went: string[] = [];
mock.module("@/lib/session", () => ({ useSession: { getState: () => ({ pairing: paired ? { server: "https://phone.example.test" } : null }) } }));
mock.module("expo-router", () => ({ router: { navigate: (to: string) => went.push(to) } }));
// the router's own link reading, as on the phone; only its development-launcher unwrapping is native
mock.module("expo-linking", () => require("../node_modules/expo-linking/src/devLaunchURL.ts"));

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

test("every form of the app's links is guarded: one slash, and the bundle id's scheme", () => {
  clear = setLeaveGuard((go) => go());
  for (const path of ["tern:/calendar", "dev.wynn.tern://calendar", "TERN://calendar"]) {
    expect(redirectSystemPath({ path, initial: false })).toBeNull();
  }
  expect(went).toEqual(["/calendar", "/calendar", "/calendar"]);
});

test("a launch link passes through untouched", () => {
  clear = setLeaveGuard(() => {});
  expect(redirectSystemPath({ path: "tern://calendar", initial: true })).toBe("tern://calendar");
});

test("a pairing link while paired is still held for its own question, not navigated", () => {
  clear = setLeaveGuard(() => {});
  expect(redirectSystemPath({ path: "tern://pair?url=https%3A%2F%2Fother.example.test&code=ABCD1234", initial: false })).toBeNull();
  expect(went).toEqual([]);
});

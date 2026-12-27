// It mocks the session and the router for the whole process, so it is not a *.test file.
import { beforeEach, expect, mock, test } from "bun:test";

let paired = true;
const went: string[] = [];
mock.module("@/lib/session", () => ({ useSession: { getState: () => ({ pairing: paired ? { server: "https://phone.example.test" } : null }) } }));
mock.module("expo-router", () => ({ router: { navigate: (to: string) => went.push(to) } }));
// the router's own link reading, as on the phone; only its development-launcher unwrapping is native
mock.module("expo-linking", () => require("../node_modules/expo-linking/src/devLaunchURL.ts"));

const { setLeaveGuard } = await import("../src/lib/leave");
const { keepNavigation } = await import("../src/lib/nav");
const { redirectSystemPath } = await import("../src/app/+native-intent");

const places = ["(mail)", "calendar", "money"];
const tabs = { key: "tabs", index: 2, routes: places.map((name) => ({ key: name, name, state: { key: `${name}-stack`, index: 0, routes: [{ key: name, name: "index" }] } })) };
let over: { key: string; name: string }[] = [];
const moves: { type: string; payload?: { name?: string } }[] = [];
keepNavigation({
  isReady: () => true,
  getRootState: () => ({ key: "root", index: over.length, routes: [{ key: "places", name: "(places)", state: tabs }, ...over] }),
  dispatch: (move: (typeof moves)[number]) => moves.push(move),
} as never);

let clear = () => {};
beforeEach(() => {
  clear();
  went.length = 0;
  moves.length = 0;
  over = [];
  paired = true;
});

test("a warm link to a place brings it to the front as it was left, however the link is written", () => {
  for (const path of ["tern://calendar", "tern:/calendar", "dev.wynn.tern://calendar", "TERN://calendar", "/calendar"]) {
    moves.length = 0;
    expect(redirectSystemPath({ path, initial: false })).toBeNull();
    expect(moves).toEqual([{ type: "JUMP_TO", target: "tabs", payload: { name: "calendar" } }] as never);
  }
  expect(went).toEqual([]);
});

test("over an open Money edit, a link asks nothing: the edit's sheet goes, and the edit waits (money/host.ts)", () => {
  over = [{ key: "edit", name: "edit-entry" }];
  expect(redirectSystemPath({ path: "tern://calendar", initial: false })).toBeNull();
  expect(moves.map((move) => move.type)).toEqual(["POP_TO_TOP", "JUMP_TO"]);
});

test("a link to something in a place opens it, and keeps its query", () => {
  expect(redirectSystemPath({ path: "tern:///thread/work/t1?x=1", initial: false })).toBeNull();
  expect(redirectSystemPath({ path: "/thread/work/t2?x=1", initial: false })).toBeNull();
  expect(went).toEqual(["/thread/work/t1?x=1", "/thread/work/t2?x=1"]);
  expect(moves).toEqual([]);
});

test("a sheet with changes is asked first, and the link goes only once it lets it", () => {
  const asked: (() => void)[] = [];
  clear = setLeaveGuard((go) => asked.push(go));
  expect(redirectSystemPath({ path: "tern://calendar", initial: false })).toBeNull();
  expect(asked).toHaveLength(1);
  expect(moves).toEqual([]);
  asked[0]();
  expect(moves).toHaveLength(1);
});

test("Keep Editing leaves everything where it is", () => {
  clear = setLeaveGuard(() => {});
  expect(redirectSystemPath({ path: "tern:///thread/work/t1?x=1", initial: false })).toBeNull();
  expect(went).toEqual([]);
  expect(moves).toEqual([]);
});

test("a launch link passes through untouched", () => {
  clear = setLeaveGuard(() => {});
  expect(redirectSystemPath({ path: "tern://calendar", initial: true })).toBe("tern://calendar");
});

test("a pairing link while paired is still held for its own question, not navigated", () => {
  clear = setLeaveGuard(() => {});
  expect(redirectSystemPath({ path: "tern://pair?url=https%3A%2F%2Fother.example.test&code=ABCD1234", initial: false })).toBeNull();
  expect(went).toEqual([]);
  expect(moves).toEqual([]);
});

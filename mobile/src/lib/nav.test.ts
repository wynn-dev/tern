import { beforeEach, expect, test } from "bun:test";
import { backToEditor, backToFind, closeFind, findOpen, keepNavigation, openPlace, placeAt, placeMoves, placeStates, type Move, type State } from "./nav";

const stack = (key: string, ...names: string[]): State => ({ key, index: names.length - 1, routes: names.map((name, i) => ({ key: `${name}-${i}`, name })) });
const PLACES = ["(mail)", "calendar", "money"];
/** The app's navigation: `front` in front, each place's own stack, and what is over them. */
function app(front = 0, own: Record<string, string[]> = {}, ...over: State["routes"]): State {
  const places = { key: "tabs", index: front, routes: PLACES.map(name => ({ key: name, name, state: stack(`${name}-stack`, "index", ...(own[name] ?? [])) })) };
  const root = { key: "root", index: over.length, routes: [{ key: "places", name: "(places)", state: places }, ...over] };
  return { key: "outer", index: 0, routes: [{ key: "__root", name: "__root", state: root }] };
}

let state: State | undefined;
let sent: Move[] = [];
beforeEach(() => {
  sent = [];
  keepNavigation({ isReady: () => true, getRootState: () => state, dispatch: (move: Move) => sent.push(move) } as never);
});

test("one tap shows Calendar or Money, and what Mail had open stays open", () => {
  state = app(0, { "(mail)": ["thread/[account]/[thread]"] });
  openPlace("calendar");
  openPlace("money");
  expect(sent).toEqual([
    { type: "JUMP_TO", target: "tabs", payload: { name: "calendar" } },
    { type: "JUMP_TO", target: "tabs", payload: { name: "money" } },
  ]);
});

test("the place you're in goes nowhere, unless asked for its first screen", () => {
  state = app(2, { money: ["index", "index"] });
  expect(placeMoves(state, "money")).toEqual([]);
  expect(placeMoves(state, "money", true)).toEqual([{ type: "POP_TO_TOP", target: "money-stack" }]);
});

test("a place opened from Find, or under a sheet, comes to the front with both gone", () => {
  state = app(2, {}, { key: "find", name: "find" }, { key: "e", name: "edit-entry", params: { id: "9" } });
  expect(placeMoves(state, "mail")).toEqual([{ type: "POP_TO_TOP", target: "root" }, { type: "JUMP_TO", target: "tabs", payload: { name: "(mail)" } }]);
});

test("with the places not there yet, there are no moves to make", () => {
  expect(placeMoves(undefined, "mail")).toBeNull();
  expect(placeMoves(stack("root", "find"), "mail")).toBeNull();
  expect(placeStates(app(), "money").stack?.key).toBe("money-stack");
});

test("closing Find closes all of it and nothing under it, so an edit it was opened from is back", () => {
  const editor = { key: "e", name: "edit-entry", params: { id: "9" } };
  state = app(2, {}, editor, { key: "f", name: "find", state: stack("find-stack", "index", "message") });
  expect(findOpen()).toBe(true);
  closeFind();
  expect(sent).toEqual([{ type: "POP", target: "root", payload: { count: 1 } }]);
  sent = [];
  state = app(2, {}, editor);
  expect(findOpen()).toBe(false);
  closeFind();
  expect(sent).toEqual([]);
});

test("Find asked for again goes back to its results, not to a second Find", () => {
  state = app(2, {}, { key: "f", name: "find", state: stack("find-stack", "index", "message") });
  expect(backToFind()).toBe(true);
  expect(sent).toEqual([{ type: "POP_TO_TOP", target: "find-stack" }]);
  // an editor over it: that one opens a Find of its own
  state = app(2, {}, { key: "f", name: "find" }, { key: "e", name: "edit-entry", params: { id: "9" } });
  expect(backToFind()).toBe(false);
  state = app(2);
  expect(backToFind()).toBe(false);
});

test("an entry's editor is open once: resumed from over it, it's gone back to", () => {
  state = app(0, {}, { key: "e", name: "edit-entry", params: { id: "9" } }, { key: "f", name: "find" });
  expect(backToEditor("9")).toBe(true);
  expect(sent).toEqual([{ type: "POP", target: "root", payload: { count: 1 } }]);
  expect(backToEditor("10")).toBe(false);
  sent = [];
  state = app(0, {}, { key: "e", name: "edit-entry", params: { id: "9" } });
  expect(backToEditor("9")).toBe(true);
  expect(sent).toEqual([]);
});

test("a link names a place only when it names nothing in it", () => {
  expect(["/", "", "/calendar", "/calendar/", "/calendar?day=1", "/money#x"].map(placeAt)).toEqual(["mail", "mail", "calendar", "calendar", "calendar", "money"]);
  for (const path of ["/thread/work/t1", "/money/9", "/compose"]) expect(placeAt(path)).toBeNull();
});

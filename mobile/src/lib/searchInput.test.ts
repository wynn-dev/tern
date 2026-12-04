import { expect, test } from "bun:test";
import { recentFor, savedWith, searchInput, withRecent } from "./searchInput";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("typing runs the search once you pause, with the last text only", async () => {
  const ran: string[] = [];
  const s = searchInput((q) => ran.push(q), 20);
  s.typed("inv");
  s.typed("invoice ");
  expect(ran).toEqual([]);
  await wait(40);
  expect(ran).toEqual(["invoice"]);
});

test("the keyboard's Search key runs it at once, and the pause that was waiting doesn't run it again", async () => {
  const ran: string[] = [];
  const s = searchInput((q) => ran.push(q), 20);
  s.typed("invoice");
  s.submitted(" invoice");
  expect(ran).toEqual(["invoice"]);
  await wait(40);
  expect(ran).toEqual(["invoice"]);
});

test("clearing the field goes back to the list at once, and drops a search still waiting", async () => {
  const ran: string[] = [];
  const s = searchInput((q) => ran.push(q), 20);
  s.typed("inv");
  s.typed("  ");
  expect(ran).toEqual([""]);
  await wait(40);
  expect(ran).toEqual([""]);
});

test("stopping drops a search still waiting on its pause", async () => {
  const ran: string[] = [];
  const s = searchInput((q) => ran.push(q), 20);
  s.typed("inv");
  s.stop();
  await wait(40);
  expect(ran).toEqual([]);
});

test("a search run goes first among the recent ones, once, and only the last few are kept", () => {
  expect(withRecent([], "  roadmap  review ")).toEqual(["roadmap review"]);
  expect(withRecent(["invoice", "Roadmap", "lisbon"], "roadmap")).toEqual(["roadmap", "invoice", "lisbon"]);
  expect(withRecent(["a", "b", "c", "d", "e", "f"], "g")).toEqual(["g", "a", "b", "c", "d", "e"]);
  expect(withRecent(["a"], "   ")).toEqual(["a"]);
});

test("recent searches are the Tern's they were made on: after pairing another, its own start empty", () => {
  const a = savedWith(null, "http://mac-a:4040", "invoice");
  expect(recentFor(a, "http://mac-a:4040")).toEqual(["invoice"]);
  // signed out and paired with another Tern: nothing offered, and its first search starts a list of its own
  expect(recentFor(a, "http://mac-b:4040")).toEqual([]);
  expect(savedWith(a, "http://mac-b:4040", "lisbon")).toEqual({ server: "http://mac-b:4040", list: ["lisbon"] });
  // the same Tern keeps adding to its list
  expect(savedWith(a, "http://mac-a:4040", "lisbon").list).toEqual(["lisbon", "invoice"]);
  // kept before searches had a Tern: offered, and taken over by the next search
  expect(recentFor(["roadmap"], "http://mac-a:4040")).toEqual(["roadmap"]);
  expect(savedWith(["roadmap"], "http://mac-a:4040", "q4").list).toEqual(["q4", "roadmap"]);
  expect(recentFor(null, undefined)).toBe(recentFor(a, "elsewhere"));
});

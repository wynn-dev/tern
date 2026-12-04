import { expect, test } from "bun:test";
import { searchInput, withRecent } from "./searchInput";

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

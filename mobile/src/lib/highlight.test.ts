import { expect, test } from "bun:test";
import { hasHit, marked, searchTerms } from "./highlight";

const hits = (text: string, q: string) => marked(text, searchTerms(q)).filter((r) => r.hit).map((r) => r.text);

test("a search's words are marked where a word starts with them, in any case, as Tern finds them", () => {
  expect(hits("Q4 roadmap review — need your section", "rev")).toEqual(["rev"]);
  expect(hits("Re: Website redesign proposal", "RE")).toEqual(["Re", "re"]);
  // inside a word isn't a match: Tern looks for the start of words
  expect(hits("Preview of the deck", "view")).toEqual([]);
  expect(hits("Priya Natarajan", "priya nat")).toEqual(["Priya", "Nat"]);
});

test("accents don't matter either way, and the text keeps its own", () => {
  expect(hits("Lunch at the Café Lisboa", "cafe")).toEqual(["Café"]);
  expect(hits("Cafe opening", "café")).toEqual(["Cafe"]);
  expect(marked("Café", searchTerms("caf")).map((r) => r.text).join("")).toBe("Café");
});

test("punctuation splits words, in the search and the text", () => {
  expect(searchTerms("  o'brien, Q4!  q4 ")).toEqual(["o", "brien", "q4"]);
  expect(hits("dana@northwind.io", "northwind")).toEqual(["northwind"]);
});

test("no search, nothing marked; one run for the whole text", () => {
  expect(marked("Sunday dinner?", [])).toEqual([{ text: "Sunday dinner?", hit: false }]);
  expect(hasHit("Sunday dinner?", searchTerms("din"))).toBe(true);
  expect(hasHit("Sunday dinner?", searchTerms("lunch"))).toBe(false);
});

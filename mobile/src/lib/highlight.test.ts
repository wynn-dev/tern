import { expect, test } from "bun:test";
import { excerpt, hasHit, marked, searchTerms } from "./highlight";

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
  expect(searchTerms("  o'brien, Q4!  q4 ")).toEqual(["o brien", "q4"]);
  expect(hits("dana@northwind.io", "northwind")).toEqual(["northwind"]);
});

test("a word with punctuation in it is found as Tern finds it: its pieces in a row, not each anywhere", () => {
  // Tern searches "don't" as the phrase "don" then a word starting "t"
  expect(hits("I don't think the team can make it", "don't")).toEqual(["don't"]);
  expect(hits("Don Taylor sent the deck", "don't")).toEqual(["Don T"]);
  expect(hits("Ask Don about the trip", "don't")).toEqual([]);
  // a piece before the last is a whole word: "done" isn't "don"
  expect(hits("done today", "don't")).toEqual([]);
  expect(hits("Mail dana@northwind.io today", "dana@north")).toEqual(["dana@north"]);
  expect(hits("O'Brien and Obama", "o'b")).toEqual(["O'B"]);
});

test("no search, nothing marked; one run for the whole text", () => {
  expect(marked("Sunday dinner?", [])).toEqual([{ text: "Sunday dinner?", hit: false }]);
  expect(hasHit("Sunday dinner?", searchTerms("din"))).toBe(true);
  expect(hasHit("Sunday dinner?", searchTerms("lunch"))).toBe(false);
});

test("a result's preview starts a few words before the first word found, unless that's near the start", () => {
  const mail = "Hi Sam, thanks for Tuesday. As promised, the new dashboard is up and it shows the p99 latency for each shard.";
  expect(excerpt(mail, ["latency"])).toBe("…and it shows the p99 latency for each shard.");
  // one already on the row's first lines: the mail as it starts
  expect(excerpt("Could you send me your slides on latency?", ["latency"])).toBe("Could you send me your slides on latency?");
  expect(excerpt(mail, ["thanks"])).toBe(mail);
  expect(excerpt(mail, ["nowhere"])).toBe(mail);
  // one long word before it: from the word found itself
  expect(excerpt("x".repeat(70) + " café", ["cafe"])).toBe("…café");
});

import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// An alert's or an empty state's title that isn't a sentence is in title case, as iOS's own are ("Cannot Send Mail",
// "No Mail"): every word capitalised but the short joining ones. A title that is a sentence ("“Plans” wasn't sent",
// "Pair with this Tern?") keeps sentence case, as Apple's guidelines ask.
const MINOR = new Set(["a", "an", "the", "and", "or", "but", "to", "of", "in", "on", "at", "by", "for", "with", "from", "as"]);
export const titleCased = (s: string) =>
  s.split(/\s+/).every((w, i) => !/^[a-z]/.test(w) || (i > 0 && MINOR.has(w)));

/** The titles the app gives alerts and empty states, as written: a string literal that opens one. */
function titles(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/Alert\.alert\(\s*"([^"]+)"|\bfailed\("([^"]+)"|<Empty\b[^>]*?\btitle="([^"]+)"|\btitle: "([^"]+)", line:/g)) out.push(m[1] ?? m[2] ?? m[3] ?? m[4]);
  return out;
}

test("it knows a title from a sentence", () => {
  expect(titleCased("Couldn't Save the Draft")).toBe(true);
  expect(titleCased("Couldn't save the draft")).toBe(false);
  expect(titleCased("the Draft")).toBe(false);
});

test("alert and empty-state titles that aren't sentences are in title case", () => {
  const src = join(import.meta.dir, "..");
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.tsx?$/.test(f) && !f.includes(".test.") ? [join(d, f)] : []));
  const all = walk(src).flatMap((f) => titles(readFileSync(f, "utf8")));
  expect(all.length).toBeGreaterThan(15);
  // a sentence: it asks, or says what something did or is
  const sentence = (t: string) => /\?$|\b(is|isn't|are|aren't|was|wasn't|were|weren't)\b/.test(t);
  expect(all.filter((t) => !sentence(t) && !titleCased(t))).toEqual([]);
});

/**
 * A search's words in its results, as Mail marks them: Tern finds each word as the start of a word, in any case and
 * with or without accents (db.ts ftsQuery, SQLite's unicode61), so that's what's marked: "rev" in "Review", "cafe"
 * in "Café". Punctuation splits words there, as it does here.
 */

const WORD = /[\p{L}\p{N}]/u;
/** A letter as the search compares it: lower case, its accents gone. */
const fold = (ch: string) => ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The words a search looks for, each once. */
export const searchTerms = (query: string): string[] =>
  [...new Set(query.split(/[^\p{L}\p{N}]+/u).map((w) => [...w].map(fold).join("")).filter(Boolean))];

export type Run = { text: string; hit: boolean };

/** `text` in runs, `hit` where a word starts with one of `terms`, as far as the term goes. */
export function marked(text: string, terms: readonly string[]): Run[] {
  if (!terms.length || !text) return [{ text, hit: false }];
  const chars = [...text];
  const folded = chars.map(fold);
  const hit = new Array<boolean>(chars.length).fill(false);
  for (let i = 0; i < chars.length; i++) {
    if (!WORD.test(chars[i]) || (i > 0 && WORD.test(chars[i - 1]))) continue;
    for (const term of terms) {
      // walk the term through the word's letters (one letter can fold to none or two)
      let at = 0;
      let j = i;
      while (j < chars.length && at < term.length && term.startsWith(folded[j], at)) at += folded[j++].length;
      if (at < term.length) continue;
      for (let k = i; k < j; k++) hit[k] = true;
    }
  }
  const runs: Run[] = [];
  chars.forEach((ch, i) => {
    const last = runs.at(-1);
    if (last && last.hit === hit[i]) last.text += ch;
    else runs.push({ text: ch, hit: hit[i] });
  });
  return runs;
}

/** Does any word of `text` start with one of `terms`? */
export const hasHit = (text: string, terms: readonly string[]) => marked(text, terms).some((r) => r.hit);

/**
 * A search's words in its results, as Mail marks them: Tern finds each word as the start of a word, in any case and
 * with or without accents (db.ts ftsQuery, SQLite's unicode61), so that's what's marked: "rev" in "Review", "cafe"
 * in "Café". Punctuation splits a word there into a phrase, as it does here.
 */

const WORD = /[\p{L}\p{N}]/u;
/** A letter as the search compares it: lower case, its accents gone. */
const fold = (ch: string) => ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * What a search looks for, each once. Tern takes each word of the query (split at spaces) as a phrase of its tokens,
 * the last one a prefix: "don't" is "don" followed at once by a word starting with "t", not either alone. A term holds
 * its tokens joined by a space.
 */
export const searchTerms = (query: string): string[] => [
  ...new Set(
    query
      .split(/\s+/)
      .map((w) => w.split(/[^\p{L}\p{N}]+/u).map((t) => [...t].map(fold).join("")).filter(Boolean).join(" "))
      .filter(Boolean),
  ),
];

export type Run = { text: string; hit: boolean };

/**
 * `text` in runs, `hit` where a word starts a term: each of its tokens but the last a whole word, the next word on
 * straight after (whatever lies between them), the last the start of a word, marked as far as the term goes.
 */
export function marked(text: string, terms: readonly string[]): Run[] {
  if (!terms.length || !text) return [{ text, hit: false }];
  const chars = [...text];
  const folded = chars.map(fold);
  const isWord = chars.map((ch) => WORD.test(ch));
  const hit = new Array<boolean>(chars.length).fill(false);
  const phrases = terms.map((t) => t.split(" "));
  for (let i = 0; i < chars.length; i++) {
    if (!isWord[i] || (i > 0 && isWord[i - 1])) continue;
    for (const tokens of phrases) {
      let j = i;
      let ok = true;
      for (let n = 0; ok && n < tokens.length; n++) {
        const token = tokens[n];
        if (n > 0) while (j < chars.length && !isWord[j]) j++; // on to the next word
        if (j >= chars.length) ok = false;
        // walk the token through the word's letters (one letter can fold to none or two)
        let at = 0;
        while (ok && j < chars.length && isWord[j] && at < token.length && token.startsWith(folded[j], at)) at += folded[j++].length;
        // a token before the last is the whole word
        if (at < token.length || (n < tokens.length - 1 && j < chars.length && isWord[j])) ok = false;
      }
      if (ok) for (let k = i; k < j; k++) hit[k] = true;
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

/**
 * `text` from a little before its first hit, as Mail's results show the passage that matched: a hit far into a long
 * mail would otherwise be past the preview's lines, the row giving no sign of why it's there. Starts at a word, after
 * an ellipsis, about `lead` characters before the hit; one within the first `near` characters (on the row's first
 * lines as it is) leaves the text whole.
 */
export function excerpt(text: string, terms: readonly string[], near = 60, lead = 24): string {
  let at = 0;
  for (const r of marked(text, terms)) {
    if (r.hit) break;
    at += r.text.length;
  }
  if (at <= near || at >= text.length) return text;
  // back to the start of a word, up to `lead` characters before the hit
  const space = text.slice(at - lead, at).search(/\s\S/);
  const from = space < 0 ? at : at - lead + space + 1;
  return "…" + text.slice(from);
}

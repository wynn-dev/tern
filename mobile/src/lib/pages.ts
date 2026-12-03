/**
 * A mail's page and the next one, drawn out of sight: WebKit takes a moment to draw a page, so one that changes
 * (images loaded, the quote shown, dark mode) is drawn in a second view while the old one stays on screen, and
 * takes its place once it has its height. Nothing goes blank, and the first page waits behind a placeholder.
 */
export type Page<T> = { n: number; value: T };
export type Pages<T> = {
  /** On screen: null until the first page has drawn. */
  live: Page<T> | null;
  /** Drawing out of sight, never touched (it sits over the page's banner until it's drawn). */
  next: Page<T> | null;
  n: number;
};

export const firstPage = <T>(value: T): Pages<T> => ({ live: null, next: { n: 1, value }, n: 1 });

/** The page should now show `value`: drawn next to the one on screen, unless it's already there or on its way. */
export function want<T>(p: Pages<T>, value: T): Pages<T> {
  if (p.next?.value === value) return p;
  // changed back before the new page drew: the one on screen is right after all
  if (p.live?.value === value) return p.next ? { ...p, next: null } : p;
  return { ...p, next: { n: p.n + 1, value }, n: p.n + 1 };
}

/** Page `n` has its height: if it's the one drawing, it goes on screen and the old one goes. */
export function drawn<T>(p: Pages<T>, n: number): Pages<T> {
  return p.next?.n === n ? { live: p.next, next: null, n: p.n } : p;
}

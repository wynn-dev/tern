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

/**
 * The pages in the order they're drawn, bottom first, and how each shows. A changed page draws under the one on
 * screen ("under"), not see-through over it: WebKit doesn't paint a page it can't see, so one kept see-through until
 * it's ready shows a frame of blank white as it comes in (seen in a frame-by-frame recording of Load Images and Show
 * Quoted Text). Under the old page it paints while hidden by it, and the swap is seamless. The first page has nothing
 * over it to hide it, so it waits see-through ("hidden") behind the placeholder, as before.
 */
export function stacked<T>(p: Pages<T>): { page: Page<T>; as: "live" | "under" | "hidden" }[] {
  const out: { page: Page<T>; as: "live" | "under" | "hidden" }[] = [];
  if (p.next) out.push({ page: p.next, as: p.live ? "under" : "hidden" });
  if (p.live) out.push({ page: p.live, as: "live" });
  return out;
}

/**
 * How long a changed page stays under the one on screen after it has its height, before it takes its place: a page
 * says its height as soon as it's laid out, a few frames before WebKit has painted it (a short page, the quote shown,
 * still came in on a blank frame). Hidden under the old page, the wait shows nothing.
 */
export const HANDOFF_MS = 120;

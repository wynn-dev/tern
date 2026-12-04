/** How long typing pauses before the search runs: not on every letter. */
export const SEARCH_PAUSE_MS = 250;

/**
 * The search field's text, as the list's query: it runs once you pause typing; clearing the field goes back to the
 * list at once; the keyboard's Search key runs it now, as Mail's does, with no pause left to wait out.
 */
export function searchInput(set: (query: string) => void, pause = SEARCH_PAUSE_MS) {
  let waiting: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (waiting) clearTimeout(waiting);
    waiting = null;
  };
  return {
    typed(text: string) {
      stop();
      const q = text.trim();
      if (!q) return set("");
      waiting = setTimeout(() => {
        waiting = null;
        set(q);
      }, pause);
    },
    submitted(text: string) {
      stop();
      set(text.trim());
    },
    /** A search still waiting on its pause doesn't run (the field was cleared away, the screen went). */
    stop,
  };
}

/** How many recent searches the search field offers, as Mail keeps a short list. */
export const RECENT_MAX = 6;

/**
 * The recent searches once `query` is run: it goes first, once (an earlier one differing only in case or spacing
 * goes), and the oldest past the few kept drops off.
 */
export function withRecent(list: readonly string[], query: string): string[] {
  const q = query.trim().replace(/\s+/g, " ");
  if (!q) return [...list];
  return [q, ...list.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, RECENT_MAX);
}

/** The recent searches as kept on the phone: with the Tern (its address) they were made on. Kept before: a bare list. */
export type SavedRecent = { server: string; list: string[] } | string[] | null;

const NONE: string[] = [];

/**
 * The recent searches to offer while paired with `server`: another Tern's aren't, as its mail isn't shown either. A
 * list kept before they had a server is offered to whichever Tern it is now (there was only ever the one).
 */
export function recentFor(saved: SavedRecent, server: string | undefined): string[] {
  if (!saved) return NONE;
  if (Array.isArray(saved)) return saved;
  return saved.server === server ? saved.list : NONE;
}

/** What's kept once `query` is run on `server`: another Tern's searches go. */
export const savedWith = (saved: SavedRecent, server: string, query: string): { server: string; list: string[] } => ({
  server,
  list: withRecent(recentFor(saved, server), query),
});

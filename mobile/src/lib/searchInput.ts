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

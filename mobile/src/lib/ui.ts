import { create } from "zustand";

export type Selected = { account: string; thread: string };

/**
 * What you're looking at, kept outside the navigation so it survives folding and unfolding: the list's view, its
 * account filter, Unread or All, the search, and the open thread (the reader pane's, or the pushed screen's).
 */
type UiState = {
  view: string;
  account: string | null;
  unreadOnly: boolean;
  query: string;
  selected: Selected | null;
  /** Is the thread on its own pushed screen (folded) rather than in the reader pane? */
  threadPushed: boolean;
  /** Picking threads to act on at once (Select): the picked ones' keys ("account:thread"), or null when not picking. */
  picked: ReadonlySet<string> | null;
  /** Starts picking, with these picked (a row long-pressed, or the first a two-finger drag touched). */
  startPicking: (keys?: string[]) => void;
  setPicked: (keys: ReadonlySet<string>) => void;
  togglePicked: (key: string) => void;
  endPicking: () => void;
  setThreadPushed: (v: boolean) => void;
  setView: (view: string) => void;
  setAccount: (account: string | null) => void;
  setUnreadOnly: (v: boolean) => void;
  setQuery: (q: string) => void;
  select: (s: Selected | null) => void;
  /** Back to how the app opens, for a fresh pairing. */
  reset: () => void;
};

const initial = {
  view: "inbox",
  account: null,
  // Tern's Inbox opens on Unread, so reading everything empties it (docs/DESIGN.md)
  unreadOnly: true,
  query: "",
  selected: null,
  threadPushed: false,
  picked: null,
};

export const useUi = create<UiState>((set) => ({
  ...initial,
  setThreadPushed: (threadPushed) => set({ threadPushed }),
  // another mailbox or account is another list: what was picked in this one isn't in it
  setView: (view) => set({ view, selected: null, picked: null }),
  setAccount: (account) => set({ account, selected: null, picked: null }),
  setUnreadOnly: (unreadOnly) => set({ unreadOnly, picked: null }),
  setQuery: (query) => set((s) => (query === s.query ? {} : { query, picked: null })),
  select: (selected) => set({ selected }),
  startPicking: (keys = []) => set({ picked: new Set(keys) }),
  setPicked: (picked) => set((s) => (s.picked ? { picked } : {})),
  togglePicked: (key) =>
    set((s) => {
      if (!s.picked) return {};
      const picked = new Set(s.picked);
      if (!picked.delete(key)) picked.add(key);
      return { picked };
    }),
  endPicking: () => set({ picked: null }),
  reset: () => set(initial),
}));

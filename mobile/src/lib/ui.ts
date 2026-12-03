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
};

export const useUi = create<UiState>((set) => ({
  ...initial,
  setThreadPushed: (threadPushed) => set({ threadPushed }),
  setView: (view) => set({ view, selected: null }),
  setAccount: (account) => set({ account, selected: null }),
  setUnreadOnly: (unreadOnly) => set({ unreadOnly }),
  setQuery: (query) => set({ query }),
  select: (selected) => set({ selected }),
  reset: () => set(initial),
}));

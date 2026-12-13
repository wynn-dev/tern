import { create } from "zustand";
import type { Thread } from "./types";

export type Selected = { account: string; thread: string; preview?: true };

/** A scrub is selection only. A deliberate open drops this flag, including when opening the same row. */
export function openPreview(account: string, thread: string) {
  const ui = useUi.getState();
  if (ui.selected?.preview && ui.selected.account === account && ui.selected.thread === thread) ui.select({ account, thread });
}

/**
 * The list's rows as they were when a thread was opened from it (`list`, its query key), for the reader's up and down
 * chevrons, as Mail's: they step through this order while the reader is open, so a thread that leaves the list as you
 * go (read, in Unread) keeps its place. Gone once the reader closes or another thread is opened from the list.
 */
export type Order = { list: string; rows: Thread[] };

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
  /** The open thread's list order, for its chevrons, or null: opened another way than from the list (see Order). */
  order: Order | null;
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
  /** Opens a thread, or moves to another, keeping the chevrons' order; null closes it, and the order goes with it. */
  select: (s: Selected | null) => void;
  /** Opens a thread from a list, with the list's order as it shows now. */
  openFrom: (s: Selected, order: Order | null) => void;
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
  order: null,
  threadPushed: false,
  picked: null,
};

export const useUi = create<UiState>((set) => ({
  ...initial,
  setThreadPushed: (threadPushed) => set({ threadPushed }),
  // another mailbox or account is another list: what was picked in this one isn't in it
  setView: (view) => set({ view, selected: null, order: null, picked: null }),
  setAccount: (account) => set({ account, selected: null, order: null, picked: null }),
  setUnreadOnly: (unreadOnly) => set({ unreadOnly, picked: null }),
  setQuery: (query) => set((s) => (query === s.query ? {} : { query, picked: null })),
  select: (selected) => set(selected ? { selected } : { selected: null, order: null }),
  openFrom: (selected, order) => set({ selected, order }),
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

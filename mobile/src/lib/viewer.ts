import { create } from "zustand";
import type { Attachment } from "./types";

/** The attachments the viewer is showing: a message's, and which of them is in view. */
export type Showing = { account: string; message: string; items: Attachment[]; at: number };

/**
 * The attachment viewer's state, outside the reader: folding or unfolding the Duo (or turning it, folded) swaps one
 * reader for another, and the viewer stays open on the same attachment over both, as the rest of the app keeps its
 * place. One viewer at a time, shown by the root layout (components/Attachments' ViewerHost).
 */
export const useViewer = create<{
  showing: Showing | null;
  open(s: Showing): void;
  /** The page in view now, kept in range. */
  go(at: number): void;
  close(): void;
}>((set) => ({
  showing: null,
  open: (showing) => set({ showing: { ...showing, at: Math.min(Math.max(0, showing.at), showing.items.length - 1) } }),
  go: (at) => set((s) => (s.showing && s.showing.at !== at ? { showing: { ...s.showing, at: Math.min(Math.max(0, at), s.showing.items.length - 1) } } : s)),
  close: () => set({ showing: null }),
}));

/**
 * Where the pager sits for page `at` at `width`: a fold or unfold changes the width under it, and a pager left at its
 * old offset shows two pages split down the middle.
 */
export const pagerOffset = (at: number, width: number) => at * width;

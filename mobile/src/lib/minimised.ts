import { create } from "zustand";
import type { ComposeDraft } from "./compose";

/**
 * A draft swiped down out of the way, as Mail does: the sheet goes, what's written is kept (in Drafts, and here as it
 * was, so it opens again at once), and a bar over the toolbar brings it back. One at a time: another put away takes
 * its place, and the one before stays in Drafts.
 */
type Minimised = {
  draft: ComposeDraft | null;
  /**
   * Just put away, and no bar has said so yet: the first one on the screen you're back on takes VoiceOver there (where
   * the draft went, and how to open it again), as the sheet that had focus is gone.
   */
  fresh: boolean;
  /** Put away: the sheet was swiped down with something written. */
  put: (d: ComposeDraft) => void;
  /** Opened again (from the bar, or from Drafts): it's the composer's from now on. */
  take: (id?: string) => ComposeDraft | null;
  clear: () => void;
  /** A bar has shown it: true for the first to ask after a put, false after. */
  claim: () => boolean;
};

export const useMinimised = create<Minimised>((set, get) => ({
  draft: null,
  fresh: false,
  put: (draft) => set({ draft, fresh: true }),
  take: (id) => {
    const d = get().draft;
    if (!d || (id !== undefined && d.id !== id)) return null;
    set({ draft: null, fresh: false });
    return d;
  },
  clear: () => set({ draft: null, fresh: false }),
  claim: () => {
    if (!get().fresh || !get().draft) return false;
    set({ fresh: false });
    return true;
  },
}));

/**
 * Whether the sheet going now puts its draft away: it went by a swipe (or anything but Cancel, Send or Delete) with
 * something written or already in Drafts. One still attaching files never gets here: it asks first, as Cancel does.
 */
export const minimisesOnClose = (s: { closedOnPurpose: boolean; holds: boolean }) => !s.closedOnPurpose && s.holds;

/** What the bar says: the subject, else what kind of message it is, as the sheet's own title does. */
export function minimisedTitle(d: Pick<ComposeDraft, "subject" | "mode">) {
  return d.subject.trim() || ({ new: "New Message", reply: "Reply", replyAll: "Reply All", forward: "Forward" } as const)[d.mode];
}

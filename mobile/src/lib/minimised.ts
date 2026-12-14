import { create } from "zustand";
import type { ComposeDraft, Selection } from "./compose";
import type { Selected } from "./ui";
import type { insertTime } from "./availability";

/**
 * A draft swiped down out of the way, as Mail does: the sheet goes, what's written is kept (in Drafts, and here as it
 * was, so it opens again at once), and a bar over the toolbar brings it back. One at a time: another put away takes
 * its place, and the one before stays in Drafts.
 */
export type InlinePlace = {
  selection: Selection; day: number | null; times: boolean; carry: boolean;
  /** The conversation being consulted is independent of the draft’s immutable reply target. */
  reference?: Selected;
  resume?: boolean;
  inserted?: ReturnType<typeof insertTime> | null;
};

type EmptyReply = { account: string; thread: string; message: string; reference: Selected; day: number | null; times: boolean };

type Minimised = {
  empty: EmptyReply | null;
  takeEmpty: (account: string, thread: string) => EmptyReply | null;
  inline: InlinePlace | null;
  draft: ComposeDraft | null;
  /**
   * Just put away, and no bar has said so yet: the first one on the screen you're back on takes VoiceOver there (where
   * the draft went, and how to open it again), as the sheet that had focus is gone.
   */
  fresh: boolean;
  /** Put away: the sheet was swiped down with something written. */
  put: (d: ComposeDraft, inline?: InlinePlace) => void;
  /** Request a return through the original conversation; the editor takes the draft once the reader is ready. */
  resume: (id: string) => Selected | null;
  /** Opened again (from the bar, or from Drafts): it's the composer's from now on. */
  take: (id?: string) => ComposeDraft | null;
  clear: () => void;
  /** A bar has shown it: true for the first to ask after a put, false after. */
  claim: () => boolean;
};

export const useMinimised = create<Minimised>((set, get) => ({
  empty: null,
  takeEmpty: (account, thread) => {
    const empty = get().empty;
    if (!empty || empty.reference.account !== account || empty.reference.thread !== thread) return null;
    set({ empty: null });
    return empty;
  },
  draft: null,
  inline: null,
  fresh: false,
  put: (draft, inline) => set({ draft, inline: inline ?? null, fresh: true }),
  resume: (id) => {
    const { inline, draft } = get();
    if (!inline || !draft?.account || !draft.thread || draft.id !== id || !draft.quote || draft.mode !== "reply") return null;
    const target = { account: draft.account, thread: draft.thread };
    set({ inline: { ...inline, reference: target, resume: true, carry: true, times: false } });
    return target;
  },
  take: (id) => {
    const d = get().draft;
    if (!d || (id !== undefined && d.id !== id)) return null;
    set({ draft: null, inline: null, fresh: false });
    return d;
  },
  clear: () => set({ draft: null, inline: null, empty: null, fresh: false }),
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

/** Only an inline reply goes back into the reader. A sheet can have recipients, formatting or files not shown there. */
export function dockedReply({ draft, inline }: Minimised, account?: string, thread?: string) {
  if (!inline || !draft?.quote || draft.mode !== "reply" || !account || draft.account !== account || !thread || draft.thread !== thread) return null;
  return { draft, message: draft.quote, ...inline };
}

/** Folding while looking at a different conversation must restore the writer, not retarget it. */
export function carriedReply(state: Minimised, account: string, thread: string) {
  const { draft, inline } = state;
  if (!inline?.carry || !draft?.account || !draft.thread) return null;
  const visible = inline.reference ?? draft;
  if (visible.account !== account || visible.thread !== thread) return null;
  const reply = dockedReply(state, draft.account, draft.thread);
  return reply && { ...reply, account: draft.account, thread: draft.thread };
}

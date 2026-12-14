import { excerpt, hasHit } from "./highlight";
import { displayName, firstName, listDate, participantsLine, subjectOf } from "./format";
import { menuFor, type RowMenuItem } from "./rowMenu";
import type { Thread } from "./types";

/** Who a draft in Drafts is to, as Gmail's rows say it: the one name, or first names; nobody yet when it's empty. */
export function draftTo(d: NonNullable<Thread["draft"]>): string {
  if (!d.to.length) return "no one yet";
  return d.to.length === 1 ? displayName(d.to[0]) : d.to.slice(0, 3).map(firstName).join(", ") + (d.to.length > 3 ? ` +${d.to.length - 3}` : "");
}

/**
 * A row's preview: Tern's summary when it has one, else how the mail starts. A search result shows the mail's own
 * words when they have what was searched for and the summary doesn't, from just before the first word found, so you
 * can see why it matched.
 */
export function preview(t: Pick<Thread, "summary" | "snippet">, terms?: readonly string[]): string {
  if (!terms?.length || (t.summary && hasHit(t.summary, terms)) || !hasHit(t.snippet, terms)) return t.summary || t.snippet;
  return excerpt(t.snippet, terms);
}

/**
 * What VoiceOver reads for a list row, in the order Mail reads its own: what's special about it first (unread,
 * starred), then who, what and when, then what the row's small marks say (messages, an attachment, the account,
 * where a search result lives), then the preview. A draft in Drafts reads as the row shows it: who it's to.
 */
export function rowLabel(t: Thread, o: { me?: string; account?: string; place?: string; now?: Date; terms?: readonly string[] } = {}): string {
  const d = t.draft;
  return [
    t.unread && !d ? "Unread" : null,
    t.starred ? "Starred" : null,
    d ? `Draft to ${draftTo(d)}` : participantsLine(t, o.me),
    subjectOf(t.subject),
    listDate(d?.date ?? t.last_date, o.now),
    t.count > 1 ? `${t.count} messages` : null,
    t.has_attachments ? "Attachment" : null,
    o.account ? `In ${o.account}` : null,
    o.place ? `In ${o.place}` : null,
    (d ? d.snippet || "Nothing written yet" : preview(t, o.terms))?.trim() || null,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * At the accessibility text sizes (the Larger Text slider's top five), the date goes under the sender instead of
 * beside it, as in Mail: beside it, a date as wide as the name leaves the sender a few letters.
 */
export const stacksDate = (fontScale: number) => fontScale >= 1.6;

/**
 * How far a row has to travel for a full swipe, which archives (or moves to the Inbox) without a tap, as in Mail:
 * past the three buttons, and over half the row, so a swipe to show the buttons doesn't set it off, and a folded
 * row needs about two thirds of its width, a thumb's reach.
 */
export function fullSwipeAt(rowWidth: number, buttons: number) {
  "worklet"; // read on the UI thread, as the row is dragged
  return Math.max(buttons + 16, rowWidth * 0.6);
}

/**
 * A swipe's buttons, as Messages draws them: each one its own rounded shape, inset from the screen's edge and from the
 * row, with a gap between them, rather than slabs of colour edge to edge.
 */
export const PILL = {
  /** A button's width once the row is open. */
  width: 66,
  /** Between two buttons, and between the row and the button beside it. */
  gap: 6,
  /** Between the outermost button and the screen's edge. */
  edge: 8,
  /** Above and below each button, inside the row. */
  inset: 6,
  radius: 20,
} as const;

/** How far the row moves to show n buttons whole: the edge, and each button with the gap on its inner side. */
export const pillsRoom = (n: number) => PILL.edge + n * (PILL.width + PILL.gap);

/**
 * Each of n buttons' width when the row has moved `revealed` points: they share what the row has uncovered, so they
 * grow under the finger together and stretch on past their room, as Messages' do.
 */
export function pillWidth(revealed: number, n: number) {
  "worklet";
  return Math.max(0, (revealed - PILL.edge - n * PILL.gap) / n);
}

/** How far button i (0 the innermost, by the row) is from the screen's edge. */
export function pillOffset(revealed: number, n: number, i: number) {
  "worklet";
  return PILL.edge + (n - 1 - i) * (pillWidth(revealed, n) + PILL.gap);
}

/**
 * A button's height for its width: a small dot to begin with, a capsule as it grows, then the row's height less its
 * insets, so it swells into its shape rather than sliding in as a thin sliver of a bar.
 */
export function pillHeight(width: number, rowHeight: number) {
  "worklet";
  return Math.max(0, Math.min(rowHeight - 2 * PILL.inset, width * 1.2));
}

/**
 * The row whose swipe buttons show. One at a time, as in Mail: another row swiped open closes it, and a tap or a scroll
 * anywhere in the list closes it first and does nothing else, so a tap meant to put the buttons away doesn't open a
 * thread too.
 */
type Swiped = { close: () => void };
let swipedOpen: Swiped | null = null;
export const swiped = {
  opened(row: Swiped) {
    if (swipedOpen && swipedOpen !== row) swipedOpen.close();
    swipedOpen = row;
  },
  /** It shut, or is shutting: a tap from now on is the row's own again. */
  closed(row: Swiped) {
    if (swipedOpen === row) swipedOpen = null;
  },
  /** Closes the row whose buttons show: true when one did, so the tap or scroll that did it goes no further. */
  closeOpen(): boolean {
    const row = swipedOpen;
    if (!row) return false;
    swipedOpen = null;
    row.close();
    return true;
  },
};

/** A row's action for VoiceOver's actions rotor: a long-press menu item, under the name VoiceOver hands back. */
/**
 * A row on its way off the edge (a full swipe, a tap on Trash or Archive): a second tap on the button, or a tap on the
 * row itself, in the moment it slides doesn't do it twice or open the thread that's going. Over once the row is back
 * (a list that keeps it, as All Mail keeps what's archived, slides it back).
 */
export function rowExit() {
  let going = false;
  return {
    /** The row starts to go: false if it already is. */
    start: () => (going ? false : (going = true)),
    get going() {
      return going;
    },
    back: () => void (going = false),
  };
}

/**
 * A swipe's letting go, told apart from a touch iOS cancels (a call, Control Center, the long-press menu taking it):
 * the swipe settles both alike and says it will open, so what that would run waits for the touch's own end. Let go, it
 * runs; cancelled, it doesn't. Whichever is heard first, the other is waited for; a new touch starts afresh. A drag
 * that starts with no touch heard down (the watcher missed it) never borrows an earlier touch's letting go: it counts
 * as cancelled, so it settles without running anything.
 */
export function swipeRelease() {
  let down = false;
  let ended: "released" | "cancelled" | null = null;
  let pending: { go: () => void; back: () => void } | null = null;
  return {
    began() {
      down = true;
      ended = null;
      pending = null;
    },
    ended(cancelled: boolean) {
      down = false;
      ended = cancelled ? "cancelled" : "released";
      const p = pending;
      pending = null;
      if (p) (cancelled ? p.back : p.go)();
    },
    /** A swipe's drag starting: the touch it belongs to should be down by now. */
    dragged() {
      if (!down) ended = "cancelled";
    },
    /** What letting go runs (go), or does instead when the touch was cancelled (back). */
    settle(go: () => void, back: () => void) {
      if (ended === "released") go();
      else if (ended === "cancelled") back();
      else pending = { go, back };
    },
  };
}

/**
 * Whether letting go of a drag can run the leading action (Read or Unread), from where the drag began: from shut it
 * can; from the trailing buttons open (the library's "right" for that drag) the swipe only ever shuts the row or
 * leaves them open, so it can't.
 */
export const leadingRuns = (from: "shut" | "left" | "right") => from !== "right";

export type RowA11yAction = { name: string; label: string; item: RowMenuItem };

/** A draft's one action in Drafts (lib/draftRows): the draft goes, the conversation stays. */
export const DELETE_DRAFT: RowMenuItem = { id: "deleteDraft", title: "Delete Draft", icon: "trash", destructive: true };

/**
 * A row's actions, for VoiceOver's actions rotor (a swipe can't be done with VoiceOver on, and a long press is
 * a double tap held): what a swipe does first, in the swipe's order, then the rest of the long-press menu, as Mail's
 * rotor offers Archive, Trash, Flag and Mark first. Worded as the long-press menu says them. A draft in Drafts
 * has its swipe's one action, Delete Draft: it opens in the composer, so there's nothing to reply to, and what's done
 * to the conversation (Archive, Trash) would take the mail it answers with it.
 */
export function rowActions(t: Pick<Thread, "unread" | "starred" | "in_inbox" | "in_trash" | "in_spam" | "draft">): RowA11yAction[] {
  if (t.draft) return [{ name: DELETE_DRAFT.id, label: DELETE_DRAFT.title, item: DELETE_DRAFT }];
  const items = menuFor(t).flat();
  const swiped = ["archive", "inbox", "trash", "untrash", "star", "unstar", "read", "unread"];
  const order = (i: RowMenuItem) => (swiped.includes(i.id) ? swiped.indexOf(i.id) : swiped.length);
  return items
    .sort((a, b) => order(a) - order(b))
    .map((item) => ({ name: item.id, label: item.title, item }));
}

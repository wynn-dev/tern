/**
 * Where you are in a conversation, kept by thread while the app runs: which messages are expanded and how far down
 * you've read. Folding or unfolding the Duo swaps one reader for another (the pushed screen and the pane beside the
 * list), and the new one picks up here instead of starting over at the top with everything collapsed.
 */
export type ReaderPlace = {
  /** Messages expanded: the unread ones as they arrive, the newest, and any you opened. */
  opened: Set<string>;
  /** The reader's scroll offset, as last seen. */
  y: number;
  /** The earlier messages of a long thread, folded into one row until you open them. */
  unfolded: boolean;
  /** Takes in the thread's messages: ones new to this reader open if unread, and the newest stays open from now on. */
  see(messages: { id: string; labels: string[] }[]): void;
  toggle(id: string): void;
  /** A reader shows this thread; call what it returns when it goes. */
  enter(): () => void;
  /** Is a reader for this thread on screen, or did one leave just now? Then a new one is a fold or unfold, and carries on from here. */
  carried(): boolean;
};

const CARRY_MS = 1500;
const KEEP = 40;
const places = new Map<string, ReaderPlace>();

export function readerPlace(account: string, thread: string, now: () => number = Date.now): ReaderPlace {
  const key = `${account}:${thread}`;
  let p = places.get(key);
  if (p) {
    // most recently used last, so the oldest go first
    places.delete(key);
    places.set(key, p);
    return p;
  }
  const seen = new Set<string>();
  let live = 0;
  let left = -Infinity;
  p = {
    opened: new Set(),
    y: 0,
    unfolded: false,
    see(messages) {
      for (const m of messages) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        if (m.labels.includes("UNREAD")) this.opened.add(m.id);
      }
      // a reply arriving while you read doesn't fold away the message you were reading
      const i = newest(messages);
      if (i >= 0) this.opened.add(messages[i].id);
    },
    toggle(id) {
      if (this.opened.has(id)) this.opened.delete(id);
      else this.opened.add(id);
    },
    enter() {
      live++;
      return () => {
        live--;
        left = now();
      };
    },
    carried: () => live > 0 || now() - left < CARRY_MS,
  };
  places.set(key, p);
  if (places.size > KEEP) places.delete(places.keys().next().value!);
  return p;
}

export const isDraft = (m: { labels: string[] }) => m.labels.includes("DRAFT");

/**
 * A conversation while replies to it are held for Undo: Tern keeps each in Drafts till it goes, so their drafts (by
 * the composer's ids, `held`) are left out rather than shown as drafts being written for the seconds before they show
 * as sent. Any other draft stays: one begun beside them, or one written in Gmail.
 */
export function withoutHeldReply<M extends { labels: string[]; internal_date: number; draft_id?: string | null }>(messages: M[], held: ReadonlySet<string>): M[] {
  if (!held.size) return messages;
  // a Tern from before these ids sends none, not even null for a draft it didn't write: the newest draft is the
  // reply, as that Tern's own app took it
  if (messages.every((m) => m.draft_id === undefined)) return withoutNewestDraft(messages);
  if (!messages.some((m) => m.draft_id && held.has(m.draft_id))) return messages;
  return messages.filter((m) => !(m.draft_id && held.has(m.draft_id)));
}

function withoutNewestDraft<M extends { labels: string[]; internal_date: number }>(messages: M[]): M[] {
  let at = -1;
  messages.forEach((m, i) => {
    if (isDraft(m) && (at < 0 || m.internal_date >= messages[at].internal_date)) at = i;
  });
  return at < 0 ? messages : messages.filter((_, i) => i !== at);
}

/**
 * The thread's newest message, always open: the newest one sent, since a draft you've begun below it isn't something
 * to read (it shows as a row you tap to go on writing, as in Mail). -1: none.
 */
export function newest(messages: { labels: string[] }[]): number {
  const i = messages.findLastIndex((m) => !isDraft(m));
  return i < 0 ? messages.length - 1 : i;
}

/** Fewest messages folded into "Earlier messages": two read rows are quicker to scan than a fold. */
const FOLD_MIN = 3;

/**
 * The messages a long thread folds into one "Earlier messages" row, as Gmail does: those between the first message
 * (it says what the thread is) and the one just before the first expanded one (what's being answered). Null: none.
 */
export function foldRange(firstOpen: number, unfolded: boolean): { from: number; to: number } | null {
  return !unfolded && firstOpen - 2 >= FOLD_MIN ? { from: 1, to: firstOpen - 1 } : null;
}

/**
 * How many lines a line of text capped at `base` may take as the text grows: the cap grows with it, so the same words
 * fit at every size (at the largest, two lines of an invite's title held only a word or three of a meeting's name).
 */
export const linesAt = (base: number, fontScale: number) => Math.max(base, Math.ceil(base * fontScale));

/** An invite's title: two lines at the usual size, more as the text grows. */
export const inviteTitleLines = (fontScale: number) => linesAt(2, fontScale);

/**
 * Is the text at one of the accessibility sizes (AX1, about 1.65, and up; the largest of the usual sizes is about
 * 1.35)? There, things set side by side go one above the other, as Mail's and Calendar's do, rather than breaking words.
 */
export const accessibilitySize = (fontScale: number) => fontScale > 1.4;

/**
 * The width of a message's Details labels (From, To, Cc, Date) beside their values, or null at the accessibility
 * sizes, where each goes over its value as in Mail. A fixed 40 pt column held "From" only at the usual sizes: at the
 * largest of them it broke into "Fro" and "m".
 */
export const detailLabelWidth = (fontScale: number): number | null => (accessibilitySize(fontScale) ? null : Math.ceil(40 * Math.max(fontScale, 1)));

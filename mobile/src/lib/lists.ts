import type { InfiniteData } from "@tanstack/react-query";
import { applyToThread } from "./actions";
import { stillListed } from "./mailboxes";
import type { Action, Thread } from "./types";

export type Page = { threads: Thread[]; next: string | null };

const isRow = (t: Thread, account: string, thread: string) => t.account_id === account && t.thread_id === thread;

/** The thread's row in a cached list, if the list has it. */
export function rowIn(data: InfiniteData<Page>, account: string, thread: string): Thread | undefined {
  for (const p of data.pages) for (const t of p.threads) if (isRow(t, account, thread)) return t;
  return undefined;
}

/**
 * A cached list of `view` once `action` is done to one thread: its row patched, or dropped once it no longer belongs.
 * An undo passes `was`, the row this list had before the action it takes back: gone from the list, it goes back in
 * at once, in date order, rather than after the next refresh.
 */
export function patchList(data: InfiniteData<Page>, view: string, unreadOnly: boolean, account: string, thread: string, action: Action, was?: Thread): InfiniteData<Page> {
  const pages = data.pages.map((p) => ({
    ...p,
    threads: p.threads.flatMap((t) => {
      if (!isRow(t, account, thread)) return [t];
      const next = applyToThread(t, action);
      // reading in Unread keeps the row while it's open; the list drops it once you move on (ThreadList)
      return action === "read" || stillListed(view, next, unreadOnly) ? [next] : [];
    }),
  }));
  if (was && pages.length && !rowIn(data, account, thread)) {
    const row = applyToThread(was, action);
    if (stillListed(view, row, unreadOnly)) {
      // newest first: before the first older row, else at the end of what's loaded
      const at = pages.findIndex((p) => p.threads.some((t) => t.last_date < row.last_date));
      const page = pages[at < 0 ? pages.length - 1 : at];
      const i = page.threads.findIndex((t) => t.last_date < row.last_date);
      page.threads.splice(i < 0 ? page.threads.length : i, 0, row);
    }
  }
  return { ...data, pages };
}

/** What the thread list showed at one render: which list (its query key), whether it had loaded, how many rows. */
export type Shown = { list: string; loaded: boolean; count: number };

/**
 * Does going from `was` to `now` animate? Only rows coming or going in the list you're looking at (the thread you
 * read collapsing out of Unread, an archive, an undo). Switching to another list (Unread or All, a mailbox, an
 * account, a search) or its first load swaps the rows at once: fading a list's worth of rows in or out shows the
 * swipe actions behind them as coloured stripes, and slides the rows that stay over the ones that go.
 */
export const animatesRowChange = (was: Shown, now: Shown) => was.list === now.list && was.loaded && now.loaded && was.count !== now.count;

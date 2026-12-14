import type { InfiniteData } from "@tanstack/react-query";
import { applyToThread } from "./actions";
import { ApiError, briefly } from "./api";
import { stillListed } from "./mailboxes";
import { threadKey, type Action, type Thread } from "./types";
import type { Order } from "./ui";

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
 * at once, where the server lists it (listedAfter), rather than after the next refresh.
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
      const at = pages.findIndex((p) => p.threads.some((t) => listedAfter(t, row)));
      const page = pages[at < 0 ? pages.length - 1 : at];
      const i = page.threads.findIndex((t) => listedAfter(t, row));
      page.threads.splice(i < 0 ? page.threads.length : i, 0, row);
    }
  }
  return { ...data, pages };
}

/**
 * The thread to open once the open one leaves the list (archived, trashed, spam): the one below it, as in Mail, or
 * the one above when it was the last. A thread the list no longer has (read in Unread, refreshed away while open)
 * goes by where the server listed it: the first row below it.
 */
export function nextAfter(data: InfiniteData<Page> | undefined, account: string, thread: string, lastDate?: number): Thread | null {
  const rows = data?.pages.flatMap((p) => p.threads) ?? [];
  const i = rows.findIndex((t) => isRow(t, account, thread));
  if (i >= 0) return rows[i + 1] ?? rows[i - 1] ?? null;
  if (lastDate === undefined) return null;
  const gone = { account_id: account, thread_id: thread, last_date: lastDate } as Thread;
  return rows.find((t) => listedAfter(t, gone)) ?? rows.at(-1) ?? null;
}

/**
 * The rows the list shows with the open thread kept in it: Unread keeps the thread you're reading listed (it's read
 * now, so the server leaves it out) until you move on. `open` is the thread to keep, or null; it goes back where the
 * server had it (listedAfter), so a thread sent the same moment as another keeps its row when you open it.
 */
export function withOpen(rows: Thread[], open: Thread | null, latest?: Thread): Thread[] {
  if (!open || rows.some((t) => isRow(t, open.account_id, open.thread_id))) return rows;
  const i = rows.findIndex((t) => listedAfter(t, open));
  const list = rows.slice();
  const preview = latest && threadKey(latest) === threadKey(open) && latest.last_date > open.last_date && !latest.labels.includes("DRAFT") ? latest : open;
  list.splice(i < 0 ? list.length : i, 0, { ...preview, unread: 0 });
  return list;
}

/**
 * The open thread a list keeps once it has left it (see withOpen), or null. Only Unread keeps one: the thread read
 * there (`held`, while it's still the open one), or one opened again by an Undo (`fallback`). Anywhere else a thread
 * that leaves the list goes: a search it doesn't match, Restore from Trash, Not Spam, Unstar.
 */
export function heldOpen(unreadList: boolean, open: string | null, held: Thread | null, fallback: () => Thread | null): Thread | null {
  if (!unreadList || !open) return null;
  return held && open === `${held.account_id}:${held.thread_id}` ? held : fallback();
}

/** What the thread list showed at one render: which list (its query key), whether it had loaded, how many pages and rows. */
export type Shown = { list: string; loaded: boolean; pages: number; count: number };

/**
 * Does going from `was` to `now` animate? Only rows coming or going in the list you're looking at (the thread you
 * read collapsing out of Unread, an archive, an undo). Switching to another list (Unread or All, a mailbox, an
 * account, a search) or its first load swaps the rows at once: fading a list's worth of rows in or out shows the
 * swipe actions behind them as coloured stripes, and slides the rows that stay over the ones that go. Nor does the
 * next page arriving as you scroll: its rows land below the screen, and animating them makes every row on the way
 * there a layout animation at the moment the list is scrolling.
 */
export const animatesRowChange = (was: Shown, now: Shown) =>
  was.list === now.list && was.loaded && now.loaded && was.pages === now.pages && was.count !== now.count;

/**
 * Does going from `was` to `now` put the list back at its top? Another list (a mailbox, an account, Unread or All, a
 * new search) starts at its own first row, as each mailbox does in Mail, rather than at the place you'd scrolled to in
 * the last one: the Inbox's twin is loaded ahead, so its rows would land under that place at once.
 */
export const startsAtTop = (was: Shown, now: Shown) => was.list !== now.list;

/**
 * How long a pull to refresh waits for Tern to answer its first ask. Tern answers it at once, so an ask that hasn't
 * answered in a few seconds won't: with Tern already known to be out of reach, sooner still, rather than spinning
 * through the 30 s a send gets.
 */
export const refreshWait = (online: boolean) => (online ? 5_000 : 2_500);

/**
 * A pull to refresh: asks Tern to check every account for new mail, then loads the list again. Returns what to tell
 * you when it didn't work, in a toast's few words as a failed action has them, or null. Tern out of reach stops at
 * the first step rather than waiting on the second too; an account Tern couldn't check (Gmail down, a sign-in
 * expired) still loads the list, which shows that account's state.
 */
export async function refreshFailure(sync: () => Promise<unknown>, reload: () => Promise<void>): Promise<string | null> {
  try {
    await sync();
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) return briefly(e, "");
  }
  try {
    await reload();
    return null;
  } catch (e) {
    return briefly(e, "Couldn't load your mail.");
  }
}

/** What the foot of the list shows: nothing, the next page loading, or that it couldn't load (`held`: loading again in its place). */
export type Foot = "none" | "loading" | "held" | "failed";

/**
 * The foot of the list, and whether to ask for the next page now. `stuck` is how many pages were loaded when the next
 * one last failed (null: none has), and comes back as it now is. A failed page keeps its row's place until the next
 * page lands, so the rows don't move under a tap: while it's asked again (Try Again, `trying`, held a moment so a
 * quick failure still shows it tried), and while the list reloads once Tern answers again, after which the next page
 * is asked for at once, as the end of the list is still where you are.
 */
export function footOf(
  s: { pages: number; hasNext: boolean; fetchingNext: boolean; nextFailed: boolean; failed: boolean; fetching: boolean; trying: boolean },
  stuck: number | null,
): { foot: Foot; stuck: number | null; fetchNext: boolean } {
  const now = s.nextFailed ? s.pages : stuck !== null && (s.pages > stuck || !s.hasNext) ? null : stuck;
  const foot: Foot =
    s.trying ? "held"
    : s.fetchingNext ? (now !== null ? "held" : "loading")
    : s.nextFailed ? "failed"
    : now === null ? "none"
    : s.failed && !s.fetching ? "failed"
    : "held";
  return { foot, stuck: now, fetchNext: now !== null && !s.trying && !s.fetching && !s.failed && s.hasNext };
}

/** How long Try Again shows it's trying, at least: a request that fails at once (no route to Tern) still shows it went. */
export const TRYING_MS = 600;

/** A list's loaded rows, each thread once (a page that came while the one before moved can repeat a row). */
function rowsOf(data: InfiniteData<Page> | undefined): Thread[] {
  const seen = new Set<string>();
  return (data?.pages.flatMap((p) => p.threads) ?? []).filter((t) => {
    const k = threadKey(t);
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

/**
 * Does `a` come below `b` in a mail list? The server's order: newest first, then by account and thread, so threads
 * sent the same millisecond keep one order across pages (db.ts threadCursor).
 */
export function listedAfter(a: Thread, b: Thread): boolean {
  if (a.last_date !== b.last_date) return a.last_date < b.last_date;
  if (a.account_id !== b.account_id) return a.account_id < b.account_id;
  return a.thread_id < b.thread_id;
}

/** The order the reader's chevrons step through, for a thread opened from the list: the rows as it shows them now. */
export function orderOf(data: InfiniteData<Page> | undefined, open: Thread): Thread[] {
  return withOpen(rowsOf(data), open);
}

/**
 * The order to keep for a thread opened from `list`, or null while that list has no rows of its own yet: a search
 * still loading shows the last one's results meanwhile, and an order of the tapped thread alone would leave the
 * chevrons nowhere to go once the new results land. With none they follow the list as it loads.
 */
export const orderFor = (list: string, data: InfiniteData<Page> | undefined, open: Thread): Order | null =>
  data ? { list, rows: orderOf(data, open) } : null;

/**
 * The threads either side of the open one, for the reader's up and down chevrons (Mail's): `prev` is the one above
 * it (newer), `next` the one below. With `order` (the list's rows when the thread was opened from it, see ui.ts
 * Order) they step through that: a thread gone from the list since keeps its place while `kept` says so (read, in
 * Unread, rather than archived), and the list's pages loaded since go on after it. Without, the rows are the list's
 * loaded pages. Either way the open thread is put back by date if they don't have it.
 * `last` says the open thread is the last row, so the list's next page is worth asking for.
 */
export function neighbours(
  data: InfiniteData<Page> | undefined,
  open: Thread | null,
  account: string,
  thread: string,
  order: Thread[] | null = null,
  kept: (t: Thread) => boolean = () => true,
): { prev: Thread | null; next: Thread | null; last: boolean } {
  const shown = traversalRows(data, open, account, thread, order, kept);
  const i = shown.findIndex((t) => isRow(t, account, thread));
  if (i < 0) return { prev: null, next: null, last: false };
  return { prev: shown[i - 1] ?? null, next: shown[i + 1] ?? null, last: i === shown.length - 1 };
}

/** Scrubbing and ordinary chevrons must agree even as a read row falls out of the Unread query. */
export function traversalRows(data: InfiniteData<Page> | undefined, open: Thread | null, account: string, thread: string,
  order: Thread[] | null, kept: (t: Thread) => boolean) {
  const live = rowsOf(data);
  let rows = live;
  if (order && data) {
    const listed = new Set(live.map(threadKey));
    const had = new Set(order.map(threadKey));
    const end = order.at(-1);
    rows = [...order.filter((t) => listed.has(threadKey(t)) || kept(t)), ...live.filter((t) => !had.has(threadKey(t)) && (!end || listedAfter(t, end)))];
  }
  return open && isRow(open, account, thread) ? withOpen(rows, open) : rows;
}

/** Freeze the detents at finger-down, but never substitute a different row for one that has disappeared. */
export function skimTarget(rows: Thread[], index: number, distance: number, live: Thread[]) {
  if (index < 0 || index >= rows.length) return null;
  const at = Math.max(0, Math.min(rows.length - 1, index - Math.round(distance / 34)));
  const row = rows[at];
  return live.find((t) => isRow(t, row.account_id, row.thread_id)) ?? null;
}

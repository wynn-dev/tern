import type { InfiniteData } from "@tanstack/react-query";
import { applyToThread } from "./actions";
import { ApiError, briefly } from "./api";
import { stillListed } from "./mailboxes";
import { threadKey, type Action, type Thread } from "./types";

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

/**
 * The thread to open once the open one leaves the list (archived, trashed, spam): the one below it, as in Mail, or
 * the one above when it was the last. A thread the list no longer has (read in Unread, refreshed away while open)
 * goes by its date: the first one older than it.
 */
export function nextAfter(data: InfiniteData<Page> | undefined, account: string, thread: string, lastDate?: number): Thread | null {
  const rows = data?.pages.flatMap((p) => p.threads) ?? [];
  const i = rows.findIndex((t) => isRow(t, account, thread));
  if (i >= 0) return rows[i + 1] ?? rows[i - 1] ?? null;
  if (lastDate === undefined) return null;
  return rows.find((t) => t.last_date < lastDate) ?? rows.at(-1) ?? null;
}

/**
 * The rows the list shows with the open thread kept in it: Unread keeps the thread you're reading listed (it's read
 * now, so the server leaves it out) until you move on. `open` is the thread to keep, or null; it goes in by date.
 */
export function withOpen(rows: Thread[], open: Thread | null): Thread[] {
  if (!open || rows.some((t) => isRow(t, open.account_id, open.thread_id))) return rows;
  const i = rows.findIndex((t) => t.last_date < open.last_date);
  const list = rows.slice();
  list.splice(i < 0 ? list.length : i, 0, { ...open, unread: 0 });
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

/** What the thread list showed at one render: which list (its query key), whether it had loaded, how many rows. */
export type Shown = { list: string; loaded: boolean; count: number };

/**
 * Does going from `was` to `now` animate? Only rows coming or going in the list you're looking at (the thread you
 * read collapsing out of Unread, an archive, an undo). Switching to another list (Unread or All, a mailbox, an
 * account, a search) or its first load swaps the rows at once: fading a list's worth of rows in or out shows the
 * swipe actions behind them as coloured stripes, and slides the rows that stay over the ones that go.
 */
export const animatesRowChange = (was: Shown, now: Shown) => was.list === now.list && was.loaded && now.loaded && was.count !== now.count;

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

/**
 * The threads either side of the open one, as the list shows them, for the reader's up and down chevrons (Mail's):
 * `prev` is the one above it (newer), `next` the one below. The rows are the list's loaded pages, each thread once,
 * with the open thread put back by date if the list no longer has it (read in Unread, as the list keeps it).
 * `trail` is the threads gone past by the chevrons in this list (see useNeighbours), put back by date the same way.
 * `last` says the open thread is the last row loaded, so the list's next page is worth asking for.
 */
export function neighbours(
  data: InfiniteData<Page> | undefined,
  open: Thread | null,
  account: string,
  thread: string,
  trail: Thread[] = [],
): { prev: Thread | null; next: Thread | null; last: boolean } {
  const seen = new Set<string>();
  let rows = (data?.pages.flatMap((p) => p.threads) ?? []).filter((t) => {
    const k = `${t.account_id}:${t.thread_id}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
  // in Unread, the threads the chevrons went past are read now and gone from the server's list: they keep their
  // places, so up after down comes back to the one you just read, the last unread one read too (the list empty) as
  // well; a list not loaded yet has no places to keep
  if (data) for (const t of trail) rows = withOpen(rows, t);
  const shown = open && isRow(open, account, thread) ? withOpen(rows, open) : rows;
  const i = shown.findIndex((t) => isRow(t, account, thread));
  if (i < 0) return { prev: null, next: null, last: false };
  return { prev: shown[i - 1] ?? null, next: shown[i + 1] ?? null, last: i === shown.length - 1 };
}

/** How many threads the trail keeps: a morning's unread, read one after another. */
const TRAIL_MAX = 50;

/**
 * The threads the reader's chevrons went past in one run of them in one list (`list`, its query key), for Unread:
 * each is read once you've been in it, so the server's list leaves it out, and without it up after down skipped the
 * thread you'd just read. `at` is the thread the run is on now. A thread opened any other way (from the list, after
 * going back to it) starts afresh: the list's rows are its neighbours again, not threads read in an earlier run.
 */
let trail: { list: string; at: string; rows: Map<string, Thread> } = { list: "", at: "", rows: new Map() };

/** The chevrons go on from `from` to `to` in `list`: the trail keeps `from`, newest last. */
export function leave(list: string, from: Thread, to: Thread) {
  const k = threadKey(from);
  if (trail.list !== list || trail.at !== k) trail = { list, at: k, rows: new Map() };
  trail.rows.delete(k);
  trail.rows.set(k, from);
  if (trail.rows.size > TRAIL_MAX) trail.rows.delete(trail.rows.keys().next().value!);
  trail.at = threadKey(to);
}

/**
 * The trail's threads for `list` while the chevrons' run is on `open` (its threadKey), each as `latest` has it now:
 * one archived, trashed or reported since (from the reader, or another device) has left for good, read or not. Only
 * Unread keeps a trail.
 */
export function trailFor(list: string, unreadList: boolean, open: string, latest: (t: Thread) => Thread = (t) => t): Thread[] {
  if (!unreadList || trail.list !== list || trail.at !== open) return [];
  return [...trail.rows.values()].map(latest).filter((t) => stillListed("inbox", t, false));
}

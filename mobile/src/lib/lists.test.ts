import { expect, test } from "bun:test";
import { ApiError } from "./api";
import { animatesRowChange, footOf, heldOpen, listedAfter, skimTarget, traversalRows, neighbours, nextAfter, orderFor, orderOf, patchList, refreshFailure, refreshWait, rowIn, startsAtTop, withOpen, type Page } from "./lists";
import type { Thread } from "./types";
import { openPreview, useUi } from "./ui";

const base = { account_id: "a", thread_id: "", subject: "", snippet: "", last_date: 0, participants: [], count: 1, unread: 1, starred: 0, in_inbox: 1, in_sent: 0, in_trash: 0, in_spam: 0, has_attachments: 0, labels: [], category: null, priority: null, summary: null, needs_reply: null, ai_at: null } satisfies Thread;
const row = (thread_id: string, last_date: number): Thread => ({ ...base, thread_id, last_date });
const list = (...pages: Thread[][]) => ({ pages: pages.map((threads, i) => ({ threads, next: i < pages.length - 1 ? `p${i + 1}` : null })), pageParams: pages.map((_, i) => (i ? `p${i}` : undefined)) });
const ids = (d: { pages: Page[] }) => d.pages.map((p) => p.threads.map((t) => t.thread_id));

test("undoing a Trash puts the thread back in the inbox at once, where it was", () => {
  const inbox = list([row("t1", 50), row("t2", 40)], [row("t3", 30), row("t4", 20)]);
  const trashed = patchList(inbox, "inbox", false, "a", "t3", "trash");
  expect(ids(trashed)).toEqual([["t1", "t2"], ["t4"]]);
  const was = rowIn(inbox, "a", "t3")!;
  const undone = patchList(trashed, "inbox", false, "a", "t3", "untrash", was);
  expect(ids(undone)).toEqual([["t1", "t2"], ["t3", "t4"]]);
  expect(rowIn(undone, "a", "t3")).toMatchObject({ in_inbox: 1, in_trash: 0 });
  // without the row it had, the list waits for the server, as before
  expect(ids(patchList(trashed, "inbox", false, "a", "t3", "untrash"))).toEqual([["t1", "t2"], ["t4"]]);
});

test("archive and spam undo the same way; a row still listed is only patched, never doubled", () => {
  const inbox = list([row("t1", 50), row("t2", 40)]);
  const was = rowIn(inbox, "a", "t1")!;
  expect(ids(patchList(patchList(inbox, "inbox", false, "a", "t1", "archive"), "inbox", false, "a", "t1", "inbox", was))).toEqual([["t1", "t2"]]);
  expect(ids(patchList(patchList(inbox, "inbox", false, "a", "t1", "spam"), "inbox", false, "a", "t1", "notspam", was))).toEqual([["t1", "t2"]]);
  // All Mail keeps an archived thread: undo leaves it where it is
  const all = patchList(inbox, "all", false, "a", "t2", "archive");
  expect(ids(patchList(all, "all", false, "a", "t2", "inbox", rowIn(inbox, "a", "t2")))).toEqual([["t1", "t2"]]);
  // the oldest thread loaded goes back at the end; into an emptied list too
  expect(ids(patchList(patchList(inbox, "inbox", false, "a", "t2", "trash"), "inbox", false, "a", "t2", "untrash", rowIn(inbox, "a", "t2")))).toEqual([["t1", "t2"]]);
  const one = list([row("t1", 50)]);
  expect(ids(patchList(patchList(one, "inbox", false, "a", "t1", "trash"), "inbox", false, "a", "t1", "untrash", was))).toEqual([["t1"]]);
});

test("an undo doesn't put a thread in a list it no longer belongs to", () => {
  // read meanwhile: Unread doesn't take it back
  const unread = list([row("t1", 50)]);
  const was = { ...rowIn(unread, "a", "t1")!, unread: 0 };
  expect(ids(patchList(list([]), "inbox", true, "a", "t1", "untrash", was))).toEqual([[]]);
});

test("only rows coming or going in the same loaded list animate, never a switch to another list", () => {
  const unread = (count: number, loaded = true, pages = 1) => ({ list: "threads|inbox||unread|", loaded, pages, count });
  const all = (count: number, loaded = true, pages = 1) => ({ list: "threads|inbox||all|", loaded, pages, count });
  // the thread you read collapses out of Unread
  expect(animatesRowChange(unread(5), unread(4))).toBe(true);
  // Unread to All and back swaps the rows at once
  expect(animatesRowChange(all(7), unread(5))).toBe(false);
  expect(animatesRowChange(unread(5), all(7))).toBe(false);
  // a list's first load, after its spinner, doesn't fade its rows in
  expect(animatesRowChange(all(0, false), all(7))).toBe(false);
  expect(animatesRowChange(unread(5), unread(5))).toBe(false);
  // the next page arriving as you scroll lands at once; an archive further down the list still collapses
  expect(animatesRowChange(all(60), all(120, true, 2))).toBe(false);
  expect(animatesRowChange(all(120, true, 2), all(119, true, 2))).toBe(true);
});

test("a pull to refresh says why it didn't work, without waiting on a second request when Tern is out of reach", async () => {
  const away = new ApiError(0, "Can't reach Tern.");
  let reloaded = 0;
  const reload = async () => void reloaded++;
  expect(await refreshFailure(async () => { throw away; }, reload)).toBe("Can't reach Tern right now.");
  expect(reloaded).toBe(0);
  // Tern answered, but couldn't check an account: the list still loads
  expect(await refreshFailure(async () => { throw new ApiError(502, "Gmail is down"); }, reload)).toBeNull();
  expect(reloaded).toBe(1);
  expect(await refreshFailure(async () => {}, async () => { throw new ApiError(500, "Tern answered 500"); })).toBe("Tern answered 500");
  expect(await refreshFailure(async () => {}, reload)).toBeNull();
  // the list itself out of reach says it as briefly
  expect(await refreshFailure(async () => {}, async () => { throw away; })).toBe("Can't reach Tern right now.");
});

test("a pull to refresh gives up within seconds when Tern is out of reach, sooner when it's known to be", () => {
  expect(refreshWait(true)).toBeLessThanOrEqual(5_000);
  expect(refreshWait(false)).toBeLessThan(refreshWait(true));
});

test("archiving the open thread beside the list opens the one below it, or above it at the end", () => {
  const inbox = list([row("t1", 50), row("t2", 40)], [row("t3", 30)]);
  expect(nextAfter(inbox, "a", "t1")?.thread_id).toBe("t2");
  // across pages
  expect(nextAfter(inbox, "a", "t2")?.thread_id).toBe("t3");
  expect(nextAfter(inbox, "a", "t3")?.thread_id).toBe("t2");
  expect(nextAfter(list([row("t1", 50)]), "a", "t1")).toBeNull();
  // read in Unread and refreshed out of the list while open: the next older one
  expect(nextAfter(inbox, "a", "gone", 45)?.thread_id).toBe("t2");
  expect(nextAfter(inbox, "a", "gone", 10)?.thread_id).toBe("t3");
  expect(nextAfter(inbox, "a", "gone")).toBeNull();
  expect(nextAfter(undefined, "a", "t1")).toBeNull();
});

test("Unread keeps the open thread listed, read, in its place by date; one already listed isn't doubled", () => {
  const rows = [row("t1", 50), row("t3", 30)];
  const open = row("t2", 40);
  const kept = withOpen(rows, open);
  expect(kept.map((t) => t.thread_id)).toEqual(["t1", "t2", "t3"]);
  expect(kept[1]!.unread).toBe(0);
  expect(withOpen(rows, row("t0", 10)).map((t) => t.thread_id)).toEqual(["t1", "t3", "t0"]);
  expect(withOpen(rows, row("t1", 50))).toBe(rows);
  expect(withOpen(rows, null)).toBe(rows);
  expect(rows.map((t) => t.thread_id)).toEqual(["t1", "t3"]);
});

test("the open Unread row follows a sent reply without moving or showing a queued draft", () => {
  const held = { ...row("coffee", 40), snippet: "blue", count: 2 };
  const sent = { ...held, last_date: 60, snippet: "green", count: 3 };
  const rows = [row("above", 50), row("below", 30)];
  const shown = withOpen(rows, held, sent);
  expect(shown.map((item) => item.thread_id)).toEqual(["above", "coffee", "below"]);
  expect(shown[1]).toMatchObject({ snippet: "green", count: 3, unread: 0 });
  for (const other of [{ ...sent, labels: ["DRAFT"] }, { ...sent, account_id: "b" }, { ...sent, last_date: 25 }]) {
    expect(withOpen(rows, held, other)[1]?.snippet).toBe("blue");
  }
});

test("only Unread keeps the open thread once it has left the list; a search, Restore from Trash or Unstar lets it go", () => {
  const open = row("t2", 40);
  const undone = row("t9", 90);
  const back = () => undone;
  // Unread: the one read here, while it's still open; else one opened again by an Undo
  expect(heldOpen(true, "a:t2", open, back)).toBe(open);
  expect(heldOpen(true, "a:t5", open, back)).toBe(undone);
  expect(heldOpen(true, null, open, back)).toBeNull();
  // anywhere else nothing is put back, even the thread that's still open beside the list
  expect(heldOpen(false, "a:t2", open, back)).toBeNull();
  expect(heldOpen(false, "a:t9", null, back)).toBeNull();
  expect(withOpen([row("t1", 50)], heldOpen(false, "a:t2", open, back)).map((t) => t.thread_id)).toEqual(["t1"]);
});

test("a page that didn't load keeps its place at the foot of the list until the next one lands", () => {
  const at = { pages: 2, hasNext: true, fetchingNext: false, nextFailed: false, failed: false, fetching: false, trying: false };
  expect(footOf(at, null)).toEqual({ foot: "none", stuck: null, fetchNext: false });
  expect(footOf({ ...at, fetchingNext: true, fetching: true }, null).foot).toBe("loading");
  // the next page failed: Try Again
  const failed = footOf({ ...at, nextFailed: true, failed: true }, null);
  expect(failed).toEqual({ foot: "failed", stuck: 2, fetchNext: false });
  // tapped: trying, in the row's place, for a moment even once it has failed again
  expect(footOf({ ...at, nextFailed: true, failed: true, trying: true }, 2).foot).toBe("held");
  // Tern answers again: the list reloads (its next-page failure forgotten), and the row holds its place meanwhile
  expect(footOf({ ...at, failed: true, fetching: true }, 2)).toEqual({ foot: "held", stuck: 2, fetchNext: false });
  // reloaded: ask for the next page at once, still in the row's place
  expect(footOf(at, 2)).toEqual({ foot: "held", stuck: 2, fetchNext: true });
  expect(footOf({ ...at, fetchingNext: true, fetching: true }, 2).foot).toBe("held");
  // it landed
  expect(footOf({ ...at, pages: 3 }, 2)).toEqual({ foot: "none", stuck: null, fetchNext: false });
  // the reload failed instead (still out of reach): Try Again again
  expect(footOf({ ...at, failed: true }, 2)).toEqual({ foot: "failed", stuck: 2, fetchNext: false });
  // the reloaded list has no more pages
  expect(footOf({ ...at, hasNext: false }, 2).foot).toBe("none");
});

test("the reader's up and down go to the rows above and below, across pages, each thread once", () => {
  const inbox = list([row("t1", 50), row("t2", 40)], [row("t2", 40), row("t3", 30), row("t4", 20)]);
  const at = (t: string) => {
    const n = neighbours(inbox, rowIn(inbox, "a", t)!, "a", t);
    return [n.prev?.thread_id ?? null, n.next?.thread_id ?? null, n.last];
  };
  expect(at("t1")).toEqual([null, "t2", false]);
  // the page boundary repeats t2: down from it is t3, not t2 again
  expect(at("t2")).toEqual(["t1", "t3", false]);
  expect(at("t4")).toEqual(["t3", null, true]);
});

test("in Unread, the thread just read (gone from the server's list) still has its neighbours by date", () => {
  const unread = list([row("t1", 50), row("t3", 30)]);
  const n = neighbours(unread, { ...row("t2", 40), unread: 0 }, "a", "t2");
  expect([n.prev?.thread_id, n.next?.thread_id]).toEqual(["t1", "t3"]);
  // a thread with no place in the list (another account's, the list not loaded) has none
  expect(neighbours(unread, null, "a", "t9")).toEqual({ prev: null, next: null, last: false });
  expect(neighbours(undefined, row("t2", 40), "a", "t2")).toEqual({ prev: null, next: null, last: true });
});

// the chevrons step through the list's order as it was when the thread was opened from it (ui.ts Order); `read` says
// which threads gone from the list since were read in the reader (rather than archived), so they keep their places
const readIn = (...ids: string[]) => (t: Thread) => ids.includes(t.thread_id);

test("in Unread, up after down comes back to the thread just read, which the server's list has dropped", () => {
  // t1 opened from Unread [t0, t1, t2, t3]; read, and left by the down chevron: the list comes back without it
  const order = orderOf(list([row("t0", 60), row("t1", 50), row("t2", 40), row("t3", 30)]), row("t1", 50));
  const after = list([row("t0", 60), row("t2", 40), row("t3", 30)]);
  const n = neighbours(after, row("t2", 40), "a", "t2", order, readIn("t1"));
  expect([n.prev?.thread_id, n.next?.thread_id]).toEqual(["t1", "t3"]);
  // further down, and back up through both
  const later = list([row("t0", 60), row("t3", 30)]);
  expect(neighbours(later, row("t3", 30), "a", "t3", order, readIn("t1", "t2")).prev?.thread_id).toBe("t2");
  expect(neighbours(list([row("t0", 60)]), { ...row("t2", 40), unread: 0 }, "a", "t2", order, readIn("t1", "t2", "t3")).prev?.thread_id).toBe("t1");
  // without the order, up skipped to t0
  expect(neighbours(after, row("t2", 40), "a", "t2").prev?.thread_id).toBe("t0");
});

test("a thread archived since the reader opened leaves the order for good; the list's later pages go on after it", () => {
  const order = orderOf(list([row("t0", 60), row("t1", 50), row("t2", 40)]), row("t1", 50));
  // t0 archived from another device: not read here, so not kept
  const after = list([row("t1", 50), row("t2", 40), row("t9", 10)]);
  const n = neighbours(after, row("t1", 50), "a", "t1", order, readIn());
  expect(n.prev).toBeNull();
  // the next page's t9 comes after the order's last row; new mail at the top (t8) doesn't break in, as in Mail
  const paged = list([row("t8", 90), row("t1", 50), row("t2", 40), row("t9", 10)]);
  expect(neighbours(paged, row("t2", 40), "a", "t2", order, readIn()).next?.thread_id).toBe("t9");
  expect(neighbours(paged, row("t1", 50), "a", "t1", order, readIn()).prev).toBeNull();
});

test("the next page's first thread, sent the same second as the order's last row, still comes after it", () => {
  // the page break fell between two threads with one timestamp: the server lists them by account, then thread id (db.ts)
  const order = orderOf(list([row("t0", 60), row("t1", 50), row("t2", 40)]), row("t1", 50));
  const paged = list([row("t0", 60), row("t1", 50), row("t2", 40)], [row("s3", 40), row("s4", 30)]);
  expect(neighbours(paged, row("t2", 40), "a", "t2", order, readIn()).next?.thread_id).toBe("s3");
  // but one that lists before it, by the same tie-break, is new mail, not the next page
  expect(listedAfter(row("s3", 40), row("t2", 40))).toBe(true);
  expect(listedAfter(row("u3", 40), row("t2", 40))).toBe(false);
  expect(listedAfter({ ...row("t2", 40), account_id: "0" }, row("t2", 40))).toBe(true);
});

test("a thread tapped while its search is still loading keeps no order, so the chevrons follow the results once they land", () => {
  expect(orderFor("search\u0000q", undefined, row("t1", 50))).toBeNull();
  expect(orderFor("search\u0000q", list([row("t1", 50), row("t2", 40)]), row("t1", 50))?.rows.map((t) => t.thread_id)).toEqual(["t1", "t2"]);
  // the results land: down is the row under it
  expect(neighbours(list([row("t1", 50), row("t2", 40)]), row("t1", 50), "a", "t1", null, readIn()).next?.thread_id).toBe("t2");
});

test("in Unread, up from the last unread thread comes back to the one just read, once the server's list is empty", () => {
  // Unread had t1 and t2: t1 read, the down chevron went on to t2, which is read too now, so the server's Unread is empty
  const order = orderOf(list([row("t1", 50), row("t2", 40)]), row("t1", 50));
  const n = neighbours(list([]), { ...row("t2", 40), unread: 0 }, "a", "t2", order, readIn("t1", "t2"));
  expect(n.prev?.thread_id).toBe("t1");
});

test("a later visit to Unread, or the run's last thread opened again from the list, has the list's rows as neighbours", () => {
  // the morning: t5 opened, read, the chevron went on to t4; then back to the list, which closes the reader and its order
  useUi.getState().openFrom({ account: "a", thread: "t5" }, { list: "unread", rows: orderOf(list([row("t5", 50), row("t4", 40)]), row("t5", 50)) });
  useUi.getState().select({ account: "a", thread: "t4" });
  expect(useUi.getState().order).not.toBeNull();
  useUi.getState().select(null);
  expect(useUi.getState().order).toBeNull();
  // the afternoon: new mail t7 and older t3 unread; t7 opened from the list, its down chevron is the row under it, t3
  const afternoon = list([row("t7", 70), row("t3", 30)]);
  expect(neighbours(afternoon, row("t7", 70), "a", "t7", orderOf(afternoon, row("t7", 70)), readIn("t5")).next?.thread_id).toBe("t3");
  // or a reply made t4 unread again, newest: opened from the list [t4, t3], down is t3, not the morning's t5
  const replied = list([row("t4", 80), row("t3", 30)]);
  expect(neighbours(replied, row("t4", 80), "a", "t4", orderOf(replied, row("t4", 80)), readIn("t5")).next?.thread_id).toBe("t3");
  // opening another thread from the list replaces the order
  useUi.getState().openFrom({ account: "a", thread: "t4" }, { list: "unread", rows: orderOf(replied, row("t4", 80)) });
  expect(useUi.getState().order?.rows.map((t) => t.thread_id)).toEqual(["t4", "t3"]);
  useUi.getState().reset();
});

test("down tapped again before the next thread has loaded goes on one more, and up comes back through both", () => {
  // Unread [t0, t1, t2, t3], t1 opened: down to t2, and down again before t2's thread has loaded (no `open` for it)
  const order = orderOf(list([row("t0", 60), row("t1", 50), row("t2", 40), row("t3", 30)]), row("t1", 50));
  const first = neighbours(list([row("t0", 60), row("t2", 40), row("t3", 30)]), null, "a", "t2", order, readIn("t1"));
  expect(first.next?.thread_id).toBe("t3");
  // on t3, t2 having loaded meanwhile and been read; up to t2, and up again to t1
  const now = list([row("t0", 60)]);
  expect(neighbours(now, row("t3", 30), "a", "t3", order, readIn("t1", "t2")).prev?.thread_id).toBe("t2");
  expect(neighbours(now, { ...row("t2", 40), unread: 0 }, "a", "t2", order, readIn("t1", "t2", "t3")).prev?.thread_id).toBe("t1");
});


test("another list starts at its top; the same list's rows coming and going keep your place", () => {
  const inbox = { list: "inbox\u0000unread", loaded: true, pages: 1, count: 40 };
  // Unread to All (loaded ahead, so its rows land at once), another mailbox, a search
  expect(startsAtTop(inbox, { list: "inbox\u0000all", loaded: true, pages: 5, count: 300 })).toBe(true);
  expect(startsAtTop(inbox, { list: "archive", loaded: false, pages: 0, count: 0 })).toBe(true);
  expect(startsAtTop(inbox, { list: "search\u0000invoice", loaded: true, pages: 1, count: 3 })).toBe(true);
  // an archive, an Undo, the next page, the first load
  expect(startsAtTop(inbox, { ...inbox, count: 39 })).toBe(false);
  expect(startsAtTop(inbox, { ...inbox, pages: 2, count: 90 })).toBe(false);
  expect(startsAtTop({ ...inbox, loaded: false, pages: 0, count: 0 }, inbox)).toBe(false);
});

test("a thread sent the same moment as another keeps its row when it's opened in Unread, undone, or left", () => {
  // the server lists ties by account, then thread, both descending (db.ts): "b" over "a", then "t9" over "t5"
  const priya = { ...row("t9", 40), account_id: "b" };
  const notes = { ...row("t5", 40), account_id: "a" };
  const older = row("t1", 30);
  // read in Unread, the server drops it; held, it goes back above the other thread of its moment, not below
  expect(withOpen([notes, older], priya).map((t) => t.thread_id)).toEqual(["t9", "t5", "t1"]);
  expect(withOpen([priya, older], notes).map((t) => t.thread_id)).toEqual(["t9", "t5", "t1"]);
  // an Undo puts it back in the same place
  const inbox = list([priya, notes, older]);
  const was = rowIn(inbox, "b", "t9");
  expect(ids(patchList(patchList(inbox, "inbox", false, "b", "t9", "archive"), "inbox", false, "b", "t9", "inbox", was))).toEqual([["t9", "t5", "t1"]]);
  // leaving a thread the list no longer has opens the one below where it was
  expect(nextAfter(list([notes, older]), "b", "t9", 40)?.thread_id).toBe("t5");
});


test("skim detents use the frozen order, clamp and never alias a removed row across accounts", () => {
  const a = row("one", 3), b = row("two", 2), c = { ...row("two", 1), account_id: "other" };
  const rows = traversalRows(list([a, b], [b, c]), a, "a", "one", null, () => false);
  expect(rows).toEqual([a, b, c]);
  expect(skimTarget(rows, 0, -34, [row("new", 4), ...rows])).toEqual(b);
  expect(skimTarget(rows, 0, -34, [a, c])).toBeNull();
  expect(skimTarget(rows, 0, -76, rows)).toEqual(c);
  expect(skimTarget(rows, 2, 300, rows)).toEqual(a);
});

test("a late tap on a different row cannot commit a preview; intentional opening clears it", () => {
  const ui = useUi.getState();
  ui.select({ account: "work", thread: "one", preview: true });
  openPreview("other", "one");
  expect(useUi.getState().selected?.preview).toBe(true);
  openPreview("work", "one");
  expect(useUi.getState().selected).toEqual({ account: "work", thread: "one" });
  ui.reset();
});

import { expect, test } from "bun:test";
import { animatesRowChange, patchList, rowIn, type Page } from "./lists";
import type { Thread } from "./types";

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
  const unread = (count: number, loaded = true) => ({ list: "threads|inbox||unread|", loaded, count });
  const all = (count: number, loaded = true) => ({ list: "threads|inbox||all|", loaded, count });
  // the thread you read collapses out of Unread
  expect(animatesRowChange(unread(5), unread(4))).toBe(true);
  // Unread to All and back swaps the rows at once
  expect(animatesRowChange(all(7), unread(5))).toBe(false);
  expect(animatesRowChange(unread(5), all(7))).toBe(false);
  // a list's first load, after its spinner, doesn't fade its rows in
  expect(animatesRowChange(all(0, false), all(7))).toBe(false);
  expect(animatesRowChange(unread(5), unread(5))).toBe(false);
});

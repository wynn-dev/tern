import { expect, test } from "bun:test";
import { applyToThread } from "./actions";
import { accountChoiceSubtitle, emptyCopy, MAILBOXES, noMailYet, mailboxCount, mailboxTitle, placeOf, searchScope, stillListed } from "./mailboxes";
import type { Thread } from "./types";

const t = { account_id: "a", thread_id: "t", subject: "", snippet: "", last_date: 0, participants: [], count: 1, unread: 1, starred: 0, in_inbox: 1, in_sent: 0, in_trash: 0, in_spam: 0, has_attachments: 0, labels: [], category: null, priority: null, summary: null, needs_reply: null, ai_at: null } satisfies Thread;

test("titles", () => {
  expect(mailboxTitle("inbox")).toBe("Inbox");
  expect(mailboxTitle("label:Clients")).toBe("Clients");
  expect(mailboxTitle("category:updates")).toBe("Updates");
});

test("archived, trashed and read threads leave the lists they no longer belong to", () => {
  expect(stillListed("inbox", applyToThread(t, "archive"), false)).toBe(false);
  expect(stillListed("all", applyToThread(t, "archive"), false)).toBe(true);
  expect(stillListed("all", applyToThread(t, "trash"), false)).toBe(false);
  expect(stillListed("trash", applyToThread(t, "trash"), false)).toBe(true);
  expect(stillListed("inbox", applyToThread(t, "read"), true)).toBe(false);
  expect(stillListed("inbox", applyToThread(t, "read"), false)).toBe(true);
  expect(stillListed("starred", applyToThread(t, "unstar"), false)).toBe(false);
  expect(stillListed("inbox", applyToThread(applyToThread(t, "archive"), "inbox"), false)).toBe(true);
  // out of Trash, a thread is back in the inbox, as the server has it (untrash adds INBOX)
  expect(stillListed("inbox", applyToThread(applyToThread(t, "trash"), "untrash"), false)).toBe(true);
});

test("a search from the Inbox looks through All Mail, so archived mail is found; elsewhere, the mailbox", () => {
  expect(searchScope("inbox")).toBe("all");
  expect(searchScope("sent")).toBe("sent");
  expect(searchScope("trash")).toBe("trash");
  expect(searchScope("label:Clients")).toBe("label:Clients");
});

test("each empty mailbox says what it is, with its own icon", () => {
  expect(emptyCopy("trash")).toMatchObject({ icon: "trash", title: "Trash Is Empty" });
  expect(emptyCopy("starred")).toMatchObject({ icon: "star", title: "No Starred Mail" });
  expect(emptyCopy("label:Clients")).toMatchObject({ icon: "tag", title: "Nothing Labelled Clients" });
  expect(emptyCopy("category:updates")).toMatchObject({ icon: "tray", title: "Nothing in Updates" });
});

test("the Mailboxes menu counts unread inbox mail and what needs a reply, for the account in view", () => {
  const counts = { categories: {}, accounts: { a: { inbox: 9, inboxUnread: 3, needsReply: 1, categories: {} }, b: { inbox: 4, inboxUnread: 2, needsReply: 0, categories: {} } } };
  expect(mailboxCount("inbox", counts, null)).toBe("5 unread");
  expect(mailboxCount("inbox", counts, "b")).toBe("2 unread");
  expect(mailboxCount("needs-reply", counts, null)).toBe("1 thread");
  expect(mailboxCount("needs-reply", counts, "b")).toBeUndefined();
  expect(mailboxCount("starred", counts, null)).toBeUndefined();
  expect(mailboxCount("inbox", undefined, null)).toBeUndefined();
});

test("the account menu names each account and counts the mailbox in view for it", () => {
  const counts = { categories: {}, accounts: { a: { inbox: 9, inboxUnread: 3, needsReply: 1, categories: {} }, b: { inbox: 4, inboxUnread: 0, needsReply: 0, categories: {} } } };
  expect(accountChoiceSubtitle("inbox", counts, { id: "a", name: "Priya Shah" })).toBe("Priya Shah · 3 unread");
  expect(accountChoiceSubtitle("inbox", counts, { id: "b", name: "Priya Shah" })).toBe("Priya Shah");
  expect(accountChoiceSubtitle("inbox", counts, { id: "a", name: " " })).toBe("3 unread");
  expect(accountChoiceSubtitle("starred", counts, { id: "b", name: "" })).toBeUndefined();
  expect(accountChoiceSubtitle("inbox", counts, null)).toBe("3 unread");
});

test("Drafts is a mailbox, after Sent, counted across accounts as the desktop app counts it", () => {
  expect(MAILBOXES.map((m) => m.view).indexOf("drafts")).toBe(MAILBOXES.map((m) => m.view).indexOf("sent") + 1);
  expect(mailboxTitle("drafts")).toBe("Drafts");
  const counts = { categories: {}, accounts: { a: { inbox: 0, inboxUnread: 0, needsReply: 0, drafts: 2, categories: {} }, b: { inbox: 0, inboxUnread: 0, needsReply: 0, drafts: 1, categories: {} } } };
  expect(mailboxCount("drafts", counts, null)).toBe("3 drafts");
  expect(mailboxCount("drafts", counts, "b")).toBe("1 draft");
  // an older Tern doesn't count drafts: nothing shown rather than "NaN"
  expect(mailboxCount("drafts", { categories: {}, accounts: { a: { inbox: 0, inboxUnread: 0, needsReply: 0, categories: {} } } }, null)).toBeUndefined();
  expect(emptyCopy("drafts")).toMatchObject({ icon: "doc", title: "No Drafts" });
  expect(stillListed("drafts", applyToThread(t, "trash"), false)).toBe(false);
  expect(stillListed("drafts", applyToThread(t, "archive"), false)).toBe(true);
});

test("a search result says which mailbox it's in, then its labels", () => {
  const names: Record<string, string> = { Label_1: "Clients", Label_2: "Receipts", Label_3: "Travel" };
  const name = (id: string) => names[id];
  expect(placeOf({ ...t, labels: ["INBOX", "UNREAD"] }, name)).toEqual({ icon: "tray", text: "Inbox" });
  expect(placeOf({ ...t, labels: ["INBOX", "Label_1"] }, name)).toEqual({ icon: "tray", text: "Inbox · Clients" });
  expect(placeOf({ ...t, in_inbox: 0, labels: [] }, name)).toEqual({ icon: "archivebox", text: "Archived" });
  // archived with a label: the label is where it's kept
  expect(placeOf({ ...t, in_inbox: 0, labels: ["Label_2"] }, name)).toEqual({ icon: "tag", text: "Receipts" });
  expect(placeOf({ ...t, in_inbox: 0, in_sent: 1, labels: ["SENT"] }, name)).toEqual({ icon: "paperplane", text: "Sent" });
  expect(placeOf({ ...t, in_inbox: 0, labels: ["DRAFT"] }, name)).toEqual({ icon: "doc", text: "Drafts" });
  expect(placeOf({ ...t, in_trash: 1, labels: ["TRASH", "Label_1"] }, name)).toEqual({ icon: "trash", text: "Trash · Clients" });
  expect(placeOf({ ...t, in_inbox: 0, in_spam: 1, labels: ["SPAM"] }, name)).toEqual({ icon: "xmark.bin", text: "Spam" });
  expect(placeOf({ ...t, labels: ["INBOX", "Label_1", "Label_2", "Label_3"] }, name)).toEqual({ icon: "tray", text: "Inbox · Clients, Receipts +1" });
});

test("a new Tern with no account says so, rather than Zero Unread; accounts on their first sync say they're coming", () => {
  expect(noMailYet(undefined)).toBeNull();
  expect(noMailYet([])).toMatchObject({ title: "No Accounts Yet", icon: "person.crop.circle.badge.plus" });
  expect(noMailYet([{ status: "syncing" }, { status: "syncing" }])).toMatchObject({ title: "Getting Your Mail", busy: true });
  // one account in is enough: the list's own empty state is true again
  expect(noMailYet([{ status: "syncing" }, { status: "idle" }])).toBeNull();
  expect(noMailYet([{ status: "idle" }])).toBeNull();
});

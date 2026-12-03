import { expect, test } from "bun:test";
import { applyToThread } from "./actions";
import { emptyCopy, mailboxCount, mailboxTitle, searchScope, stillListed } from "./mailboxes";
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
  expect(emptyCopy("trash")).toMatchObject({ icon: "trash", title: "Trash is empty" });
  expect(emptyCopy("starred")).toMatchObject({ icon: "star", title: "No starred mail" });
  expect(emptyCopy("label:Clients")).toMatchObject({ icon: "tag", title: "Nothing labelled Clients" });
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

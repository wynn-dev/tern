import { expect, test } from "bun:test";
import { applyToThread } from "./actions";
import { mailboxTitle, stillListed } from "./mailboxes";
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

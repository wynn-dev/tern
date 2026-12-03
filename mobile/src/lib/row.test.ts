import { expect, test } from "bun:test";
import { rowActions, rowLabel } from "./row";
import type { Thread } from "./types";

const now = new Date(2026, 11, 3, 15, 0);
const t = {
  account_id: "a", thread_id: "t", subject: "Sunday dinner?", snippet: "Are you still coming Sunday?", last_date: new Date(2026, 11, 2, 9, 0).getTime(),
  participants: [{ name: "Linda Rivera", email: "linda@example.com" }], count: 1, unread: 0, starred: 0, in_inbox: 1, in_sent: 0, in_trash: 0,
  in_spam: 0, has_attachments: 0, labels: [], category: null, priority: null, summary: null, needs_reply: null, ai_at: null,
} satisfies Thread;

test("VoiceOver reads a row as Mail does: flags, who, subject, when, then the preview", () => {
  expect(rowLabel(t, undefined, undefined, now)).toBe("Linda Rivera, Sunday dinner?, Yesterday, Are you still coming Sunday?");
});

test("the row's marks are read too: unread, starred, messages, attachment, the account in a mixed list", () => {
  const busy = { ...t, unread: 2, starred: 1, count: 3, has_attachments: 1, summary: "Mom asks about Sunday" };
  expect(rowLabel(busy, undefined, "sam@northwind.io", now)).toBe(
    "Unread, Starred, Linda Rivera, Sunday dinner?, Yesterday, 3 messages, Attachment, In sam@northwind.io, Mom asks about Sunday",
  );
});

test("a row's swipe actions are offered to VoiceOver, worded for the thread's state", () => {
  expect(rowActions(t).map((a) => a.label)).toEqual(["Archive", "Trash", "Star", "Mark as Unread"]);
  expect(rowActions({ unread: 1, starred: 1, in_inbox: 0 }).map((a) => a.name)).toEqual(["inbox", "trash", "unstar", "read"]);
});

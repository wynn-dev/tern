import { listDate, participantsLine, subjectOf } from "./format";
import type { Action, Thread } from "./types";

/**
 * What VoiceOver reads for a list row, in the order Mail reads its own: what's special about it first (unread,
 * starred), then who, what and when, then what the row's small marks say (messages, an attachment, the account),
 * then the preview.
 */
export function rowLabel(t: Thread, me?: string, account?: string, now = new Date()): string {
  return [
    t.unread ? "Unread" : null,
    t.starred ? "Starred" : null,
    participantsLine(t, me),
    subjectOf(t.subject),
    listDate(t.last_date, now),
    t.count > 1 ? `${t.count} messages` : null,
    t.has_attachments ? "Attachment" : null,
    account ? `In ${account}` : null,
    (t.summary || t.snippet)?.trim() || null,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * The row's swipe actions, for VoiceOver's actions rotor (a swipe can't be done with VoiceOver on): the same
 * actions, worded as the buttons say them.
 */
export function rowActions(t: Pick<Thread, "unread" | "starred" | "in_inbox">): { name: Action; label: string }[] {
  return [
    t.in_inbox ? { name: "archive", label: "Archive" } : { name: "inbox", label: "Move to Inbox" },
    { name: "trash", label: "Trash" },
    t.starred ? { name: "unstar", label: "Unstar" } : { name: "star", label: "Star" },
    t.unread ? { name: "read", label: "Mark as Read" } : { name: "unread", label: "Mark as Unread" },
  ];
}

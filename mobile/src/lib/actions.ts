import type { Action, Thread } from "./types";

/** A thread's flags after an action, as the server will have them: the optimistic copy the list shows at once. */
export function applyToThread(t: Thread, action: Action): Thread {
  switch (action) {
    case "archive": return { ...t, in_inbox: 0 };
    case "inbox": return { ...t, in_inbox: 1, in_trash: 0, in_spam: 0 };
    case "star": return { ...t, starred: 1 };
    case "unstar": return { ...t, starred: 0 };
    case "read": return { ...t, unread: 0 };
    case "unread": return { ...t, unread: Math.max(1, t.unread) };
    case "trash": return { ...t, in_trash: 1, in_inbox: 0 };
    case "untrash": return { ...t, in_trash: 0, in_inbox: 1 };
    case "spam": return { ...t, in_spam: 1, in_inbox: 0 };
    case "notspam": return { ...t, in_spam: 0, in_inbox: 1 };
  }
}

/** What takes an action back, for Undo. */
export const UNDO: Partial<Record<Action, Action>> = { archive: "inbox", trash: "untrash", spam: "notspam" };

/** What the Undo pill says. */
export const DONE: Partial<Record<Action, string>> = { archive: "Archived", trash: "Moved to Trash", spam: "Marked as Spam" };

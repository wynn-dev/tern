import type { SFSymbol } from "expo-symbols";
import type { Action, Thread } from "./types";

export type RowMenuItem = {
  id: string;
  title: string;
  icon: SFSymbol;
  destructive?: boolean;
  action?: Action;
  compose?: "reply" | "replyAll" | "forward";
};

/**
 * A row's long-press menu, grouped as Mail's: answering it, then dealing with it, then picking more, then the ones
 * that throw it away. What it offers follows the thread, as the swipe buttons do: Archive or Move to Inbox, Read or
 * Unread, Star or Unstar, Spam or Not Spam, Trash or back out of it. Reply All only once it's known to reach more
 * than one person (`replyAll` false), as in the reader.
 */
export function menuFor(t: Pick<Thread, "unread" | "starred" | "in_inbox" | "in_trash" | "in_spam">, o: { replyAll?: boolean } = {}): RowMenuItem[][] {
  return [
    [
      { id: "reply", title: "Reply", icon: "arrowshape.turn.up.left", compose: "reply" },
      ...(o.replyAll === false ? [] : [{ id: "replyAll", title: "Reply All", icon: "arrowshape.turn.up.left.2", compose: "replyAll" } as const]),
      { id: "forward", title: "Forward", icon: "arrowshape.turn.up.right", compose: "forward" },
    ],
    [
      t.in_inbox
        ? { id: "archive", title: "Archive", icon: "archivebox", action: "archive" }
        : { id: "inbox", title: "Move to Inbox", icon: "tray.and.arrow.down", action: "inbox" },
      t.unread
        ? { id: "read", title: "Mark as Read", icon: "envelope.open", action: "read" }
        : { id: "unread", title: "Mark as Unread", icon: "envelope.badge", action: "unread" },
      t.starred ? { id: "unstar", title: "Unstar", icon: "star.slash", action: "unstar" } : { id: "star", title: "Star", icon: "star", action: "star" },
    ],
    [{ id: "select", title: "Select", icon: "checkmark.circle" }],
    [
      t.in_spam
        ? { id: "notspam", title: "Not Spam", icon: "checkmark.shield", action: "notspam" }
        : { id: "spam", title: "Report Spam", icon: "xmark.bin", action: "spam" },
      t.in_trash
        ? { id: "untrash", title: "Restore from Trash", icon: "trash.slash", action: "untrash" }
        : { id: "trash", title: "Trash", icon: "trash", destructive: true, action: "trash" },
    ],
  ];
}

/**
 * The preview's size: most of the folded screen's height, leaving the menu room under it; unfolded, a page's width
 * rather than both panels', as a mail reads best at about that. 0 is UIKit's own choice (the screen's width).
 */
export function previewSize(width: number, height: number): { width: number; height: number } {
  return { width: width >= 600 ? Math.min(560, Math.round(width * 0.6)) : 0, height: Math.round(Math.min(620, height * 0.55)) };
}

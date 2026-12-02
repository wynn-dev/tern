import type { SFSymbol } from "sf-symbols-typescript";

/** Tern's views (the server's `view` values), in the order the web app's sidebar lists them. */
export type Mailbox = { view: string; title: string; icon: SFSymbol };

export const MAILBOXES: Mailbox[] = [
  { view: "inbox", title: "Inbox", icon: "tray" },
  { view: "needs-reply", title: "Needs Reply", icon: "arrowshape.turn.up.left" },
  { view: "starred", title: "Starred", icon: "star" },
  { view: "sent", title: "Sent", icon: "paperplane" },
  { view: "all", title: "All Mail", icon: "tray.2" },
  { view: "spam", title: "Spam", icon: "xmark.bin" },
  { view: "trash", title: "Trash", icon: "trash" },
];

export function mailboxTitle(view: string): string {
  if (view.startsWith("label:")) return view.slice(6);
  if (view.startsWith("category:")) return view.slice(9).replace(/^\w/, (c) => c.toUpperCase());
  return MAILBOXES.find((m) => m.view === view)?.title ?? "Mail";
}

/** Does the thread still belong in this list after an action? Used to drop it from the cache right away. */
export function stillListed(view: string, t: { in_inbox: number; in_trash: number; in_spam: number; starred: number; unread: number }, unreadOnly: boolean): boolean {
  if (view === "inbox" && (!t.in_inbox || t.in_trash || t.in_spam)) return false;
  if (view === "needs-reply" && (!t.in_inbox || t.in_trash || t.in_spam)) return false;
  if (view === "starred" && (!t.starred || t.in_trash || t.in_spam)) return false;
  if (view === "trash" && !t.in_trash) return false;
  if (view === "spam" && !t.in_spam) return false;
  if ((view === "all" || view === "sent" || view.startsWith("label:") || view.startsWith("category:")) && (t.in_trash || t.in_spam)) return false;
  if (unreadOnly && view === "inbox" && !t.unread) return false;
  return true;
}

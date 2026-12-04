import type { SFSymbol } from "sf-symbols-typescript";
import type { Account, Counts, Thread } from "./types";

/** Tern's views (the server's `view` values), in the order the web app's sidebar lists them. */
export type Mailbox = { view: string; title: string; icon: SFSymbol };

export const MAILBOXES: Mailbox[] = [
  { view: "inbox", title: "Inbox", icon: "tray" },
  { view: "needs-reply", title: "Needs Reply", icon: "arrowshape.turn.up.left" },
  { view: "starred", title: "Starred", icon: "star" },
  { view: "sent", title: "Sent", icon: "paperplane" },
  { view: "drafts", title: "Drafts", icon: "doc" },
  { view: "all", title: "All Mail", icon: "tray.2" },
  { view: "spam", title: "Spam", icon: "xmark.bin" },
  { view: "trash", title: "Trash", icon: "trash" },
];

export function mailboxTitle(view: string): string {
  if (view.startsWith("label:")) return view.slice(6);
  if (view.startsWith("category:")) return view.slice(9).replace(/^\w/, (c) => c.toUpperCase());
  return MAILBOXES.find((m) => m.view === view)?.title ?? "Mail";
}

/**
 * Where a search looks. From the Inbox it's All Mail, as in Mail and Gmail: Tern's Inbox empties as you archive, and
 * the mail you look for is mostly what you've already dealt with. From any other mailbox, that mailbox.
 */
export const searchScope = (view: string) => (view === "inbox" ? "all" : view);

/** Does the thread still belong in this list after an action? Used to drop it from the cache right away. */
export function stillListed(view: string, t: { in_inbox: number; in_trash: number; in_spam: number; starred: number; unread: number }, unreadOnly: boolean): boolean {
  if (view === "inbox" && (!t.in_inbox || t.in_trash || t.in_spam)) return false;
  if (view === "needs-reply" && (!t.in_inbox || t.in_trash || t.in_spam)) return false;
  if (view === "starred" && (!t.starred || t.in_trash || t.in_spam)) return false;
  if (view === "trash" && !t.in_trash) return false;
  if (view === "spam" && !t.in_spam) return false;
  if ((view === "all" || view === "sent" || view === "drafts" || view.startsWith("label:") || view.startsWith("category:")) && (t.in_trash || t.in_spam)) return false;
  if (unreadOnly && view === "inbox" && !t.unread) return false;
  return true;
}

/**
 * What an empty mailbox says, in the words the web app uses: its own icon and what lands there, rather than the same
 * tray for all. The Inbox's own (Inbox Zero, Zero Unread) and a search's are the list's. Titles are in title case, as
 * iOS's own empty views (No Results, No Mail) are.
 */
/**
 * Why a list is empty before any mail could be in it, ahead of what the mailbox itself says: a new Tern with no account
 * yet (where "Zero Unread" would be untrue, and New Message has nothing to send from), or accounts all still on their
 * first sync. Nothing once any account is in, or while the accounts aren't known yet.
 */
export function noMailYet(accounts: Pick<Account, "status">[] | undefined): { icon: SFSymbol; title: string; line: string; busy?: true } | null {
  if (!accounts) return null;
  if (!accounts.length) return { icon: "person.crop.circle.badge.plus", title: "No Accounts Yet", line: "Add a Google account in Tern on your computer, and its mail shows up here." };
  if (accounts.every((a) => a.status === "syncing")) return { icon: "tray.and.arrow.down", title: "Getting Your Mail", line: "Tern is fetching it from Gmail. It shows up here as it arrives.", busy: true };
  return null;
}

export function emptyCopy(view: string): { icon: SFSymbol; title: string; line: string } {
  const icon = MAILBOXES.find((m) => m.view === view)?.icon ?? (view.startsWith("label:") ? "tag" : "tray");
  const title = mailboxTitle(view);
  if (view === "needs-reply") return { icon, title: "Nothing Needs a Reply", line: "Threads waiting on an answer from you show up here." };
  if (view === "starred") return { icon, title: "No Starred Mail", line: "Swipe left on a thread and tap Star to keep it here." };
  if (view === "sent") return { icon, title: "Nothing Sent Yet", line: "Mail you send shows up here." };
  if (view === "drafts") return { icon, title: "No Drafts", line: "Mail you start and don't send is kept here, and in Gmail." };
  if (view === "all") return { icon, title: "No Mail Yet", line: "Your mail shows up here as it syncs." };
  if (view === "spam") return { icon, title: "No Spam", line: "Mail Gmail flags as spam lands here." };
  if (view === "trash") return { icon, title: "Trash Is Empty", line: "Mail you trash shows up here." };
  if (view.startsWith("label:")) return { icon, title: `Nothing Labelled ${title}`, line: "Mail with this label shows up here." };
  return { icon, title: `Nothing in ${title}`, line: "Mail that lands here shows up instantly." };
}

/**
 * The count the Mailboxes menu shows under a mailbox, as Mail does beside it: the Inbox's unread, what needs a reply
 * and the drafts, for the account you're looking at or all of them. Nothing when there's none to show.
 */
export function mailboxCount(view: string, counts: Counts | undefined, account: string | null): string | undefined {
  const scoped = Object.entries(counts?.accounts ?? {}).filter(([id]) => !account || id === account).map(([, c]) => c);
  const sum = (f: (c: (typeof scoped)[number]) => number | undefined) => scoped.reduce((s, c) => s + (f(c) ?? 0), 0);
  const n = view === "inbox" ? sum((c) => c.inboxUnread) : view === "needs-reply" ? sum((c) => c.needsReply) : view === "drafts" ? sum((c) => c.drafts) : 0;
  if (!n) return undefined;
  if (view === "inbox") return `${n} unread`;
  if (view === "drafts") return `${n} ${n === 1 ? "draft" : "drafts"}`;
  return `${n} ${n === 1 ? "thread" : "threads"}`;
}

/**
 * Where a search result lives, as Mail names each result's mailbox: Inbox, Trash, Spam, Drafts, Sent, or Archived
 * (out of the Inbox), then its labels. `labelName` gives a user label's name by its id, or nothing for Gmail's own.
 */
export function placeOf(
  t: Pick<Thread, "in_inbox" | "in_sent" | "in_trash" | "in_spam" | "labels">,
  labelName: (id: string) => string | undefined,
): { icon: SFSymbol; text: string } {
  const labels = [...new Set(t.labels.flatMap((id) => labelName(id) ?? []))];
  const shown = labels.slice(0, 2).join(", ") + (labels.length > 2 ? ` +${labels.length - 2}` : "");
  const box: { icon: SFSymbol; title: string } | null = t.in_trash
    ? { icon: "trash", title: "Trash" }
    : t.in_spam
      ? { icon: "xmark.bin", title: "Spam" }
      : t.in_inbox
        ? { icon: "tray", title: "Inbox" }
        : // archived with a label: the label is where it's kept
          labels.length
          ? null
          : t.labels.includes("DRAFT") && !t.in_sent
            ? { icon: "doc", title: "Drafts" }
            : t.in_sent
              ? { icon: "paperplane", title: "Sent" }
              : { icon: "archivebox", title: "Archived" };
  if (!box) return { icon: "tag", text: shown };
  return { icon: box.icon, text: shown ? `${box.title} · ${shown}` : box.title };
}

/**
 * What the account menu says under an account (or under All Accounts, `account` null): its name, and what the
 * mailbox you're in holds for it, as Mail's account list counts each inbox ("Priya Shah · 3 unread").
 */
export function accountChoiceSubtitle(view: string, counts: Counts | undefined, account: Pick<Account, "id" | "name"> | null): string | undefined {
  return [account?.name?.trim(), mailboxCount(view, counts, account?.id ?? null)].filter(Boolean).join(" · ") || undefined;
}

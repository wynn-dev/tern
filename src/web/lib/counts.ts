import type { Counts } from "./api";

export type ScopedCounts = { inbox: number; inboxUnread: number; needsReply: number; drafts: number; categories: Record<string, number> };

/** The sidebar's counts for one account, or summed over all of them when `account` is null. */
export function scopedCounts(counts: Counts | undefined, account: string | null): ScopedCounts {
  if (!counts) return { inbox: 0, inboxUnread: 0, needsReply: 0, drafts: 0, categories: {} };
  if (account) {
    const c = counts.accounts[account];
    return { inbox: c?.inbox ?? 0, inboxUnread: c?.inboxUnread ?? 0, needsReply: c?.needsReply ?? 0, drafts: c?.drafts ?? 0, categories: c?.categories ?? {} };
  }
  const all = Object.values(counts.accounts);
  return {
    inbox: all.reduce((n, c) => n + (c.inbox ?? 0), 0),
    inboxUnread: all.reduce((n, c) => n + c.inboxUnread, 0),
    needsReply: all.reduce((n, c) => n + c.needsReply, 0),
    drafts: all.reduce((n, c) => n + (c.drafts ?? 0), 0),
    categories: counts.categories,
  };
}

/**
 * Unread threads in the whole view, not just the pages loaded so far, for the list header.
 * Only the inbox and smart views have a count (theirs are unread inbox mail); other views get undefined.
 */
export function viewUnread(view: string, c: ScopedCounts): number | undefined {
  if (view === "inbox") return c.inboxUnread;
  if (view.startsWith("category:")) return c.categories[view.slice(9)] ?? 0;
  return undefined;
}

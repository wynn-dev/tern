import type { Account } from "./types";

/** When this copy of the app started: a list dated before it is the last launch's snapshot (lib/launch), not Tern's answer. */
export const STARTED_AT = Date.now();

export type ZeroUnread =
  /** Tern has said there's nothing unread, and nothing says that might be wrong: the moment */
  | { kind: "caught-up" }
  /** nothing unread listed, but it can't be trusted yet: a plain message saying why, no celebration */
  | { kind: "unsure"; title: string; line: string }
  /** the list shown is the last launch's, and Tern's answer is on its way: nothing yet, rather than a moment it may take back */
  | { kind: "checking" };

/**
 * What an empty Unread inbox says. The moment is only for a zero Tern has just told this phone about: not one left in
 * the last launch's snapshot while Tern answers, not while Tern can't be reached, and not while an account in view
 * can't sync, is held back by Gmail or is still on its first sync, where mail may be missing rather than read.
 * Loading, failures, a search and a Tern with no accounts are said before this (ThreadList), so they never get here.
 */
export function zeroUnread(o: {
  accounts: Pick<Account, "id" | "status" | "connected">[] | undefined;
  /** the account the inbox is scoped to; null for all of them */
  account: string | null;
  offline: boolean;
  /** when the list shown was last set, from Tern or by an action on this phone */
  listedAt: number;
  startedAt?: number;
}): ZeroUnread {
  // before the snapshot's wait: offline, no answer is coming to end it
  if (o.offline) return { kind: "unsure", title: "No Unread Mail", line: "Tern can't be reached right now, so new mail may not be here yet." };
  if (o.listedAt < (o.startedAt ?? STARTED_AT)) return { kind: "checking" };
  const inView = (o.accounts ?? []).filter((a) => !o.account || a.id === o.account);
  if (inView.some((a) => a.status === "error" || !a.connected))
    return { kind: "unsure", title: "No Unread Mail", line: inView.length > 1 ? "An account can't sync right now, so some mail may be missing." : "This account can't sync right now, so some mail may be missing." };
  if (inView.some((a) => a.status === "limited")) return { kind: "unsure", title: "No Unread Mail", line: "Gmail is asking Tern to slow down, so new mail may not be here yet." };
  if (inView.some((a) => a.status === "syncing")) return { kind: "unsure", title: "No Unread Mail Yet", line: "Tern is still fetching mail from Gmail." };
  return { kind: "caught-up" };
}

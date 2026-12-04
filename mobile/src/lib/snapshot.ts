import type { InfiniteData } from "@tanstack/react-query";
import type { Page } from "./lists";
import type { AccountsResponse } from "./types";

/**
 * The inbox as it was last shown, kept so the next launch opens on it at once, as Mail does, rather than on a spinner
 * while Tern answers over the network. It's replaced by Tern's answer moments later.
 */
export type Snapshot = {
  v: typeof VERSION;
  /** The server it came from: pairing with another Tern doesn't show this one's mail. */
  server: string;
  savedAt: number;
  accounts: AccountsResponse;
  /** The lists the app opens on, by their query key, first page only. */
  lists: [key: readonly unknown[], page: Page][];
};

const VERSION = 1;
/** Older than this, the inbox it shows has moved on too far to be worth a glimpse. */
export const MAX_AGE_MS = 3 * 24 * 60 * 60_000;

export function toSnapshot(server: string, savedAt: number, accounts: AccountsResponse | undefined, lists: [readonly unknown[], InfiniteData<Page> | undefined][]): Snapshot | null {
  if (!server || !accounts) return null;
  const kept = lists.flatMap(([key, data]) => (data?.pages[0] ? [[key, data.pages[0]] as [readonly unknown[], Page]] : []));
  return kept.length ? { v: VERSION, server, savedAt, accounts, lists: kept } : null;
}

/** The snapshot in raw, if it's this server's, recent and of this version; else null. */
export function fromSnapshot(raw: string | null, server: string, now: number): Snapshot | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<Snapshot>;
    if (s.v !== VERSION || s.server !== server || typeof s.savedAt !== "number" || now - s.savedAt > MAX_AGE_MS || now < s.savedAt) return null;
    if (!s.accounts || !Array.isArray(s.lists)) return null;
    return s as Snapshot;
  } catch {
    return null;
  }
}

/**
 * Where you were (the mailbox, its account, Unread or All, the open thread), kept as the app goes to the background:
 * iOS may end it there, and the next launch opens where you left it, as Mail does, rather than on the Inbox. The
 * open thread's messages go with it, so it shows at once, with Tern out of reach too.
 */
export type Place = {
  v: typeof PLACE_VERSION;
  server: string;
  savedAt: number;
  view: string;
  account: string | null;
  unreadOnly: boolean;
  selected: { account: string; thread: string } | null;
  /** The open thread as the reader had it, if it wasn't too big to keep. */
  thread: unknown;
};

const PLACE_VERSION = 1;
/** An open thread bigger than this (long HTML mail, many replies) is fetched again rather than kept. */
export const PLACE_THREAD_MAX = 512 * 1024;

export function toPlace(server: string, savedAt: number, ui: Pick<Place, "view" | "account" | "unreadOnly" | "selected">, thread: unknown): string | null {
  if (!server) return null;
  const base = { v: PLACE_VERSION, server, savedAt, view: ui.view, account: ui.account, unreadOnly: ui.unreadOnly, selected: ui.selected };
  const whole = JSON.stringify({ ...base, thread: ui.selected ? (thread ?? null) : null });
  return whole.length <= PLACE_THREAD_MAX ? whole : JSON.stringify({ ...base, thread: null });
}

/**
 * The place in raw, if it's this server's, recent and of this version; else null. An account filter for an account
 * Tern no longer has (`accounts`, when known) goes back to all of them, and its open thread with it.
 */
export function fromPlace(raw: string | null, server: string, now: number, accounts?: string[]): Place | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<Place>;
    if (p.v !== PLACE_VERSION || p.server !== server || typeof p.savedAt !== "number" || now - p.savedAt > MAX_AGE_MS || now < p.savedAt) return null;
    if (typeof p.view !== "string" || typeof p.unreadOnly !== "boolean") return null;
    const sel = p.selected && typeof p.selected.account === "string" && typeof p.selected.thread === "string" ? p.selected : null;
    const account = typeof p.account === "string" ? p.account : null;
    const gone = (id: string) => !!accounts && !accounts.includes(id);
    if (account && gone(account)) return { ...(p as Place), account: null, selected: null, thread: null };
    if (sel && gone(sel.account)) return { ...(p as Place), account, selected: null, thread: null };
    return { ...(p as Place), account, selected: sel, thread: sel ? (p.thread ?? null) : null };
  } catch {
    return null;
  }
}

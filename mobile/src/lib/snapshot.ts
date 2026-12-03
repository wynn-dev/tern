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

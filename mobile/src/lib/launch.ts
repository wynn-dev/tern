import { hashKey, type InfiniteData } from "@tanstack/react-query";
import { File, Paths } from "expo-file-system";
import { AppState } from "react-native";
import { queryClient, threadsKey } from "./client";
import type { Page } from "./lists";
import { useSession } from "./session";
import { fromSnapshot, toSnapshot } from "./snapshot";
import type { AccountsResponse } from "./types";

/** The lists the app opens on: the Inbox of every account, Unread and its twin All (a tap apart). */
const LISTS = [true, false].map((unreadOnly) => threadsKey({ view: "inbox", account: null, unreadOnly, query: "" }));
const LIST_HASHES = new Set(LISTS.map((k) => hashKey(k)));
const ACCOUNTS = hashKey(["accounts"]);
/** Saved once the list settles, not on every live update. */
const SAVE_AFTER_MS = 2_000;

// in Caches: iOS may clear it when space runs out, and that only costs one launch its head start
const file = () => new File(Paths.cache, "launch-inbox.json");

/**
 * Opens on the last inbox from the first frame, and keeps that inbox on disk as it changes. Call once, before the app
 * renders: reading the pairing (useSession.load) fills the cache before the list that reads it draws.
 */
export function keepLaunchInbox() {
  let restoring = false;
  useSession.subscribe((s, prev) => {
    if (s.loaded && !prev.loaded && s.pairing) {
      restoring = true;
      restore(s.pairing.server);
      restoring = false;
    }
    // unpaired: what it showed goes with the pairing
    if (prev.pairing && !s.pairing) drop();
  });

  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    save();
  };
  queryClient.getQueryCache().subscribe((e) => {
    if (restoring || e.type !== "updated" || e.action.type !== "success") return;
    if (e.query.queryHash !== ACCOUNTS && !LIST_HASHES.has(e.query.queryHash)) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, SAVE_AFTER_MS);
  });
  // leaving the app may be the last chance before it's ended
  AppState.addEventListener("change", (state) => state === "background" && flush());
}

function restore(server: string) {
  let raw: string | null = null;
  try {
    const f = file();
    raw = f.exists ? f.textSync() : null;
  } catch {
    return;
  }
  const s = fromSnapshot(raw, server, Date.now());
  if (!s) return;
  // kept as old as they are, so they're stale at once and Tern's answer replaces them as the screen mounts
  queryClient.setQueryData(["accounts"], s.accounts, { updatedAt: s.savedAt });
  for (const [key, page] of s.lists) {
    if (LIST_HASHES.has(hashKey(key))) queryClient.setQueryData<InfiniteData<Page>>(key, { pages: [page], pageParams: [undefined] }, { updatedAt: s.savedAt });
  }
}

function save() {
  const server = useSession.getState().pairing?.server;
  if (!server) return;
  const snap = toSnapshot(
    server,
    Date.now(),
    queryClient.getQueryData<AccountsResponse>(["accounts"]),
    LISTS.map((k) => [k, queryClient.getQueryData<InfiniteData<Page>>(k)]),
  );
  if (!snap) return;
  // a launch without it only waits for Tern, as before
  try {
    const f = file();
    if (!f.exists) f.create();
    void f.write(JSON.stringify(snap)).catch(() => {});
  } catch {}
}

function drop() {
  try {
    const f = file();
    if (f.exists) f.delete();
  } catch {
    // nothing to forget
  }
}

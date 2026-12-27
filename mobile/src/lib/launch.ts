import { hashKey, type InfiniteData } from "@tanstack/react-query";
import { File, Paths } from "expo-file-system";
import { AppState } from "react-native";
import { queryClient, threadsKey } from "./client";
import type { Page } from "./lists";
import { useSession } from "./session";
import { fromPlace, fromSnapshot, toPlace, toSnapshot } from "./snapshot";
import { useUi } from "./ui";
import { useWidgetLink } from "./widget-links";
import type { AccountsResponse } from "./types";

/** The lists the app opens on: the Inbox of every account, Unread and its twin All (a tap apart). */
const LISTS = [true, false].map((unreadOnly) => threadsKey({ view: "inbox", account: null, unreadOnly, query: "" }));
const LIST_HASHES = new Set(LISTS.map((k) => hashKey(k)));
const ACCOUNTS = hashKey(["accounts"]);
/** Saved once the list settles, not on every live update. */
const SAVE_AFTER_MS = 2_000;

// in Caches: iOS may clear it when space runs out, and that only costs one launch its head start
const file = () => new File(Paths.cache, "launch-inbox.json");
const placeFile = () => new File(Paths.cache, "launch-place.json");

/**
 * Opens on the last inbox from the first frame, and keeps that inbox on disk as it changes. Call once, before the app
 * renders: reading the pairing (useSession.load) fills the cache before the list that reads it draws.
 */
export function keepLaunchInbox() {
  let restoring = false;
  useSession.subscribe((s, prev) => {
    if (s.loaded && !prev.loaded && s.pairing) {
      restoring = true;
      const accounts = restore(s.pairing.server);
      if (!useWidgetLink.getState().pending) restorePlace(s.pairing.server, accounts);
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
  AppState.addEventListener("change", (state) => {
    if (state !== "background") return;
    flush();
    savePlace();
  });
}

/** Puts the kept inbox in the cache; returns the accounts it had, if any. */
function restore(server: string): string[] | undefined {
  const s = fromSnapshot(read(file), server, Date.now());
  if (!s) return undefined;
  // kept as old as they are, so they're stale at once and Tern's answer replaces them as the screen mounts
  queryClient.setQueryData(["accounts"], s.accounts, { updatedAt: s.savedAt });
  for (const [key, page] of s.lists) {
    if (LIST_HASHES.has(hashKey(key))) queryClient.setQueryData<InfiniteData<Page>>(key, { pages: [page], pageParams: [undefined] }, { updatedAt: s.savedAt });
  }
  return s.accounts.accounts.map((a) => a.id);
}

/** Opens where you were when iOS ended the app: the mailbox, account, filter and open thread (lib/snapshot Place). */
function restorePlace(server: string, accounts: string[] | undefined) {
  const p = fromPlace(read(placeFile), server, Date.now(), accounts);
  if (!p) return;
  // its messages as they were, stale at once, so it shows while Tern's answer comes (or doesn't)
  if (p.selected && p.thread) queryClient.setQueryData(["thread", p.selected.account, p.selected.thread], p.thread, { updatedAt: p.savedAt });
  // the mail screen pushes the open thread when folded, as it mounts (app/(places)/(mail)/index.tsx)
  useUi.setState({ view: p.view, account: p.account, unreadOnly: p.unreadOnly, selected: p.selected });
}

function savePlace() {
  const server = useSession.getState().pairing?.server;
  if (!server) return;
  const ui = useUi.getState();
  const raw = toPlace(server, Date.now(), ui, ui.selected ? queryClient.getQueryData(["thread", ui.selected.account, ui.selected.thread]) : null);
  if (!raw) return;
  try {
    const f = placeFile();
    if (!f.exists) f.create();
    f.writeSync(raw);
  } catch {}
}

function read(f: () => File): string | null {
  try {
    const file = f();
    return file.exists ? file.textSync() : null;
  } catch {
    return null;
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
  for (const f of [file, placeFile]) {
    try {
      const it = f();
      if (it.exists) it.delete();
    } catch {
      // nothing to forget
    }
  }
}

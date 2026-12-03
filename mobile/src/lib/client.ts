import { hashKey, QueryClient, useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { useEffect } from "react";
import { AppState } from "react-native";
import EventSource from "react-native-sse";
import { create } from "zustand";
import { applyToThread, DONE, UNDO } from "./actions";
import { ApiError, createApi } from "./api";
import { retryDelay, useConnection } from "./connection";
import { patchList, rowIn, type Page } from "./lists";
import { useSession } from "./session";
import type { Action, Thread, TernEvent } from "./types";
import { useUi } from "./ui";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      gcTime: 30 * 60_000,
      retry: (n, e) => !(e instanceof ApiError && (e.status === 401 || e.status === 404)) && n < 2,
    },
  },
});

/** Ends this phone's pairing: forgets the token and everything shown with it, back to the pairing screen. */
export async function signOut(why?: string) {
  queryClient.clear();
  useUi.getState().reset();
  useToast.getState().hide();
  useConnection.setState({ online: true, lastSeen: null });
  await useSession.getState().forget(why);
}

const REVOKED = "This iPhone was unpaired from Tern on the computer. Scan a new code to pair it again.";
/** A refused token ends the pairing, unless it's an old one answered late, after pairing again. */
const refused = (token: string | null) => {
  if (useSession.getState().pairing?.token === token) void signOut(REVOKED);
};

export const api = createApi(
  () => {
    const p = useSession.getState().pairing;
    return { server: p?.server ?? "", token: p?.token ?? null };
  },
  { onUnauthorized: refused, onReachable: (ok) => useConnection.getState().report(ok) },
);

export const threadsKey = (p: { view: string; account: string | null; unreadOnly: boolean; query: string }) =>
  ["threads", p.view, p.account ?? "", p.query ? "search" : p.unreadOnly && p.view === "inbox" ? "unread" : "all", p.query] as const;

export function useAccounts() {
  return useQuery({ queryKey: ["accounts"], queryFn: () => api.accounts() });
}

export function useThreads() {
  const { view, account, unreadOnly, query } = useUi();
  const unread = unreadOnly && view === "inbox" && !query;
  return useInfiniteQuery({
    queryKey: threadsKey({ view, account, unreadOnly, query }),
    queryFn: ({ pageParam }) => api.threads({ view, account: account ?? undefined, q: query || undefined, unread, cursor: pageParam, limit: 60 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
  });
}

export function useThread(account: string | undefined, thread: string | undefined) {
  return useQuery({
    queryKey: ["thread", account, thread],
    queryFn: () => api.thread(account!, thread!),
    enabled: !!account && !!thread,
  });
}

/** The pill at the bottom after archiving or deleting: what happened, and Undo. */
export const useToast = create<{ text: string | null; undo: (() => void) | null; id: number; show: (text: string, undo?: () => void) => void; hide: () => void }>((set) => ({
  text: null,
  undo: null,
  id: 0,
  show: (text, undo) => set((s) => ({ text, undo: undo ?? null, id: s.id + 1 })),
  hide: () => set({ text: null, undo: null }),
}));

/**
 * Patches every cached list and the open thread as if the action were done, and returns how to put them back and,
 * by list, the rows it took out. An undo passes those back in, so the thread is listed again at once.
 */
function patchCaches(account: string, thread: string, action: Action, was?: Map<string, Thread>) {
  const lists = queryClient.getQueriesData<InfiniteData<Page>>({ queryKey: ["threads"] });
  const removed = new Map<string, Thread>();
  for (const [key, data] of lists) {
    if (!data) continue;
    const [, view, , mode] = key as unknown as [string, string, string, string];
    const next = patchList(data, view, mode === "unread", account, thread, action, was?.get(hashKey(key)));
    const row = rowIn(data, account, thread);
    if (row && !rowIn(next, account, thread)) removed.set(hashKey(key), row);
    queryClient.setQueryData<InfiniteData<Page>>(key, next);
  }
  const one = queryClient.getQueryData<{ thread: Thread }>(["thread", account, thread]);
  if (one) queryClient.setQueryData(["thread", account, thread], { ...one, thread: applyToThread(one.thread, action) });
  const restore = () => {
    for (const [key, data] of lists) queryClient.setQueryData(key, data);
    if (one) queryClient.setQueryData(["thread", account, thread], one);
  };
  return { restore, removed };
}

const counted: Partial<Record<Action, number>> = { archive: -1, trash: -1, spam: -1 };

/** Does an action on a thread: optimistic everywhere at once, with a haptic, and an Undo for the ones that remove it. */
export async function act(account: string, thread: string, action: Action, opts: { undo?: Map<string, Thread>; quiet?: boolean } = {}) {
  // a refetch still on its way (from the action being undone) would land the list without the thread again
  if (opts.undo) await queryClient.cancelQueries({ queryKey: ["threads"] });
  const { restore, removed } = patchCaches(account, thread, action, opts.undo);
  if (!opts.quiet) {
    if (counted[action]) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    else void Haptics.selectionAsync();
  }
  const ui = useUi.getState();
  if (counted[action] && ui.selected?.account === account && ui.selected.thread === thread) ui.select(null);
  const back = UNDO[action];
  if (back && DONE[action] && !opts.undo) {
    useToast.getState().show(DONE[action]!, () => {
      useToast.getState().hide();
      void act(account, thread, back, { undo: removed });
    });
  }
  try {
    await api.act(account, thread, action, !!opts.undo);
  } catch (e) {
    restore();
    useToast.getState().show(e instanceof Error ? e.message : "That didn't work");
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  } finally {
    void queryClient.invalidateQueries({ queryKey: ["accounts"] });
  }
}

/**
 * Tern's live events (one SSE stream), batched for 250 ms and turned into cache invalidations, as the web app does,
 * so new mail and changes from other devices show without polling. It also keeps the connection honest: when Tern
 * stops answering, the phone says so and asks again on a backoff, and once Tern answers (that ask, any other request,
 * or the app coming back) the stream reopens and everything on screen refreshes. A refused token ends the pairing.
 */
export function useLiveEvents() {
  const pairing = useSession((s) => s.pairing);
  useEffect(() => {
    if (!pairing) return;
    let es: EventSource | null = null;
    let pending: TernEvent[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let misses = 0;
    let opened = false;
    let live = false;
    const flush = () => {
      timer = null;
      const batch = pending;
      pending = [];
      let lists = false;
      for (const e of batch) {
        if (e.type === "threads" || e.type === "ai") {
          lists = true;
          for (const [a, t] of e.keys) void queryClient.invalidateQueries({ queryKey: ["thread", a, t] });
        } else if (e.type === "account" || e.type === "sync") lists = true;
      }
      if (lists) {
        void queryClient.invalidateQueries({ queryKey: ["threads"] });
        void queryClient.invalidateQueries({ queryKey: ["accounts"] });
      }
    };
    // while Tern doesn't answer, ask it again, less often each time; an answer flips `online` and reopens below
    const probe = () => {
      if (retry || AppState.currentState !== "active") return;
      retry = setTimeout(async () => {
        await api.session().catch(() => {});
        retry = null;
        if (useConnection.getState().online) return;
        misses++;
        probe();
      }, retryDelay(misses));
    };
    const open = () => {
      es?.close();
      live = false;
      es = new EventSource(`${pairing.server}/api/events`, {
        headers: pairing.token ? { Authorization: `Bearer ${pairing.token}` } : {},
        pollingInterval: 3000,
        timeoutBeforeConnection: 0,
      });
      es.addEventListener("message", (m) => {
        if (!m.data) return;
        try {
          pending.push(JSON.parse(m.data) as TernEvent);
        } catch {
          return;
        }
        timer ??= setTimeout(flush, 250);
      });
      es.addEventListener("open", () => {
        live = true;
        useConnection.getState().report(true);
        // the stream reopened: whatever happened meanwhile was missed, so refresh what's on screen
        if (opened) void queryClient.invalidateQueries();
        opened = true;
      });
      es.addEventListener("error", (e) => {
        if (e.type !== "error") return;
        if (e.xhrStatus === 401) return refused(pairing.token);
        // no answer at all: the stream doesn't try again by itself after that, so the probe takes over
        if (!e.xhrStatus) {
          es?.close();
          live = false;
          useConnection.getState().report(false);
        }
      });
    };
    open();
    const offline = useConnection.subscribe((s, prev) => {
      if (!s.online) return probe();
      if (prev.online) return;
      misses = 0;
      if (retry) clearTimeout(retry);
      retry = null;
      // Tern answered something else first (a probe, a pull to refresh): the stream comes back too
      if (!live) open();
    });
    if (!useConnection.getState().online) probe();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") {
        open();
        void api.syncAll().catch(() => {});
        if (!useConnection.getState().online) probe();
      } else if (s === "background") {
        es?.close();
        live = false;
        if (retry) clearTimeout(retry);
        retry = null;
      }
    });
    return () => {
      sub.remove();
      offline();
      es?.close();
      if (timer) clearTimeout(timer);
      if (retry) clearTimeout(retry);
    };
  }, [pairing]);
}

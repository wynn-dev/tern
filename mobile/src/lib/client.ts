import { hashKey, QueryClient, useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { AppState, Dimensions } from "react-native";
import EventSource from "react-native-sse";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { applyToThread, DONE, UNDO } from "./actions";
import { ApiError, briefly, createApi, pair, type Connection } from "./api";
import { resetCalendarFormatters, useCal } from "./calendar";
import { quietWatch, retryDelay, STREAM_QUIET_MS, useConnection, whenAnswering } from "./connection";
import { resetFormatters } from "./format";
import { haptic } from "./haptics";
import { sizeClass } from "./layout";
import { nextAfter, patchList, rowIn, type Page } from "./lists";
import { bumpCalendarGeneration, classifyEventBatch, createSelfEchoTracker, RESUME_INVALIDATE_KEYS } from "./liveSync";
import { readLocal, writeLocal } from "./local";
import { searchScope } from "./mailboxes";
import type { PairingOffer } from "./pairing";
import { doneMany, inBatches } from "./select";
import { useSession } from "./session";
import { endMoneyAccess } from "../money/session";
import { threadKey, type Action, type SendEvent, type Thread, type TernEvent } from "./types";
import { useMinimised } from "./minimised";
import { useUi } from "./ui";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      gcTime: 30 * 60_000,
      // no answer at all isn't asked again here: the connection's own probe does, and refreshes everything once Tern
      // answers, so a list or its next page offline says so after one wait, not three
      retry: (n, e) => !(e instanceof ApiError && (e.status === 0 || e.status === 401 || e.status === 404)) && n < 2,
    },
  },
});

/**
 * What has to be kept before the pairing ends: an open composer keeps its draft on the phone (lib/kept.ts), and a send
 * held for Undo is followed up with the Tern it was sent on (lib/outbox.ts).
 */
export const beforeSignOut = new Set<() => void>();

/** Tracks actions this phone just sent so Tern's own SSE echo ~250ms later doesn't trigger redundant refetches. */
const selfEcho = createSelfEchoTracker();

/** Debounced accounts refresh so rapid read/archive/triage actions settle with one counts fetch instead of several. */
let accountsTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleAccountsRefresh() {
  if (accountsTimer) clearTimeout(accountsTimer);
  accountsTimer = setTimeout(() => {
    accountsTimer = null;
    void queryClient.invalidateQueries({ queryKey: ["accounts"] });
  }, 350);
}

/** Actions that can add a thread to an inactive mailbox (Trash, Spam, Starred, Unread, Inbox) mark inactive lists stale with 0 immediate requests. */
const ADDS_TO_OTHER_LIST = new Set<Action>(["trash", "spam", "star", "unread", "inbox", "untrash", "notspam"]);

/** Forgets where you were with the paired computer: the open thread and the list's place, the calendar's place. */
function forgetPlace() {
  selfEcho.clear();
  if (accountsTimer) {
    clearTimeout(accountsTimer);
    accountsTimer = null;
  }
  useUi.getState().reset();
  useCal.getState().reset();
  useToast.getState().hide();
  // a draft swiped down is in that Tern's Drafts: it isn't this one's to open
  useMinimised.getState().clear();
  // actions still waiting for the last Tern are that Tern's: they aren't asked of this one
  keepActions([]);
  useConnection.setState({ online: true, offlineShown: false, lastSeen: null });
  useConnection.getState().resumed();
}

/** What's open and written (a composer's draft) is kept on the phone, for the Tern paired now, before the pairing ends. */
async function keepOpen() {
  for (const keep of beforeSignOut) keep();
  endMoneyAccess(useSession.getState().pairing);
  // a composer that kept its draft lets its sheet go (it no longer asks to save) before the screens are taken down
  if (beforeSignOut.size) await new Promise((r) => setTimeout(r, 0));
}

/** Ends this phone's pairing: forgets the token and everything shown with it, back to the pairing screen. */
export async function signOut(why?: string) {
  await keepOpen();
  queryClient.clear();
  forgetPlace();
  await useSession.getState().forget(why);
}

/**
 * Pairs with another computer in place of this one. The new pairing is made first, so a code that fails (expired,
 * computer asleep) leaves the phone as it was. Then the old computer's mail goes, and what's on screen asks the new
 * one: clearing alone would leave the list showing the old mail, as a list on screen doesn't ask again by itself.
 */
export async function switchPairing(offer: PairingOffer, name: string) {
  const r = await pair(offer, name);
  // this pairing ends as surely as signing out: an open draft is kept for this Tern, and opens again as a new message
  // on the new one, rather than asking Delete / Save / Cancel against a Tern it wasn't written on
  await keepOpen();
  await useSession.getState().save({ server: r.server, token: r.token, deviceId: r.deviceId }, offer.urls);
  forgetPlace();
  void queryClient.resetQueries();
  return r.server;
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
  {
    onUnauthorized: refused,
    // an answer (or none) for a pairing that's gone says nothing about this one: a check still under way when the
    // phone unpaired would otherwise mark the next pairing offline before it asked anything
    onReachable: (ok, token) => {
      if (useSession.getState().pairing?.token === token) useConnection.getState().report(ok);
    },
    offline: () => !useConnection.getState().online,
  },
);

/**
 * Tern's API with a pairing that has ended (switched away from, or signed out of during a send's hold), to ask that Tern
 * how the send went. Its answers say nothing about the pairing now, so they don't mark it offline or unpaired.
 */
export const apiAt = (conn: Connection) => createApi(() => conn);

/** Tern didn't answer at all (out of reach, or its answer lost as the connection dropped), as against answering no. */
export const noAnswer = (e: unknown) => e instanceof ApiError && e.status === 0;

/** The pairing a change was waiting to reach Tern with has ended: the change was that Tern's, and is let go quietly. */
export class PairingEnded extends Error {}

/**
 * Asks Tern until it answers. A request with no answer is asked again once Tern is back (lib/connection's probe, any
 * other request, the stream reopening), so what was done offline, or as the Wi-Fi dropped, reaches Tern rather than
 * coming undone. Only for requests that are the same done twice: an action sets a flag, a send or a save is known by
 * its draft's id, so a first try that did reach Tern (its answer lost) does no harm. Any answer ends it, a refusal
 * included (thrown as it is).
 */
export async function untilAnswered<T>(ask: () => Promise<T>): Promise<T> {
  const token = useSession.getState().pairing?.token;
  for (;;) {
    try {
      return await ask();
    } catch (e) {
      if (!noAnswer(e)) throw e;
      // a moment at least between tries, so a link that answers some requests and drops others isn't hammered
      await Promise.all([whenAnswering(), new Promise((r) => setTimeout(r, 1_000))]);
      if (useSession.getState().pairing?.token !== token) throw new PairingEnded();
    }
  }
}

export const threadsKey = (p: { view: string; account: string | null; unreadOnly: boolean; query: string }) =>
  ["threads", p.query ? searchScope(p.view) : p.view, p.account ?? "", p.query ? "search" : p.unreadOnly && p.view === "inbox" ? "unread" : "all", p.query] as const;

export function useAccounts() {
  return useQuery({ queryKey: ["accounts"], queryFn: () => api.accounts() });
}

const threadsQuery = (p: { view: string; account: string | null; unreadOnly: boolean; query: string }) => ({
  queryKey: threadsKey(p),
  queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
    api.threads({ view: p.query ? searchScope(p.view) : p.view, account: p.account ?? undefined, q: p.query || undefined, unread: p.unreadOnly && p.view === "inbox" && !p.query, cursor: pageParam, limit: 60 }),
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (last: Page) => last.next ?? undefined,
});

/** The mail list the store's mailbox, account, filter and search name; `subscribed: false` reads it without drawing again as it changes. */
export function useThreads({ subscribed = true }: { subscribed?: boolean } = {}) {
  // only what names the list: the open thread or a pick changing doesn't draw its users again
  const { view, account, unreadOnly, query } = useUi(useShallow((s) => ({ view: s.view, account: s.account, unreadOnly: s.unreadOnly, query: s.query })));
  // the Inbox's Unread and All are a tap apart (the filter button): load the other one too, so the tap swaps the
  // rows at once rather than showing a spinner first
  const twin = view === "inbox" && !query;
  useEffect(() => {
    if (twin) void queryClient.prefetchInfiniteQuery(threadsQuery({ view, account, unreadOnly: !unreadOnly, query }));
  }, [twin, view, account, unreadOnly, query]);
  return useInfiniteQuery({
    ...threadsQuery({ view, account, unreadOnly, query }),
    subscribed,
    // typing a search keeps the last results up until the next ones come, rather than a spinner per pause
    placeholderData: (prev, prevQuery) => (query && prevQuery?.queryKey[3] === "search" ? prev : undefined),
  });
}

export function useThread(account: string | undefined, thread: string | undefined) {
  return useQuery({
    queryKey: ["thread", account, thread],
    queryFn: () => api.thread(account!, thread!),
    enabled: !!account && !!thread,
    // Live SSE invalidates any external update to ["thread", account, thread] immediately; avoid redundant re-fetches of
    // recently prefetched or opened threads during brief tab switches.
    staleTime: 60_000,
  });
}

/** The thread's row in a list already loaded: what's known of it while its messages come, or can't come offline. */
export function listedRow(account: string, thread: string): Thread | undefined {
  for (const [, data] of queryClient.getQueriesData<InfiniteData<Page>>({ queryKey: ["threads"] })) {
    const row = data && rowIn(data, account, thread);
    if (row) return row;
  }
  return undefined;
}

/** A list changing: told after the render that changed it (a reader's query is made while it draws), never during it. */
const watchLists = (changed: () => void) =>
  queryClient.getQueryCache().subscribe((e) => {
    if (e.type === "updated" && e.query.queryKey[0] === "threads") queueMicrotask(changed);
  });

/**
 * The thread as its actions see it: Tern's copy once it has loaded, else its row in a list, kept up as the lists change
 * (an action done offline patches them). Without it, a thread still loading, or opened offline, offered Move to Inbox
 * in Archive's place and an empty star on a starred one.
 */
export function useKnownThread(account: string | undefined, thread: string | undefined, loaded: Thread | undefined): Thread | undefined {
  const listed = useSyncExternalStore(watchLists, () => (loaded || !account || !thread ? undefined : listedRow(account, thread)));
  return loaded ?? listed;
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
    const next = relist(key, data, { account, thread, action, was });
    const row = rowIn(data, account, thread);
    if (row && !rowIn(next, account, thread)) removed.set(hashKey(key), row);
    queryClient.setQueryData<InfiniteData<Page>>(key, next);
  }
  const one = queryClient.getQueryData<{ thread: Thread }>(["thread", account, thread]);
  if (one) queryClient.setQueryData(["thread", account, thread], { ...one, thread: applyToThread(one.thread, action) });
  const restore = () => {
    for (const [key, data] of lists) queryClient.setQueryData(key, data);
    if (one) queryClient.setQueryData(["thread", account, thread], one);
    else void queryClient.invalidateQueries({ queryKey: ["thread", account, thread], exact: true });
  };
  return { restore, removed };
}

type Pending = { account: string; thread: string; action: Action; was?: Map<string, Thread> };
/** One cached list (by its key) with an action done to it; an undo's `was` holds, by list, the row to put back. */
function relist(key: readonly unknown[], data: InfiniteData<Page>, { account, thread, action, was }: Pending) {
  const [, view, , mode] = key as unknown as [string, string, string, string];
  return patchList(data, view, mode === "unread", account, thread, action, was?.get(hashKey(key)));
}

/**
 * The actions Tern hasn't answered yet, oldest first. A list refreshed meanwhile has Tern's state from before them
 * (an Undo waiting behind its archive hasn't even been sent), so each list that lands gets them done to it again:
 * the row an Undo put back stays listed, rather than going and coming back once Tern hears the Undo.
 */
const unanswered = new Set<Pending>();
queryClient.getQueryCache().subscribe((e) => {
  if (!unanswered.size || e.type !== "updated" || e.action.type !== "success" || e.action.manual) return;
  const [kind, account, thread] = e.query.queryKey;
  if (kind === "thread") {
    const result = e.query.state.data as { thread: Thread };
    let updated = result.thread;
    for (const op of unanswered) {
      if (op.account === account && op.thread === thread) updated = applyToThread(updated, op.action);
    }
    if (updated !== result.thread) queryClient.setQueryData(e.query.queryKey, { ...result, thread: updated });
    return;
  }
  if (kind !== "threads") return;
  let data = e.query.state.data as InfiniteData<Page> | undefined;
  if (!data) return;
  for (const op of unanswered) data = relist(e.query.queryKey, data, op);
  queryClient.setQueryData(e.query.queryKey, data);
});

/**
 * The actions Tern hasn't answered yet, kept on the phone too: one made offline, then the app closed (or ended by
 * iOS) before Tern was back, is asked of Tern the next time the app opens, rather than lost.
 */
type KeptAction = { server: string; account: string; thread: string; action: Action; undo: boolean };
const ACTIONS = "waiting-actions.json";
let keptActions: KeptAction[] = [];
function keepActions(list: KeptAction[]) {
  keptActions = list;
  writeLocal(ACTIONS, list.length ? list : null);
}
/** Kept on the phone from the moment it's made, till Tern answers it (`ask`). */
function keep(account: string, thread: string, action: Action, undo: boolean): KeptAction {
  const k: KeptAction = { server: useSession.getState().pairing?.server ?? "", account, thread, action, undo };
  keepActions([...keptActions, k]);
  return k;
}
/** Asks Tern to do it, in its thread's turn, until it answers; then the phone stops keeping it. */
async function ask(k: KeptAction): Promise<void> {
  try {
    await inTurn(k.account, k.thread, () => untilAnswered(() => api.act(k.account, k.thread, k.action, k.undo)));
    const queryKey = ["thread", k.account, k.thread];
    if (queryClient.getQueryState(queryKey)?.fetchStatus === "fetching") {
      void queryClient.cancelQueries({ queryKey, exact: true });
      void queryClient.invalidateQueries({ queryKey, exact: true });
    }
  } finally {
    if (keptActions.includes(k)) keepActions(keptActions.filter((x) => x !== k));
  }
}
/** As the app opens: what was left waiting for this Tern last time is done on screen again, and asked of Tern. */
function resumeActions() {
  // the file's already this session's (an action made before the pairing was read can't be, but kept safe)
  if (keptActions.length) return;
  const server = useSession.getState().pairing?.server;
  const left = (readLocal<KeptAction[]>(ACTIONS) ?? []).filter((k) => k.server === server);
  keptActions = [];
  keepActions(left);
  for (const k of left) {
    patchCaches(k.account, k.thread, k.action);
    const op: Pending = { account: k.account, thread: k.thread, action: k.action };
    unanswered.add(op);
    selfEcho.record(k.account, k.thread);
    void ask(k)
      .finally(() => {
        unanswered.delete(op);
        scheduleAccountsRefresh();
      })
      .catch(() => {
        selfEcho.release(k.account, k.thread);
        void queryClient.invalidateQueries({ queryKey: ["threads"] });
        void queryClient.invalidateQueries({ queryKey: ["thread", k.account, k.thread], exact: true });
      });
  }
}
useSession.subscribe((s, prev) => {
  // after the cached lists are back on screen (lib/launch.ts, which hears this too), so they show it done
  if (s.loaded && !prev.loaded) setTimeout(resumeActions, 0);
});

/**
 * Each thread's actions reach Tern one after another, in the order they were made: an Undo tapped while the archive
 * is still on its way goes once the archive has answered. Sent together, the two could arrive the other way round,
 * and the thread would stay archived on Tern while the list shows it back.
 */
const inFlight = new Map<string, Promise<unknown>>();
function inTurn<T>(account: string, thread: string, send: () => Promise<T>): Promise<T> {
  const key = threadKey({ account_id: account, thread_id: thread });
  const mine = (inFlight.get(key) ?? Promise.resolve()).catch(() => {}).then(send);
  inFlight.set(key, mine);
  void mine.catch(() => {}).finally(() => inFlight.get(key) === mine && inFlight.delete(key));
  return mine;
}

const counted: Partial<Record<Action, number>> = { archive: -1, trash: -1, spam: -1 };
/** Is the Duo folded (the list on its own, a thread pushed over it)? */
const folded = () => sizeClass(Dimensions.get("window").width) === "compact";

/** Does an action on a thread: optimistic everywhere at once, with a haptic, and an Undo for the ones that remove it. */
export async function act(account: string, thread: string, action: Action, opts: { undo?: Map<string, Thread>; quiet?: boolean; reopen?: boolean; preview?: boolean } = {}) {
  // a refetch still on its way (from the action being undone) would land the list without the thread again
  if (opts.undo) await queryClient.cancelQueries({ queryKey: ["threads"] });
  const ui = useUi.getState();
  const open = ui.selected?.account === account && ui.selected.thread === thread;
  // the next thread opens in its place, as in Mail, so triage goes on without a tap per thread: in the reader beside
  // the list, or on the thread screen when folded (which goes back to the list after the last one). Found before the
  // action takes the row out.
  const next =
    counted[action] && open
      ? nextAfter(queryClient.getQueryData<InfiniteData<Page>>(threadsKey(ui)), account, thread, queryClient.getQueryData<{ thread: Thread }>(["thread", account, thread])?.thread.last_date)
      : null;
  const subject = counted[action] && !opts.undo
    ? (queryClient.getQueryData<{ thread: Thread }>(["thread", account, thread])?.thread ?? listedRow(account, thread))?.subject?.trim() : null;
  const preview = open && ui.selected?.preview;
  const { restore, removed } = patchCaches(account, thread, action, opts.undo);
  if (!opts.quiet) {
    if (counted[action]) haptic.removed();
    else haptic.select();
  }
  if (counted[action] && open) ui.select(next && { account: next.account_id, thread: next.thread_id, ...(preview && { preview: true }) });
  // undoing what you did to the open thread opens it again where it was: beside the list, or on the thread screen if
  // that's still showing (the one after it, now); back on the folded list, it stays there
  if (opts.reopen && (ui.threadPushed || !folded())) ui.select({ account, thread, ...(opts.preview && { preview: true }) });
  const back = UNDO[action];
  if (back && DONE[action] && !opts.undo) {
    useToast.getState().show(subject ? `${DONE[action]}: ${subject}` : DONE[action]!, () => {
      useToast.getState().hide();
      void act(account, thread, back, { undo: removed, reopen: open, preview });
    });
  }
  const op = { account, thread, action, was: opts.undo };
  unanswered.add(op);
  selfEcho.record(account, thread);
  if (ADDS_TO_OTHER_LIST.has(action)) {
    void queryClient.invalidateQueries({ queryKey: ["threads"], refetchType: "none" });
  }
  try {
    await ask(keep(account, thread, action, !!opts.undo));
  } catch (e) {
    selfEcho.release(account, thread);
    // paired with another Tern meanwhile: these lists aren't that Tern's any more
    if (e instanceof PairingEnded) return;
    // an Undo's lists were taken with the thread already gone, and whether the action it takes back reached Tern
    // isn't known here (it goes first, and may have failed too): the lists come back as Tern has them instead
    if (opts.undo) {
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
      void queryClient.invalidateQueries({ queryKey: ["thread", account, thread] });
    } else restore();
    useToast.getState().show(briefly(e, "That didn't work"));
    haptic.error();
  } finally {
    unanswered.delete(op);
    scheduleAccountsRefresh();
  }
}

/**
 * One action on several threads at once (what you picked with Select): optimistic everywhere at once like act, with
 * one haptic and one pill to undo them all. The open thread, if it was among them and leaves the list, closes.
 */
export async function actMany(rows: Pick<Thread, "account_id" | "thread_id">[], action: Action, opts: { undo?: Map<string, Map<string, Thread>> } = {}) {
  if (!rows.length) return;
  if (opts.undo) await queryClient.cancelQueries({ queryKey: ["threads"] });
  const removed = new Map<string, Map<string, Thread>>();
  for (const r of rows) removed.set(threadKey(r), patchCaches(r.account_id, r.thread_id, action, opts.undo?.get(threadKey(r))).removed);
  if (counted[action]) haptic.removed();
  else haptic.select();
  const ui = useUi.getState();
  if (counted[action] && ui.selected && rows.some((r) => r.account_id === ui.selected!.account && r.thread_id === ui.selected!.thread)) ui.select(null);
  const back = UNDO[action];
  const done = doneMany(action, rows.length);
  if (back && done && !opts.undo) {
    useToast.getState().show(done, () => {
      useToast.getState().hide();
      void actMany(rows, back, { undo: removed });
    });
  }
  // every row is laid over refreshed lists from now, not only once its batch is sent
  const ops = rows.map((r): Pending => ({ account: r.account_id, thread: r.thread_id, action, was: opts.undo?.get(threadKey(r)) }));
  for (const op of ops) {
    unanswered.add(op);
    selfEcho.record(op.account, op.thread);
  }
  if (ADDS_TO_OTHER_LIST.has(action)) {
    void queryClient.invalidateQueries({ queryKey: ["threads"], refetchType: "none" });
  }
  // and kept on the phone, every one, before the first is sent: a few go at a time
  const kept = ops.map((op) => keep(op.account, op.thread, action, !!opts.undo));
  const failed = await inBatches(
    ops.map((op, i) => () =>
      ask(kept[i])
        .catch((e) => {
          selfEcho.release(op.account, op.thread);
          if (!(e instanceof PairingEnded)) throw e;
        })
        .finally(() => unanswered.delete(op)),
    ),
  );
  if (failed) {
    // some went through and some didn't: the lists come back as Tern has them, rather than guessing which
    void queryClient.invalidateQueries({ queryKey: ["threads"] });
    void queryClient.invalidateQueries({ queryKey: ["thread"] });
    useToast.getState().show(failed === rows.length ? "That didn't work" : `${failed} of ${rows.length} didn't go through`);
    haptic.error();
  }
  scheduleAccountsRefresh();
}

/** Who hears how a send held for Undo went (lib/outbox.ts), kept here so the two modules don't import each other. */
export const sendListeners = new Set<(e: SendEvent) => void>();
/** Who hears that the stream came back after a gap, when its events (a send settling) may have been missed. */
export const reopenListeners = new Set<() => void>();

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
    let es: EventSource<"ping"> | null = null;
    let pending: TernEvent[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let misses = 0;
    let opened = false;
    // Tern went unanswered since the stream last opened (or before it ever did): what's on screen is stale or a failure
    let missed = !useConnection.getState().online;
    let live = false;
    let ended = false;
    // a stream that goes quiet without an error is asked about: Tern answering gets a fresh stream (and a refresh,
    // as it reopens), no answer turns the phone offline and the probe takes over
    const quiet = quietWatch(STREAM_QUIET_MS, () => {
      es?.close();
      live = false;
      void api.reconnect().catch(() => {}).then(() => {
        if (!ended && !live && useConnection.getState().online && AppState.currentState === "active") open();
      });
    });
    const flush = () => {
      timer = null;
      const batch = pending;
      pending = [];
      for (const e of batch) {
        if (e.type === "send") for (const l of sendListeners) l(e);
      }
      const decision = classifyEventBatch(batch, selfEcho);
      for (const [a, t] of decision.threadKeys) void queryClient.invalidateQueries({ queryKey: ["thread", a, t] });
      if (decision.invalidateLists) void queryClient.invalidateQueries({ queryKey: ["threads"] });
      if (decision.invalidateAccounts) void queryClient.invalidateQueries({ queryKey: ["accounts"] });
      // a calendar sync changes no mail; new mail can be an invite, or an update to one
      if (decision.invalidateCalendar) {
        bumpCalendarGeneration();
        void queryClient.invalidateQueries({ queryKey: ["calendar"] });
      } else if (decision.invalidateInvites) void queryClient.invalidateQueries({ queryKey: ["calendar", "invites"] });
    };
    // while Tern doesn't answer, ask it again, less often each time; an answer flips `online` and reopens below
    const probe = () => {
      if (ended || retry || AppState.currentState !== "active") return;
      retry = setTimeout(async () => {
        await api.reconnect().catch(() => {});
        retry = null;
        if (ended || useConnection.getState().online) return;
        misses++;
        probe();
      }, retryDelay(misses));
    };
    const open = () => {
      es?.close();
      live = false;
      es = new EventSource<"ping">(`${pairing.server}/api/events`, {
        headers: pairing.token ? { Authorization: `Bearer ${pairing.token}` } : {},
        pollingInterval: 3000,
        timeoutBeforeConnection: 0,
        // Tern writes "\n": said up front, as the stream otherwise guesses from the first answer and, when that's
        // empty (a stream that ends before its first ping), warns about it in development
        lineEndingCharacter: "\n",
      });
      quiet.heard();
      es.addEventListener("ping", quiet.heard);
      es.addEventListener("message", (m) => {
        quiet.heard();
        if (!m.data) return;
        try {
          pending.push(JSON.parse(m.data) as TernEvent);
        } catch {
          return;
        }
        timer ??= setTimeout(flush, 250);
      });
      es.addEventListener("open", () => {
        quiet.heard();
        live = true;
        useConnection.getState().report(true);
        // After an offline gap, refresh everything. On a quick app-switch resume while online, the SSE stream
        // was closed while backgrounded, so invalidate lists, accounts, open threads, and calendar queries
        // (active observers refetch immediately; inactive caches mark stale without eager refetches).
        if (missed) {
          bumpCalendarGeneration();
          void queryClient.invalidateQueries();
          for (const l of reopenListeners) l();
        } else if (opened) {
          bumpCalendarGeneration();
          for (const queryKey of RESUME_INVALIDATE_KEYS) void queryClient.invalidateQueries({ queryKey });
          for (const l of reopenListeners) l();
        } else void queryClient.invalidateQueries({ predicate: (q) => q.state.status === "error" });
        opened = true;
        missed = false;
      });
      es.addEventListener("error", (e) => {
        if (e.type !== "error") return;
        if (e.xhrStatus === 401) return refused(pairing.token);
        // no answer at all: the stream doesn't try again by itself after that, so the probe takes over
        if (!e.xhrStatus) {
          es?.close();
          quiet.stop();
          live = false;
          useConnection.getState().report(false);
        }
      });
    };
    open();
    const offline = useConnection.subscribe((s, prev) => {
      if (!s.online) {
        missed = true;
        return probe();
      }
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
        resetFormatters();
        resetCalendarFormatters();
        // the network may still be waking: a miss now is said only if it lasts
        useConnection.getState().resumed();
        open();
        void api.syncAll().catch(() => {});
        if (!useConnection.getState().online) probe();
      } else if (s === "background") {
        es?.close();
        quiet.stop();
        live = false;
        if (retry) clearTimeout(retry);
        retry = null;
      }
    });
    return () => {
      ended = true;
      sub.remove();
      offline();
      es?.close();
      quiet.stop();
      if (timer) clearTimeout(timer);
      if (retry) clearTimeout(retry);
    };
  }, [pairing]);
}

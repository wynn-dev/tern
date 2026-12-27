import { moneyNavigation, onMoneyRoute } from "@/money/navigation";
import { create } from "zustand";
import { formatRoute, historyMode, parseRoute, type Route } from "./route";

/** A file on a draft: one you attached (`upload` once it's uploaded), or one a forward carries from the original. */
export type DraftFile = { key: string; filename: string; size: number; mimeType: string } & (
  | { kind: "upload"; upload?: string; progress?: number; error?: string }
  | { kind: "original"; message: string; id: string }
);

export type ComposeDraft = {
  id: string;
  accountId?: string;
  to: string;
  cc: string;
  bcc?: string;
  subject: string;
  /** The body as plain text: what an AI draft opens with, and what the composer has written since. */
  text: string;
  /** The body as the editor holds it; it's what goes out, with `text` as its plain-text part. */
  html?: string;
  threadId?: string;
  mode: "new" | "reply" | "forward";
  /** A reply: the message quoted under it when sent, and what it says, shown folded under the body. */
  quote?: string;
  quoted?: string;
  /** A forward: the message that goes under the body, and who sent it when, shown there. */
  forward?: string;
  forwarded?: { from: string; date: string; subject: string; text: string };
  files?: DraftFile[];
  /** Shown above the body and never sent. */
  note?: string;
  /** Why it came back unsent, shown as the composer opens. */
  problem?: string;
  /** Written for you (an AI draft): work you'd lose from the start, so it's kept in Drafts like an edited one. */
  generated?: boolean;
  /** What it held once the composer set it up (the signature in, say): edits are measured from here. */
  base?: string;
  /** A draft written in Gmail: its body as Gmail has it, which is what's saved and sent until the body is edited. */
  original?: { html?: string; text: string };
};

/** What the Inbox lists: only unread threads, or all of them. */
export type InboxShows = "unread" | "all";

type State = {
  view: string;
  account: string | null;
  query: string;
  selected: string | null; // thread key
  cursor: number;
  /** The open draft as it was opened; what it holds now is `liveDraft()`. */
  compose: ComposeDraft | null;
  composeMinimized: boolean;
  paletteOpen: boolean;
  settingsOpen: boolean;
  helpOpen: boolean;
  /** The Inbox's Unread / All choice, by account id, and "" for All accounts. Unset is Unread. */
  inboxShows: Record<string, InboxShows>;
  setView: (view: string, account?: string | null) => void;
  setQuery: (q: string) => void;
  select: (key: string | null) => void;
  setCursor: (i: number) => void;
  /** Open a draft. The one open is put away in Drafts, unless it's the same draft, or a reply to the same thread. */
  openCompose: (d?: Partial<ComposeDraft>) => void;
  /** Close it, nothing more: it's been sent, or handed on. */
  closeCompose: () => void;
  /** Close it, keeping what's written in Drafts (Esc, X). */
  putAwayCompose: () => void;
  /** Close it and throw it away, with an Undo (the bin). */
  discardCompose: () => void;
  minimizeCompose: (min: boolean) => void;
  /** Switch the Inbox you're looking at between Unread and All, and remember it for that account. */
  toggleInboxShows: () => void;
  set: (p: Partial<Pick<State, "paletteOpen" | "settingsOpen" | "helpOpen">>) => void;
};

/**
 * What the open draft holds now. The composer writes it as you type, outside the store's state,
 * so typing re-renders nothing but the composer.
 */
let live: ComposeDraft | null = null;
export const liveDraft = () => live;
export const editCompose = (d: ComposeDraft) => {
  if (live?.id === d.id) live = d;
};

const opens = new WeakMap<ComposeDraft, number>();
let openedCount = 0;
export const openKey = (draft: ComposeDraft) => {
  if (!opens.has(draft)) opens.set(draft, ++openedCount);
  return opens.get(draft)!;
};

export const draftFields = (d: ComposeDraft) =>
  [d.to, d.cc, d.bcc ?? "", d.subject, d.text, (d.files ?? []).map((f) => f.key).join(" ")].map((v) => v.trim()).join("\u0000");
/** Edited since it was opened, or written by the AI: a Forward's copied message or a reply's prefilled To don't count. */
export const isDirty = (opened: ComposeDraft | null) =>
  !!opened && !!live && live.id === opened.id && (!!opened.generated || draftFields(live) !== (live.base ?? draftFields(opened)));

/**
 * What happens to a draft as it leaves the composer: lib/drafts saves it to Drafts or deletes it, each with its toast.
 * `edited` says whether it has edits of its own; one already in Drafts is kept (or deleted) either way.
 */
export type Leaving = {
  putAway: (d: ComposeDraft, edited: boolean) => void;
  discard: (d: ComposeDraft, edited: boolean) => void;
  /** The reply carries on as a new draft (reply all over reply): it takes the old one's place in Drafts. */
  moved: (from: ComposeDraft, to: ComposeDraft) => void;
};
let leaving: Leaving = { putAway: () => {}, discard: () => {}, moved: () => {} };
/** Set what happens to drafts leaving the composer; returns what was set before. */
export const onLeaving = (l: Leaving) => {
  const was = leaving;
  leaving = l;
  return was;
};

const SHOWS_KEY = "tern-inbox-shows";
/** The Unread / All choices as saved, which a reload starts from. */
export function storedShows(): Record<string, InboxShows> {
  try {
    const v = JSON.parse(localStorage.getItem(SHOWS_KEY) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export const inboxShows = (s: Pick<State, "account" | "inboxShows">): InboxShows => s.inboxShows[s.account ?? ""] ?? "unread";
/** The Inbox's Unread view is what's listed: the Inbox, not a search, set to Unread. */
export const unreadView = (s: Pick<State, "view" | "query" | "account" | "inboxShows">) => s.view === "inbox" && !s.query && inboxShows(s) === "unread";

const initial: Route = typeof location === "undefined" || onMoneyRoute() ? { view: "inbox", account: null, query: "", selected: null } : parseRoute(location);

export const useStore = create<State>((set, get) => ({
  ...initial,
  cursor: 0,
  compose: null,
  composeMinimized: false,
  paletteOpen: false,
  settingsOpen: false,
  helpOpen: false,
  inboxShows: storedShows(),
  setView: (view, account) => set((s) => ({ view, account: account === undefined ? s.account : account, selected: null, cursor: 0, query: "" })),
  setQuery: (query) => set({ query, cursor: 0 }),
  select: (selected) => set({ selected }),
  setCursor: (cursor) => set({ cursor }),
  openCompose: (d) =>
    set((s) => {
      const opened = { id: crypto.randomUUID(), to: "", cc: "", subject: "", text: "", mode: "new" as const, ...d };
      // From is pinned as it opens: the account you're looking at (the composer falls back to the first), so moving
      // around the sidebar while you write never changes who it's from
      if (!opened.accountId && s.account) opened.accountId = s.account;
      // the draft that's open already (opened again from Drafts, say): show it
      if (s.compose && s.compose.id === opened.id) return { composeMinimized: false };
      if (isDirty(s.compose)) {
        const cur = s.compose!;
        // Change Reply ↔ Reply all only for this exact source message. Another
        // message, even in the same conversation, gets a separate draft.
        if (!d?.id && !d?.text && d?.mode === cur.mode && !!d.threadId && d.threadId === cur.threadId &&
          opened.accountId === cur.accountId && d.quote === cur.quote) {
          if (d.to === cur.to && (d.cc ?? "") === cur.cc) return { composeMinimized: false };
          const was = live!;
          if (was.files?.some((file) => file.kind === "upload" && !file.upload && !file.error)) opens.set(opened, openKey(cur));
          live = { ...was, id: opened.id, to: opened.to, cc: opened.cc };
          leaving.moved(was, live);
          return { compose: opened, composeMinimized: false };
        }
      }
      if (s.compose && live) leaving.putAway(live, isDirty(s.compose));
      live = opened;
      return { compose: opened, composeMinimized: false };
    }),
  closeCompose: () => {
    live = null;
    set({ compose: null, composeMinimized: false });
  },
  putAwayCompose: () => {
    const { compose, closeCompose } = get();
    if (compose && live) leaving.putAway(live, isDirty(compose));
    closeCompose();
  },
  discardCompose: () => {
    const { compose, closeCompose } = get();
    if (compose && live) leaving.discard(live, isDirty(compose));
    closeCompose();
  },
  minimizeCompose: (composeMinimized) => set({ composeMinimized }),
  toggleInboxShows: () => {
    const s = get();
    const next = { ...s.inboxShows, [s.account ?? ""]: inboxShows(s) === "unread" ? ("all" as const) : ("unread" as const) };
    try {
      localStorage.setItem(SHOWS_KEY, JSON.stringify(next));
    } catch {}
    set({ inboxShows: next });
  },
  set: (p) => set(p),
}));

const routeOf = (s: Route): Route => ({ view: s.view, account: s.account, query: s.query, selected: s.selected });

/**
 * Keep the URL and the store in step; call once at startup. The store stays the source of truth,
 * so j/k never wait on the router: their URL updates are coalesced into one replaceState.
 */
export function syncStoreWithUrl() {
  let current = routeOf(useStore.getState());
  let applying = false;
  let pending: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // each pushed entry remembers the URL it was pushed from, so closing a thread
  // or clearing a search goes back to that entry rather than piling up copies of it
  const from = () => (history.state as { from?: string } | null)?.from;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (pending !== undefined) history.replaceState({ from: from() }, "", pending);
    pending = undefined;
  };
  // the Google sign-in redirect's ?connected / ?error are Mail's to read and clear
  moneyNavigation.flush = flush;
  if (!onMoneyRoute() && !/[?&](connected|error)=/.test(location.search)) history.replaceState({ from: from() }, "", formatRoute(current));

  useStore.subscribe((s) => {
    if (applying) return;
    const next = routeOf(s);
    const mode = historyMode(current, next);
    if (mode === "none") return;
    const url = formatRoute(next);
    current = next;
    // under Money, Mail's place gets its address when Money leaves the way (money/workspace.tsx)
    if (onMoneyRoute()) return;
    if (mode === "push") {
      flush();
      history.pushState({ from: location.pathname + location.search }, "", url);
    } else if (url === from()) {
      pending = undefined;
      clearTimeout(timer);
      history.back();
    } else {
      pending = url;
      timer ??= setTimeout(flush, 150);
    }
  });

  addEventListener("popstate", () => {
    pending = undefined;
    clearTimeout(timer);
    timer = undefined;
    if (onMoneyRoute()) return;
    const r = parseRoute(location);
    if (formatRoute(r) === formatRoute(current)) return;
    current = r;
    applying = true;
    useStore.setState({ ...r, cursor: 0 });
    applying = false;
  });
  addEventListener("pagehide", flush);
}

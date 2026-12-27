import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { forwardDraft, replyDraft, replyTarget, sentMessages } from "@/components/reader";
import { useVisibleThreads } from "@/components/thread-list";
import { type Account, type Action, api, threadKey, type Message, type Thread } from "@/lib/api";
import { unreadView, useStore } from "@/lib/store";
import { prefetchThread, staysInView, undoLast, useAccounts, useActions } from "./data";
import { openFromDrafts } from "@/lib/drafts";
import { undoLastSend } from "@/lib/outbox";

export const GOTO: Record<string, string> = { i: "inbox", r: "needs-reply", s: "starred", t: "sent", d: "drafts", a: "all", "!": "spam", "#": "trash", c: "calendar" };

type Shortcuts = [string, string][];
const GOING: Shortcuts = [
  ["G then I · R · S · T · D · A · ! · #", "Go to Inbox, Needs reply, Starred, Sent, Drafts, All, Spam, Trash"],
  ["G then C", "Go to Calendar"],
  ["G then M", "Go to Money, or its Home"],
  ["G then L · B · O · P · U · Y", "Money: Transactions, Budget, Accounts, Reports, Subscriptions, Activity"],
];
const HELP: Shortcuts = [[",", "Settings"], ["?", "This list"]];
const FIND = typeof navigator !== "undefined" && navigator.platform?.includes("Mac") ? "⌘ ⇧ F" : "Ctrl ⇧ F";

export const SHORTCUTS: Shortcuts = [
  ["J / K", "Next / previous conversation"],
  ["Enter / O", "Open"],
  ["Esc", "Close"],
  ["E", "Archive"],
  ["⇧ E", "Move to inbox"],
  ["#", "Trash, or restore from Trash"],
  ["!", "Spam / not spam"],
  ["S", "Star"],
  ["U", "Mark read / unread"],
  ["V", "Inbox: unread only / all"],
  ["Z", "Undo"],
  ["R", "Reply"],
  ["⌘ ; / Ctrl ;", "Draft: find time · arrows, Enter to insert"],
  ["A", "Reply all"],
  ["F", "Forward"],
  ["C", "New message"],
  ["/", "Search mail"],
  [FIND, "Find in Mail, Calendar and Money"],
  ["⌘ K", "Command menu"],
  ...GOING,
  ["← / →", "Calendar: a day back / on (⇧: the days shown; in the agenda, a week)"],
  ["1–5 · 7", "Calendar: days side by side"],
  ["T · W · A", "Calendar: today, days, agenda"],
  ["Y · M · N", "Answer an invite: yes, maybe, no"],
  ...HELP,
];

/** The same list in Money: the keys of its entries, then the ones that work everywhere. */
export const MONEY_SHORTCUTS: Shortcuts = [
  ["J / K", "Next / previous entry"],
  ["Enter", "Open"],
  ["E", "Edit the open entry’s memo"],
  ["L", "Category of the open or selected entries"],
  ["⌘ Enter / Ctrl Enter", "Save"],
  ["Esc", "Close. An unsaved edit is kept"],
  ["N", "New entry"],
  ["X", "Select"],
  ["#", "Delete"],
  ["Z", "Undo"],
  ["/", "Search this page"],
  [`${FIND} / ⌘ K`, "Find in Mail, Calendar and Money"],
  ["C", "New message"],
  ...GOING,
  ...HELP,
];

/** A focused control that Enter (or Space) activates by itself: the browser's click must not be cancelled. */
const ACTIVATES = "button, a[href], summary, [role=button], [role=link], [role=menuitem], [role=option], [role=tab], [role=switch], [role=checkbox]";

/**
 * j/k with a row focused (after a click, or Tab): the focus moves with the selection, so Enter and `o`
 * act on the row moved to, not the one clicked. A row the list hasn't rendered gets no focus instead.
 */
function followFocus(el: HTMLElement, key: string) {
  const row = el.closest<HTMLElement>("[data-thread]");
  if (!row) return;
  const to = el.ownerDocument.querySelector<HTMLElement>(`[data-thread=${JSON.stringify(key)}]`);
  if (to) to.focus({ preventScroll: true });
  else row.blur();
}

type Ctx = { threads: Thread[]; act: ReturnType<typeof useActions>; accounts?: Account[]; qc: QueryClient };

/** When `g` was last pressed, waiting for where to go; the calendar's own keys stand aside for it. */
let goAt = 0;
export const goingTo = () => Date.now() - goAt < 900;
export const goTo = () => { goAt = Date.now(); };

/** The global shortcut handler; `get` reads the latest list and actions at each key press. */
export function keyHandler(get: () => Ctx) {
  let pendingG = 0;
  return (e: KeyboardEvent) => {
    const s = useStore.getState();
    if ((e.target as HTMLElement).closest('[role="menu"]')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      s.set({ paletteOpen: !s.paletteOpen });
      return;
    }
    const el = e.target as HTMLElement;
    if (el.closest("input, textarea, select, [contenteditable=true], [role=dialog]") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (s.compose && el.closest(".fixed")) return;
    // Enter on a focused row or button is that element's own click
    if (e.key === "Enter" && el.closest(ACTIVATES)) return;

    const { threads, act, accounts, qc } = get();
    const i = threads.findIndex((t) => threadKey(t) === s.selected);
    const current: Thread | undefined = threads[i];
    const move = (d: number) => {
      const next = threads[Math.max(0, Math.min(threads.length - 1, (i < 0 ? -1 : i) + d))] ?? threads[0];
      // in the Unread view, j on the last thread, read, closes it, so it leaves and the list can empty; k at the top stays put
      if (d > 0 && next && next === current && !current.unread && unreadView(s)) {
        s.select(null);
        followFocus(el, "");
        return;
      }
      if (next) {
        s.select(threadKey(next));
        followFocus(el, threadKey(next));
        const after = threads[threads.indexOf(next) + d];
        if (after) prefetchThread(qc, after);
      }
    };
    // after archiving, land on the next conversation, as in a queue; unless it stays in this view (archiving in Starred)
    const removeAndAdvance = (action: Action) => {
      if (!current) return;
      if (!staysInView(s.view, action)) {
        const next = threads[i + 1] ?? threads[i - 1];
        s.select(next ? threadKey(next) : null);
        // and the one after it, so the next archive lands on a loaded thread too
        const after = threads[i + 2];
        if (after) prefetchThread(qc, after);
      }
      void act([current], action);
    };
    // `o` on a focused row opens that row, not the first one
    // in Drafts, opening one resumes it in the composer
    const open = () => {
      const key = el.closest<HTMLElement>("[data-thread]")?.dataset.thread;
      const t = key ? threads.find((x) => threadKey(x) === key) : current;
      if (key) s.select(key);
      else if (!current) return move(1);
      if (s.view === "drafts" && t) void openFromDrafts(t.account_id, { threadId: t.thread_id });
    };

    if (Date.now() - pendingG < 900 && GOTO[e.key]) {
      pendingG = goAt = 0;
      s.setView(GOTO[e.key]);
      e.preventDefault();
      return;
    }

    // the calendar has keys of its own (components/calendar.tsx); here only the ones that go anywhere
    if (s.view === "calendar") {
      const h = ({ g: () => (pendingG = goAt = Date.now()), ",": () => s.set({ settingsOpen: true }), "?": () => s.set({ helpOpen: true }) } as Record<string, () => void>)[e.key];
      if (h) {
        e.preventDefault();
        h();
      }
      return;
    }

    const compose = async (draft: (t: { thread: Thread; messages: Message[] }) => Parameters<typeof s.openCompose>[0]) => {
      if (!current) return;
      const t = qc.getQueryData<{ thread: Thread; messages: Message[] }>(["thread", threadKey(current)]) ?? (await api.thread(current.account_id, current.thread_id));
      // nothing to reply to or forward: no messages, or only a draft
      const messages = sentMessages(t.messages);
      // A late fetch must not replace the draft or selection the user moved to.
      if (!messages.length || useStore.getState().selected !== s.selected || useStore.getState().compose !== s.compose) return;
      const next = draft({ thread: t.thread, messages });
      if (next) s.openCompose(next);
    };
    const me = () => accounts?.find((a) => a.id === current?.account_id)?.email;

    const reply = (all: boolean) => compose(({ thread, messages }) => {
      const existing = s.compose?.mode === "reply" && s.compose.threadId === thread.thread_id && s.compose.accountId === thread.account_id
        ? s.compose.quote : undefined;
      // Focus on a folded message is not a request to change recipients. Only
      // More → Reply to a message can override the default for this draft.
      const sender = me();
      if (!sender) return;
      const target = replyTarget(messages, sender, existing);
      if (target) return replyDraft(thread, [target], sender, all);
    });

    const handlers: Record<string, () => void> = {
      j: () => move(1),
      ArrowDown: () => move(1),
      k: () => move(-1),
      ArrowUp: () => move(-1),
      Enter: open,
      o: open,
      Escape: () => s.select(null),
      e: () => removeAndAdvance("archive"),
      // out of Trash or Spam too, or it would stay stuck there
      E: () => removeAndAdvance(current?.in_trash ? "untrash" : current?.in_spam ? "notspam" : "inbox"),
      "#": () => removeAndAdvance(current?.in_trash ? "untrash" : "trash"),
      "!": () => removeAndAdvance(current?.in_spam ? "notspam" : "spam"),
      s: () => current && void act([current], current.starred ? "unstar" : "star"),
      u: () => current && void act([current], current.unread ? "read" : "unread"),
      // a send still waiting comes back first; otherwise the last archive, delete or move
      z: () => void (undoLastSend() || undoLast()),
      v: () => s.view === "inbox" && !s.query && s.toggleInboxShows(),
      r: () => void reply(false),
      a: () => void reply(true),
      f: () => void compose((t) => forwardDraft(t.thread, t.messages.at(-1)!)),
      c: () => s.openCompose(),
      "/": () => {
        const search = el.ownerDocument.getElementById("search");
        if (!search) return;
        if (s.selected && window.getComputedStyle(search).visibility === "hidden") flushSync(() => s.select(null));
        search.focus();
      },
      g: () => (pendingG = goAt = Date.now()),
      ",": () => s.set({ settingsOpen: true }),
      "?": () => s.set({ helpOpen: true }),
    };
    const h = handlers[e.key];
    if (h) {
      e.preventDefault();
      h();
    }
  };
}

export function useKeyboard() {
  const { threads } = useVisibleThreads();
  const act = useActions();
  const qc = useQueryClient();
  const { data } = useAccounts();
  const latest = useRef<Ctx>({ threads, act, accounts: data?.accounts, qc });
  latest.current = { threads, act, accounts: data?.accounts, qc };

  useEffect(() => {
    const onKey = keyHandler(() => latest.current);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

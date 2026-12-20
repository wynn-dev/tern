import type { InfiniteData } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { AccessibilityInfo } from "react-native";
import { queryClient, threadsKey, useThread, useThreads } from "./client";
import { subjectOf } from "./format";
import { neighbours, traversalRows, type Page } from "./lists";
import { stillListed } from "./mailboxes";
import { prefetchThreads } from "./prefetch";
import { threadKey, type Thread } from "./types";
import { useShallow } from "zustand/react/shallow";
import { useUi, type Order, type Selected } from "./ui";

/** How the reader came to the thread it opens next: by the up or down chevron, for the way it slides in. */
let arriving: { key: string; way: "up" | "down"; at: number } | null = null;

/**
 * Did the reader come to this thread by a chevron just now, and which? Asked as the thread's reader first draws: the
 * same thread opened later from the list just appears.
 */
export function arrivedBy(key: string, now = Date.now()): "up" | "down" | null {
  return arriving?.key === key && now - arriving.at < 1000 ? arriving.way : null;
}

/**
 * Does a thread gone from the list since it was opened keep its place in the chevrons' order? One you've read in
 * Unread does, as in Mail; one archived, trashed or reported (from the reader, or another device) doesn't, nor one
 * the app hasn't loaded, which left for a reason it doesn't know.
 */
function kept(view: string) {
  return (t: Thread) => {
    const now = queryClient.getQueryData<{ thread: Thread }>(["thread", t.account_id, t.thread_id])?.thread;
    return !!now && stillListed(view, now, false);
  };
}

type Where = { view: string; account: string | null; unreadOnly: boolean; query: string; order: Order | null };

/** The open thread's neighbours in the list (`s` says which) and its order. */
function near(s: Where, sel: Selected, data: InfiniteData<Page> | undefined) {
  const key = threadsKey(s).join("\u0000");
  const open = queryClient.getQueryData<{ thread: Thread }>(["thread", sel.account, sel.thread])?.thread ?? null;
  return neighbours(data, open, sel.account, sel.thread, s.order?.list === key ? s.order.rows : null, kept(s.view));
}

/**
 * The open thread's neighbours in the list it was opened from, and going to them, as Mail's up and down chevrons:
 * the reader shows the one above or below, and the list's selection moves with it (unfolded later, the list shows the
 * thread you came to). They step through the list's order as it was when the thread was opened (ui.ts Order).
 * Near the end of what's loaded, the list's next page comes, so down goes on past it.
 */
export function useNeighbours(sel: Selected | null) {
  const list = useThreads();
  // the open thread's own data, for when it has loaded: a thread the order doesn't have goes in by its date
  const open = useThread(sel?.account, sel?.thread).data?.thread ?? null;
  const where = useUi(useShallow((s): Where => ({ view: s.view, account: s.account, unreadOnly: s.unreadOnly, query: s.query, order: s.order })));
  const account = sel?.account;
  const thread = sel?.thread;
  const n = useMemo(
    () => (account && thread ? near(where, { account, thread }, list.data) : { prev: null, next: null, last: false }),
    // `open` isn't read here, but its loading puts the thread in by date when the order doesn't have it
    [where, account, thread, list.data, open],
  );
  const scope = threadsKey(where).join("\u0000");
  const rows = useMemo(() => account && thread ? traversalRows(list.data, open, account, thread,
    where.order?.list === scope ? where.order.rows : null, kept(where.view)) : [], [account, thread, list.data, open, where.order, where.view, scope]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    if (n.last && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [n.last, hasNextPage, isFetchingNextPage, fetchNextPage]);
  // Quietly prefetch prev/next neighbours while reading so chevron navigation and post-archive auto-advance are instant.
  const nearKey = `${n.prev ? threadKey(n.prev) : ""}|${n.next ? threadKey(n.next) : ""}`;
  useEffect(() => {
    const items = [n.next, n.prev].filter((t): t is Thread => !!t);
    if (!items.length) return;
    return prefetchThreads(items, { limit: 2, concurrency: 2, delayMs: 250 });
  }, [nearKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // worked out at the tap from where the reader is now, not at the last render: a second tap before the next thread
  // has drawn goes on one more
  const go = (way: "up" | "down") => {
    const s = useUi.getState();
    const at = s.selected ?? sel;
    if (!at) return;
    const now = near(s, at, queryClient.getQueryData<InfiniteData<Page>>(threadsKey(s)));
    const t = way === "up" ? now.prev : now.next;
    if (!t) return;
    arriving = { key: threadKey(t), way, at: Date.now() };
    s.select({ account: t.account_id, thread: t.thread_id });
    // VoiceOver hears where the chevron went, as the page under it changes without moving its focus
    AccessibilityInfo.announceForAccessibility(subjectOf(t.subject));
  };
  return {
    rows, scope, more: hasNextPage,
    hasPrev: !!n.prev,
    hasNext: !!n.next,
    up: () => go("up"),
    down: () => go("down"),
  };
}

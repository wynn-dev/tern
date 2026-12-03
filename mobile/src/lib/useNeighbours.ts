import { useEffect, useMemo } from "react";
import { AccessibilityInfo } from "react-native";
import { queryClient, threadsKey, useThread, useThreads } from "./client";
import { subjectOf } from "./format";
import { leave, neighbours, trailFor } from "./lists";
import { threadKey, type Thread } from "./types";
import { useUi, type Selected } from "./ui";

/** How the reader came to the thread it opens next: by the up or down chevron, for the way it slides in. */
let arriving: { key: string; way: "up" | "down"; at: number } | null = null;

/**
 * Did the reader come to this thread by a chevron just now, and which? Asked as the thread's reader first draws: the
 * same thread opened later from the list just appears.
 */
export function arrivedBy(key: string, now = Date.now()): "up" | "down" | null {
  return arriving?.key === key && now - arriving.at < 1000 ? arriving.way : null;
}

/** The thread as the reader last loaded it, which knows of an archive the trail's copy doesn't. */
const cached = (t: Thread) => queryClient.getQueryData<{ thread: Thread }>(["thread", t.account_id, t.thread_id])?.thread ?? t;

/**
 * The open thread's neighbours in the list it was opened from, and going to them, as Mail's up and down chevrons:
 * the reader shows the one above or below, and the list's selection moves with it (unfolded later, the list shows the thread you came to).
 * Near the end of what's loaded, the list's next page comes, so down goes on past it.
 */
export function useNeighbours(sel: Selected | null) {
  const list = useThreads();
  const open = useThread(sel?.account, sel?.thread).data?.thread ?? null;
  const account = sel?.account;
  const thread = sel?.thread;
  const ui = useUi();
  const key = threadsKey(ui).join("\u0000");
  const unreadList = ui.view === "inbox" && ui.unreadOnly && !ui.query;
  const n = useMemo(
    () => (account && thread ? neighbours(list.data, open, account, thread, trailFor(key, unreadList, `${account}:${thread}`, cached)) : { prev: null, next: null, last: false }),
    [list.data, open, account, thread, key, unreadList],
  );
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    if (n.last && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [n.last, hasNextPage, isFetchingNextPage, fetchNextPage]);
  const go = (t: Thread | null, way: "up" | "down") => {
    if (!t) return;
    if (open) leave(key, open, t);
    arriving = { key: threadKey(t), way, at: Date.now() };
    useUi.getState().select({ account: t.account_id, thread: t.thread_id });
    // VoiceOver hears where the chevron went, as the page under it changes without moving its focus
    AccessibilityInfo.announceForAccessibility(subjectOf(t.subject));
  };
  return {
    hasPrev: !!n.prev,
    hasNext: !!n.next,
    up: () => go(n.prev, "up"),
    down: () => go(n.next, "down"),
  };
}

import type { InfiniteData } from "@tanstack/react-query";
import { briefly } from "./api";
import { api, queryClient, useToast } from "./client";
import { haptic } from "./haptics";
import type { Page } from "./lists";
import { threadKey, type AccountsResponse, type Thread } from "./types";

/**
 * Delete from a row in Drafts (its swipe, VoiceOver's action): the draft goes, not the conversation it's in, as in
 * Mail's Drafts and Gmail's Discard Drafts. The thread's own Trash would take the mail the draft answers with it.
 *
 * The row (and one off the Drafts count) goes at once, with an Undo. Tern is told once the Undo pill has gone, so an
 * Undo has nothing to rebuild: a Gmail draft's files would otherwise have to be fetched first just to put it back.
 * Until Tern has discarded it, a list that refreshes keeps it out. Should the app end first, the draft is still there:
 * nothing is lost.
 */

/**
 * Drafts on their way out, by thread: their account, and what's left (to tell Tern). Each stays till Tern has answered
 * the discard, so a list from before it let go (a refresh, another delete's Undo) can't bring it back meanwhile.
 */
const leaving = new Map<string, { account: string; commit: () => void }>();
/** Each Undo still showing, told of a Drafts list as Tern sent it (before the leaving drafts were taken out). */
const undos = new Set<(key: readonly unknown[], data: InfiniteData<Page>) => void>();

const inDrafts = (key: readonly unknown[]) => key[0] === "threads" && key[1] === "drafts";

/** A Drafts list without the drafts on their way out. */
export function withoutLeaving(data: InfiniteData<Page>, gone: (t: Thread) => boolean): InfiniteData<Page> {
  if (!data.pages.some((p) => p.threads.some(gone))) return data;
  return { ...data, pages: data.pages.map((p) => ({ ...p, threads: p.threads.filter((t) => !gone(t)) })) };
}

/** The accounts' counts with one draft fewer (or more, put back) in `account`. */
export function draftsCounted(data: AccountsResponse, account: string, by: number): AccountsResponse {
  const c = data.counts.accounts[account];
  if (c?.drafts === undefined) return data;
  return { ...data, counts: { ...data.counts, accounts: { ...data.counts.accounts, [account]: { ...c, drafts: Math.max(0, c.drafts + by) } } } };
}

// a Drafts list or the counts that land (a refresh, a live change) still have the ones Tern hasn't been told about yet
queryClient.getQueryCache().subscribe((e) => {
  if (!leaving.size || e.type !== "updated" || e.action.type !== "success" || e.action.manual) return;
  const key = e.query.queryKey;
  if (key.length === 1 && key[0] === "accounts") {
    const data = e.query.state.data as AccountsResponse | undefined;
    if (data) queryClient.setQueryData(key, [...leaving.values()].reduce((n, d) => draftsCounted(n, d.account, -1), data));
    return;
  }
  if (!inDrafts(key)) return;
  const data = e.query.state.data as InfiniteData<Page> | undefined;
  if (!data) return;
  undos.forEach((saw) => saw(key, data));
  const next = withoutLeaving(data, (t) => leaving.has(threadKey(t)));
  if (next !== data) queryClient.setQueryData(key, next);
});

/** What the pill says: "Draft deleted", or how many. */
export const deletedLine = (n: number) => (n === 1 ? "Draft deleted" : `${n} drafts deleted`);

export function deleteDraftRows(rows: Pick<Thread, "account_id" | "thread_id">[]) {
  const going = rows.filter((t, i) => !leaving.has(threadKey(t)) && rows.findIndex((r) => threadKey(r) === threadKey(t)) === i);
  if (!going.length) return;
  const keys = new Set(going.map(threadKey));
  const lists = queryClient.getQueriesData<InfiniteData<Page>>({ queryKey: ["threads", "drafts"] });
  // what Undo puts back: each list as it was, or as Tern last sent it if it refreshed meanwhile (the draft still in it)
  const restore = new Map(lists.map(([k, data]) => [JSON.stringify(k), [k, data] as const]));
  const saw = (k: readonly unknown[], data: InfiniteData<Page>) => void restore.set(JSON.stringify(k), [k, data]);
  undos.add(saw);
  for (const [k, data] of lists) if (data) queryClient.setQueryData(k, withoutLeaving(data, (r) => keys.has(threadKey(r))));
  const counts = (by: number) =>
    queryClient.setQueryData<AccountsResponse>(["accounts"], (a) => a && going.reduce((n, t) => draftsCounted(n, t.account_id, by), a));
  counts(-1);
  haptic.removed();

  let stop = () => {};
  let told = false;
  let mine = -1;
  const commit = () => {
    if (told) return;
    told = true;
    stop();
    undos.delete(saw);
    // told while the pill still shows (the app went to the background): its Undo couldn't bring the draft back now
    if (useToast.getState().id === mine) useToast.getState().hide();
    void Promise.allSettled(going.map((t) => api.discardDraft(t.account_id, { threadId: t.thread_id }))).then((all) => {
      for (const k of keys) leaving.delete(k);
      // one that failed is still a draft: the lists show it again, as Tern has them
      void queryClient.invalidateQueries({ queryKey: ["threads", "drafts"] });
      void queryClient.invalidateQueries({ queryKey: ["accounts"] });
      const failed = all.filter((r) => r.status === "rejected");
      if (!failed.length) return;
      useToast.getState().show(going.length === 1 ? briefly(failed[0].reason, "Couldn't delete the draft") : `${failed.length} of ${going.length} drafts weren't deleted`);
      haptic.error();
    });
  };
  for (const t of going) leaving.set(threadKey(t), { account: t.account_id, commit });
  useToast.getState().show(deletedLine(going.length), () => {
    // done with before the pill goes, which would tell Tern
    const undone = !told;
    told = true;
    stop();
    undos.delete(saw);
    for (const k of keys) leaving.delete(k);
    useToast.getState().hide();
    if (!undone) return;
    haptic.select();
    // back where they were: as the lists had them, or as a refresh since brought them (it still had the drafts), less
    // any deleted before them that Tern is still discarding
    for (const [k, data] of restore.values()) if (data) queryClient.setQueryData(k, withoutLeaving(data, (t) => leaving.has(threadKey(t))));
    counts(1);
  });
  // the pill went (its time ran out, another took its place): its Undo can't be tapped any more
  mine = useToast.getState().id;
  stop = useToast.subscribe((s) => {
    if (s.id !== mine || !s.text) commit();
  });
}

/** Tell Tern now about every draft still waiting on its Undo (the app going to the background). */
export const deleteLeavingNow = () => new Set([...leaving.values()].map((d) => d.commit)).forEach((commit) => commit());

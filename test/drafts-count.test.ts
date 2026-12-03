import { expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import type { AccountsResponse, Thread } from "../src/web/lib/api";
import { makeActions } from "../src/web/hooks/data";
import { scopedCounts } from "../src/web/lib/counts";
import { useStore } from "../src/web/lib/store";

const thread = (id: string, p: Partial<Thread> = {}): Thread => ({
  account_id: "a", thread_id: id, subject: id, snippet: "", last_date: 0, participants: [], count: 1, unread: 1, starred: 0,
  in_inbox: 1, in_sent: 0, in_trash: 0, in_spam: 0, has_attachments: 0, labels: [], category: null, priority: null,
  summary: null, needs_reply: null, ai_at: null, ...p,
});

test("archiving a thread keeps the sidebar's Drafts count", async () => {
  const realFetch = globalThis.fetch;
  globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0) as unknown as number;
  globalThis.fetch = (async () => new Response("{}")) as unknown as typeof fetch;
  try {
    useStore.setState({ view: "inbox", selected: null, compose: null });
    const qc = new QueryClient();
    qc.setQueryData<AccountsResponse>(["accounts"], {
      accounts: [],
      counts: { accounts: { a: { inbox: 3, inboxUnread: 2, needsReply: 0, drafts: 2, categories: {} } }, categories: {} },
    } as unknown as AccountsResponse);
    expect(scopedCounts(qc.getQueryData<AccountsResponse>(["accounts"])!.counts, null).drafts).toBe(2);
    await makeActions(qc)([thread("t1")], "archive");
    const counts = qc.getQueryData<AccountsResponse>(["accounts"])!.counts;
    expect(scopedCounts(counts, null).inbox).toBe(2);
    // the archived thread had no draft in it: Drafts still has 2
    expect(scopedCounts(counts, null).drafts).toBe(2);
    expect(scopedCounts(counts, "a").drafts).toBe(2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

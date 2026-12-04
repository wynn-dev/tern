// Deleting from Drafts (src/lib/draftRows.ts) takes the draft and leaves its conversation: the row goes at once, an
// Undo puts it back with nothing sent, and Tern is asked to discard the draft (never to trash the thread) once the
// pill has gone. A list that refreshes meanwhile keeps it out.
// It mocks react-native and the native modules for the whole process, so it is not a *.test file: `bun run test`
// runs it in a process of its own.
import type { InfiniteData } from "@tanstack/react-query";
import { beforeEach, expect, mock, test } from "bun:test";
import type { Page } from "../src/lib/lists";
import type { AccountsResponse, Thread } from "../src/lib/types";

mock.module("react-native", () => ({
  Alert: { alert: () => {} },
  AppState: { addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "ios" },
  Dimensions: { get: () => ({ width: 390, height: 800 }) },
}));
mock.module("expo-haptics", () => ({ notificationAsync: async () => {}, selectionAsync: async () => {}, impactAsync: async () => {}, NotificationFeedbackType: { Success: 0, Warning: 1, Error: 2 }, ImpactFeedbackStyle: { Light: 0, Medium: 1, Heavy: 2 } }));
mock.module("expo-updates", () => ({ isEnabled: false }));
mock.module("expo-secure-store", () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0, getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
mock.module("react-native-sse", () => ({ default: class {} }));
// what the app keeps on the phone across launches (lib/local.ts), in memory here
mock.module(`${import.meta.dir}/../src/lib/local.ts`, () => {
  const kept = new Map<string, unknown>();
  return { readLocal: (n: string) => kept.get(n) ?? null, writeLocal: (n: string, v: unknown) => (v === null ? kept.delete(n) : kept.set(n, v)) };
});

const sent: { method: string; path: string; body: unknown }[] = [];
let refuse = false;
// while set, Tern answers a discard only once it's let go: Gmail taking its time
let discardGate: Promise<void> | null = null;
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  sent.push({ method: init?.method ?? "GET", path: new URL(url, "http://tern").pathname, body: init?.body ? JSON.parse(String(init.body)) : null });
  if (discardGate && new URL(url, "http://tern").pathname === "/api/drafts/discard") await discardGate;
  if (refuse) return new Response(JSON.stringify({ error: "This draft isn't in Tern any more" }), { status: 400, headers: { "content-type": "application/json" } });
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;

const { queryClient, useToast } = await import("../src/lib/client");
const { deleteDraftRows, deleteLeavingNow } = await import("../src/lib/draftRows");

const row = (id: string): Thread =>
  ({ account_id: "a1", thread_id: id, subject: id, last_date: 1, unread: 0, starred: 0, in_inbox: 1, in_trash: 0, in_spam: 0, labels: [], draft: { to: [], snippet: "", date: 1 } }) as unknown as Thread;
const DRAFTS = ["threads", "drafts", "", "all", ""] as const;
const ids = () => queryClient.getQueryData<InfiniteData<Page>>(DRAFTS)!.pages.flatMap((p) => p.threads.map((t) => t.thread_id));
const count = () => queryClient.getQueryData<AccountsResponse>(["accounts"])!.counts.accounts.a1.drafts;
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  // the test before's draft still waiting on its pill goes now, not into this test's requests
  useToast.getState().hide();
  await settle();
  sent.length = 0;
  refuse = false;
  discardGate = null;
  queryClient.clear();
  queryClient.setQueryData<InfiniteData<Page>>(DRAFTS, { pages: [{ threads: [row("t1"), row("demo-3"), row("t3")], next: null }], pageParams: [undefined] });
  queryClient.setQueryData<AccountsResponse>(["accounts"], { accounts: [], labels: [], counts: { categories: {}, accounts: { a1: { inbox: 9, inboxUnread: 2, needsReply: 0, drafts: 3, categories: {} } } } });
});

test("the row and one off the count go at once; Tern hears nothing while Undo can still be tapped", () => {
  deleteDraftRows([row("demo-3")]);
  expect(ids()).toEqual(["t1", "t3"]);
  expect(count()).toBe(2);
  expect(useToast.getState().text).toBe("Draft deleted");
  expect(sent).toEqual([]);
});

test("Undo puts the row back where it was, and nothing is ever sent", async () => {
  deleteDraftRows([row("demo-3")]);
  useToast.getState().undo!();
  expect(ids()).toEqual(["t1", "demo-3", "t3"]);
  expect(count()).toBe(3);
  expect(useToast.getState().text).toBeNull();
  await settle();
  expect(sent).toEqual([]);
});

test("once the pill goes, Tern discards the draft alone: the conversation it answers isn't trashed", async () => {
  deleteDraftRows([row("demo-3")]);
  useToast.getState().hide();
  await settle();
  expect(sent).toEqual([{ method: "POST", path: "/api/drafts/discard", body: { accountId: "a1", threadId: "demo-3" } }]);
  expect(sent.some((s) => s.path.includes("/act") || JSON.stringify(s.body).includes("trash"))).toBe(false);
});

test("another pill taking its place, or the app going to the background, sends it then", async () => {
  deleteDraftRows([row("t1")]);
  useToast.getState().show("Archived", () => {});
  await settle();
  expect(sent.map((s) => s.body)).toEqual([{ accountId: "a1", threadId: "t1" }]);
  sent.length = 0;
  deleteDraftRows([row("t3")]);
  deleteLeavingNow();
  deleteLeavingNow();
  await settle();
  expect(sent.map((s) => s.body)).toEqual([{ accountId: "a1", threadId: "t3" }]);
});

test("put away and back while the pill still shows: no Undo is left that can't bring the draft back", async () => {
  deleteDraftRows([row("demo-3")]);
  deleteLeavingNow(); // the app went to the background (_layout's AppState listener)
  await settle();
  expect(sent.map((s) => s.path)).toEqual(["/api/drafts/discard"]);
  expect(useToast.getState().text).toBeNull();
  expect(useToast.getState().undo).toBeNull();
});

test("a Drafts list refreshed before Tern is told keeps the deleted draft out", () => {
  deleteDraftRows([row("demo-3")]);
  queryClient.getQueryCache().find({ queryKey: DRAFTS })!.setData({ pages: [{ threads: [row("t1"), row("demo-3"), row("t3")], next: null }], pageParams: [undefined] }, { manual: false });
  expect(ids()).toEqual(["t1", "t3"]);
});

test("the counts refreshed while the pill shows keep the draft off, and Undo puts back one, not two", () => {
  deleteDraftRows([row("demo-3")]);
  // Tern hasn't been told: it still counts three
  const accounts = queryClient.getQueryData<AccountsResponse>(["accounts"])!;
  queryClient.getQueryCache().find({ queryKey: ["accounts"] })!.setData({ ...accounts, counts: { ...accounts.counts, accounts: { a1: { ...accounts.counts.accounts.a1, drafts: 3 } } } }, { manual: false });
  expect(count()).toBe(2);
  useToast.getState().undo!();
  expect(count()).toBe(3);
});

test("Undo after a refresh puts the draft back into the refreshed list, keeping what the refresh brought", () => {
  deleteDraftRows([row("demo-3")]);
  queryClient.getQueryCache().find({ queryKey: DRAFTS })!.setData({ pages: [{ threads: [row("t0"), row("t1"), row("demo-3"), row("t3")], next: null }], pageParams: [undefined] }, { manual: false });
  expect(ids()).toEqual(["t0", "t1", "t3"]);
  useToast.getState().undo!();
  expect(ids()).toEqual(["t0", "t1", "demo-3", "t3"]);
});

test("several picked: one pill for them all, and each is discarded", async () => {
  deleteDraftRows([row("t1"), row("t3"), row("t1")]);
  expect(ids()).toEqual(["demo-3"]);
  expect(count()).toBe(1);
  expect(useToast.getState().text).toBe("2 drafts deleted");
  useToast.getState().hide();
  await settle();
  expect(sent.map((s) => (s.body as { threadId: string }).threadId)).toEqual(["t1", "t3"]);
});

test("a discard Tern refuses says so", async () => {
  refuse = true;
  deleteDraftRows([row("t1")]);
  useToast.getState().hide();
  await settle();
  await settle();
  expect(useToast.getState().text).toBe("This draft isn't in Tern any more");
});

test("a draft deleted just before another stays gone while Tern discards it: a refresh, or the other's Undo, can't bring it back", async () => {
  let done!: () => void;
  discardGate = new Promise((r) => (done = r));
  deleteDraftRows([row("t1")]);
  // the second pill takes the first one's place: Tern is told about t1, and is slow to answer
  deleteDraftRows([row("demo-3")]);
  await settle();
  expect(sent.map((r) => r.path)).toEqual(["/api/drafts/discard"]);
  // a refresh lands meanwhile, from before Tern let go of t1
  const tern = { pages: [{ threads: [row("t1"), row("demo-3"), row("t3")], next: null }], pageParams: [undefined] };
  queryClient.getQueryCache().find({ queryKey: DRAFTS })!.setData(tern, { manual: false });
  const accounts = queryClient.getQueryData<AccountsResponse>(["accounts"])!;
  queryClient.getQueryCache().find({ queryKey: ["accounts"] })!.setData({ ...accounts, counts: { ...accounts.counts, accounts: { a1: { ...accounts.counts.accounts.a1, drafts: 3 } } } }, { manual: false });
  expect(ids()).toEqual(["t3"]);
  expect(count()).toBe(1);
  // the second one's Undo brings back that one alone
  useToast.getState().undo!();
  expect(ids()).toEqual(["demo-3", "t3"]);
  expect(count()).toBe(2);
  done();
  await settle();
  await settle();
  expect(ids()).toEqual(["demo-3", "t3"]);
});

test("the counts refreshed after Tern dropped a deleted draft but before it answered the discard aren't one too low", async () => {
  let done!: () => void;
  discardGate = new Promise((r) => (done = r));
  deleteDraftRows([row("t1")]);
  useToast.getState().hide();
  await settle();
  expect(sent.map((r) => r.path)).toEqual(["/api/drafts/discard"]);
  expect(count()).toBe(2);
  // Tern has let go of t1 and says so on the stream; the counts it sends already leave it out, before its answer lands
  const accounts = queryClient.getQueryData<AccountsResponse>(["accounts"])!;
  const tern = (drafts: number) => ({ ...accounts, counts: { ...accounts.counts, accounts: { a1: { ...accounts.counts.accounts.a1, drafts } } } });
  queryClient.getQueryCache().find({ queryKey: ["accounts"] })!.setData(tern(2), { manual: false });
  expect(count()).toBe(2);
  // or still in it (asked for just before Tern let go): the same
  queryClient.getQueryCache().find({ queryKey: ["accounts"] })!.setData(tern(3), { manual: false });
  expect(count()).toBe(2);
  done();
  await settle();
  await settle();
  // answered: the counts are Tern's again
  queryClient.getQueryCache().find({ queryKey: ["accounts"] })!.setData(tern(2), { manual: false });
  expect(count()).toBe(2);
});

test("a second deletion's Undo tapped once the first's discard is answered doesn't bring the first back, even for a moment", async () => {
  let done!: () => void;
  discardGate = new Promise((r) => (done = r));
  deleteDraftRows([row("t1")]);
  deleteDraftRows([row("demo-3")]);
  await settle();
  // a refresh from before Tern let go of t1 lands while it discards: the second's Undo would put back that list
  const tern = { pages: [{ threads: [row("t1"), row("demo-3"), row("t3")], next: null }], pageParams: [undefined] };
  queryClient.getQueryCache().find({ queryKey: DRAFTS })!.setData(tern, { manual: false });
  expect(ids()).toEqual(["t3"]);
  // Tern answers t1's discard; the refetch that follows hasn't landed when Undo is tapped
  done();
  await settle();
  await settle();
  useToast.getState().undo!();
  expect(ids()).toEqual(["demo-3", "t3"]);
});

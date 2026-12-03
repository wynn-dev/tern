// Archiving or deleting the open thread (src/lib/client.ts's act) opens the next one in its place, as Mail does:
// in the reader beside the list, and on the folded thread screen too, which goes back to the list only after the
// last thread. Undo opens it again where it was, and leaves the folded list alone.
// It mocks react-native and the native modules for the whole process, so it is not a *.test file: `bun run test`
// runs it in a process of its own.
import type { InfiniteData } from "@tanstack/react-query";
import { beforeEach, expect, mock, test } from "bun:test";
import type { Page } from "../src/lib/lists";
import type { Thread } from "../src/lib/types";

const window = { width: 390 };
mock.module("react-native", () => ({
  Alert: { alert: () => {} },
  AppState: { addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "ios" },
  Dimensions: { get: () => ({ width: window.width, height: 800 }) },
}));
mock.module("expo-haptics", () => ({ notificationAsync: async () => {}, selectionAsync: async () => {}, impactAsync: async () => {}, NotificationFeedbackType: { Success: 0, Warning: 1, Error: 2 }, ImpactFeedbackStyle: { Light: 0, Medium: 1, Heavy: 2 } }));
mock.module("expo-updates", () => ({ isEnabled: false }));
mock.module("expo-secure-store", () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0, getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
mock.module("react-native-sse", () => ({ default: class {} }));
const ok = (async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
globalThis.fetch = ok;

const { act, actMany, queryClient, threadsKey, useToast } = await import("../src/lib/client");
const { useUi } = await import("../src/lib/ui");

const row = (id: string, last_date: number): Thread =>
  ({ account_id: "a1", thread_id: id, subject: id, last_date, unread: 0, starred: 0, in_inbox: 1, in_trash: 0, in_spam: 0, labels: [] }) as unknown as Thread;

beforeEach(() => {
  globalThis.fetch = ok;
  queryClient.clear();
  useUi.getState().reset();
  useUi.getState().setUnreadOnly(false);
  useToast.getState().hide();
  const page: Page = { threads: [row("t1", 3), row("t2", 2), row("t3", 1)], next: null };
  queryClient.setQueryData<InfiniteData<Page>>(threadsKey(useUi.getState()), { pages: [page], pageParams: [undefined] });
});

const open = (thread: string, pushed: boolean) => {
  useUi.getState().select({ account: "a1", thread });
  useUi.getState().setThreadPushed(pushed);
};

test("archiving on the folded thread screen opens the next thread there", async () => {
  window.width = 390;
  open("t1", true);
  await act("a1", "t1", "archive");
  expect(useUi.getState().selected).toEqual({ account: "a1", thread: "t2" });
});

test("trashing the last thread on the folded thread screen goes back to the one above it", async () => {
  window.width = 390;
  open("t3", true);
  await act("a1", "t3", "trash");
  expect(useUi.getState().selected).toEqual({ account: "a1", thread: "t2" });
});

test("archiving the only thread left on the folded thread screen goes back to the list", async () => {
  window.width = 390;
  queryClient.setQueryData<InfiniteData<Page>>(threadsKey(useUi.getState()), { pages: [{ threads: [row("t1", 3)], next: null }], pageParams: [undefined] });
  open("t1", true);
  await act("a1", "t1", "archive");
  expect(useUi.getState().selected).toBeNull();
});

test("unfolded, archiving opens the next thread in the reader", async () => {
  window.width = 900;
  open("t2", false);
  await act("a1", "t2", "archive");
  expect(useUi.getState().selected).toEqual({ account: "a1", thread: "t3" });
});

test("Undo on the folded thread screen opens the thread again there", async () => {
  window.width = 390;
  open("t1", true);
  await act("a1", "t1", "archive");
  useToast.getState().undo!();
  await new Promise((r) => setTimeout(r, 0));
  expect(useUi.getState().selected).toEqual({ account: "a1", thread: "t1" });
});

test("Undo once back on the folded list doesn't select a row there", async () => {
  window.width = 390;
  open("t1", true);
  await act("a1", "t1", "archive");
  // Back to the list: the thread screen lets go of the thread
  useUi.getState().setThreadPushed(false);
  useUi.getState().select(null);
  useToast.getState().undo!();
  await new Promise((r) => setTimeout(r, 0));
  expect(useUi.getState().selected).toBeNull();
});

const listed = () => queryClient.getQueryData<InfiniteData<Page>>(threadsKey(useUi.getState()))!.pages.flatMap((p) => p.threads.map((t) => t.thread_id));

test("archiving several picked threads takes them all out at once, and one Undo puts them all back in place", async () => {
  window.width = 900;
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => (asked.push(String(url)), ok(url))) as unknown as typeof fetch;
  await actMany([row("t1", 3), row("t3", 1)], "archive");
  expect(listed()).toEqual(["t2"]);
  expect(asked.filter((u) => u.endsWith("/archive"))).toHaveLength(2);
  expect(useToast.getState().text).toBe("Archived 2 conversations");
  useToast.getState().undo!();
  await new Promise((r) => setTimeout(r, 0));
  expect(listed()).toEqual(["t1", "t2", "t3"]);
  expect(asked.filter((u) => u.endsWith("/inbox?undo=1"))).toHaveLength(2);
});

test("a picked thread open in the reader closes when it leaves the list", async () => {
  window.width = 900;
  open("t2", false);
  await actMany([row("t2", 2), row("t3", 1)], "trash");
  expect(useUi.getState().selected).toBeNull();
  await actMany([row("t1", 3)], "star");
  expect(listed()).toEqual(["t1"]);
});

test("when some of them don't go through, it says how many and fetches the lists again", async () => {
  window.width = 900;
  globalThis.fetch = (async (url: string) =>
    String(url).includes("/t3/") ? new Response("{}", { status: 500 }) : ok(url)) as unknown as typeof fetch;
  await actMany([row("t1", 3), row("t3", 1)], "archive");
  expect(useToast.getState().text).toBe("1 of 2 didn't go through");
  expect(queryClient.getQueryState(threadsKey(useUi.getState()))?.isInvalidated).toBe(true);
});

test("Undo tapped while the archive is still on its way is sent only once the archive has answered, so Tern can't get them the wrong way round", async () => {
  window.width = 900;
  const asked: string[] = [];
  let answer!: () => void;
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url).replace(/^.*\/t1\//, ""));
    if (String(url).endsWith("/archive")) await new Promise<void>((r) => (answer = r));
    return ok(url);
  }) as unknown as typeof fetch;
  const archiving = act("a1", "t1", "archive");
  await new Promise((r) => setTimeout(r, 0));
  useToast.getState().undo!();
  await new Promise((r) => setTimeout(r, 0));
  expect(asked).toEqual(["archive"]);
  answer();
  await archiving;
  await new Promise((r) => setTimeout(r, 0));
  expect(asked).toEqual(["archive", "inbox?undo=1"]);
  expect(listed()).toEqual(["t1", "t2", "t3"]);
});

test("Undo of several picked threads waits for each one's archive too", async () => {
  window.width = 900;
  const asked: string[] = [];
  const answers: (() => void)[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url).replace(/^.*\/a1\//, ""));
    if (String(url).endsWith("/archive")) await new Promise<void>((r) => answers.push(r));
    return ok(url);
  }) as unknown as typeof fetch;
  const archiving = actMany([row("t1", 3), row("t3", 1)], "archive");
  await new Promise((r) => setTimeout(r, 0));
  useToast.getState().undo!();
  await new Promise((r) => setTimeout(r, 0));
  expect(asked).toEqual(["t1/archive", "t3/archive"]);
  answers.forEach((a) => a());
  await archiving;
  await new Promise((r) => setTimeout(r, 10));
  expect(asked.slice(2).sort()).toEqual(["t1/inbox?undo=1", "t3/inbox?undo=1"]);
});

/** Tern as it is: it files the thread at once and answers the archive once Gmail has, so the phone's live stream
 * refreshes the list while the archive is still out (src/server/actions.ts emits its event before the Gmail call). */
function ternHoldingArchives(ids: string[]) {
  const archived = new Set<string>();
  const answers: (() => void)[] = [];
  globalThis.fetch = (async (url: string) => {
    const u = String(url);
    const id = ids.find((t) => u.includes(`/${t}/`));
    if (id && u.endsWith(`/${id}/archive`)) {
      archived.add(id);
      await new Promise<void>((r) => answers.push(r));
    } else if (id && u.includes(`/${id}/inbox`)) archived.delete(id);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { archived, answer: () => answers.splice(0).forEach((r) => r()) };
}

/** The list on screen, kept by an observer as useThreads keeps it, and fetched from Tern's state. */
async function listFromTern(archived: Set<string>) {
  const { InfiniteQueryObserver } = await import("@tanstack/react-query");
  const observer = new InfiniteQueryObserver(queryClient, {
    queryKey: threadsKey(useUi.getState()),
    queryFn: async () => ({ threads: [row("t1", 3), row("t2", 2), row("t3", 1)].filter((t) => !archived.has(t.thread_id)), next: null }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: () => undefined,
    staleTime: Infinity,
  });
  const off = observer.subscribe(() => {});
  const listed = () => queryClient.getQueryData<InfiniteData<Page>>(threadsKey(useUi.getState()))!.pages.flatMap((p) => p.threads.map((t) => t.thread_id));
  return { off, listed };
}

test("a list refresh landing while Undo waits behind the archive keeps the undone thread listed", async () => {
  window.width = 900;
  const tern = ternHoldingArchives(["t1"]);
  const { off, listed } = await listFromTern(tern.archived);

  const archiving = act("a1", "t1", "archive");
  await new Promise((r) => setTimeout(r, 0));
  useToast.getState().undo!();
  await new Promise((r) => setTimeout(r, 0));
  expect(listed()).toEqual(["t1", "t2", "t3"]);
  // the archive's own live event (sent before Gmail answered) lands 250 ms on: the list refreshes, as flush() does
  await queryClient.invalidateQueries({ queryKey: ["threads"] });
  // Undo was tapped: the thread is still in the list while Tern hasn't heard the Undo yet
  expect(listed()).toEqual(["t1", "t2", "t3"]);
  tern.answer();
  await archiving;
  await new Promise((r) => setTimeout(r, 0));
  // Tern has the Undo now, and a refresh shows it as Tern has it
  await queryClient.invalidateQueries({ queryKey: ["threads"] });
  expect(listed()).toEqual(["t1", "t2", "t3"]);
  expect(tern.archived.size).toBe(0);
  off();
});

test("a list refresh while the archive is out keeps the thread out, and once Tern has answered a refresh shows its list as it is", async () => {
  const tern = ternHoldingArchives(["t1"]);
  const { off, listed } = await listFromTern(new Set());
  const archiving = act("a1", "t1", "archive");
  await new Promise((r) => setTimeout(r, 0));
  // this list is fetched from a Tern that hasn't filed it yet: the archive still on its way keeps it out
  await queryClient.invalidateQueries({ queryKey: ["threads"] });
  expect(listed()).toEqual(["t2", "t3"]);
  tern.answer();
  await archiving;
  // answered: the next refresh is Tern's word again
  await queryClient.invalidateQueries({ queryKey: ["threads"] });
  expect(listed()).toEqual(["t1", "t2", "t3"]);
  off();
});

test("Undo of several picked threads keeps them listed through a refresh while their archives are out", async () => {
  window.width = 900;
  const tern = ternHoldingArchives(["t1", "t2"]);
  const { off, listed } = await listFromTern(tern.archived);
  const archiving = actMany([{ account_id: "a1", thread_id: "t1" }, { account_id: "a1", thread_id: "t2" }], "archive");
  await new Promise((r) => setTimeout(r, 0));
  useToast.getState().undo!();
  await new Promise((r) => setTimeout(r, 0));
  await queryClient.invalidateQueries({ queryKey: ["threads"] });
  expect(listed()).toEqual(["t1", "t2", "t3"]);
  tern.answer();
  await archiving;
  off();
});

test("offline: archive then Undo, both failing, leave the thread listed", async () => {
  window.width = 900;
  let fail!: (e: Error) => void;
  globalThis.fetch = (async (url: string) => {
    if (String(url).endsWith("/t1/archive")) return new Promise((_, j) => (fail = j));
    throw new TypeError("Network request failed");
  }) as unknown as typeof fetch;
  const listed = () => queryClient.getQueryData<InfiniteData<Page>>(threadsKey(useUi.getState()))!.pages.flatMap((p) => p.threads.map((t) => t.thread_id));
  const archiving = act("a1", "t1", "archive");
  await new Promise((r) => setTimeout(r, 0));
  useToast.getState().undo!();
  await new Promise((r) => setTimeout(r, 0));
  fail(new TypeError("Network request failed"));
  await archiving;
  await new Promise((r) => setTimeout(r, 50));
  expect(listed()).toEqual(["t1", "t2", "t3"]);
});

test("an Undo that fails after its archive went through leaves the list as Tern has it, without the thread", async () => {
  window.width = 900;
  const archived = new Set<string>();
  globalThis.fetch = (async (url: string) => {
    const u = String(url);
    if (u.endsWith("/t1/archive")) {
      archived.add("t1");
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: "Gmail said no" }), { status: 502, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const { off, listed } = await listFromTern(archived);
  await act("a1", "t1", "archive");
  useToast.getState().undo!();
  await new Promise((r) => setTimeout(r, 50));
  expect(listed()).toEqual(["t2", "t3"]);
  off();
});

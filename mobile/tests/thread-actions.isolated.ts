// The open thread's actions (src/lib/useThreadActions.ts) before its messages have come: opened offline, or in the
// moment it loads. Folded, its bar shows at once, so they go by the thread's row in the list: Archive for a thread in
// the Inbox, not Move to Inbox, and a filled star on a starred one, kept up as an action done meanwhile patches the list.
// It mocks react, react-native and React Query's hooks for the whole process, so it is not a *.test file.
import type { InfiniteData } from "@tanstack/react-query";
import { expect, mock, test } from "bun:test";
import { join } from "node:path";
import type { Page } from "../src/lib/lists";
import type { Thread } from "../src/lib/types";

const WORK = join(import.meta.dir, "..");
const realReact = await import(`${WORK}/node_modules/react/index.js`);
const hooks = { useSyncExternalStore: (_: unknown, get: () => unknown) => get(), useEffect: () => {} };
mock.module("react", () => ({ ...realReact, ...hooks, default: { ...realReact, ...hooks } }));
// the thread's own query never answers here: Tern is out of reach
const realQuery = await import(`${WORK}/node_modules/@tanstack/react-query/build/modern/index.js`);
mock.module("@tanstack/react-query", () => ({ ...realQuery, useQuery: () => ({ data: undefined }) }));
mock.module("react-native", () => ({
  Alert: { alert: () => {} },
  AppState: { addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "ios" },
  Dimensions: { get: () => ({ width: 390, height: 800 }) },
}));
mock.module("expo-router", () => ({ router: { push() {}, back() {}, canGoBack: () => false } }));
mock.module("expo-haptics", () => ({ notificationAsync: async () => {}, selectionAsync: async () => {}, impactAsync: async () => {}, NotificationFeedbackType: { Success: 0, Warning: 1, Error: 2 }, ImpactFeedbackStyle: { Light: 0, Medium: 1, Heavy: 2 } }));
mock.module("expo-updates", () => ({ isEnabled: false }));
mock.module("expo-secure-store", () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0, getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
mock.module("react-native-sse", () => ({ default: class {} }));
mock.module(`${WORK}/src/lib/local.ts`, () => ({ readLocal: () => null, writeLocal: () => {} }));
const sent: string[] = [];
globalThis.fetch = (async (url: string) => {
  sent.push(String(url));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;

const { queryClient, threadsKey } = await import("../src/lib/client");
const { useUi } = await import("../src/lib/ui");
const { useSession } = await import("../src/lib/session");
const { useThreadActions } = await import("../src/lib/useThreadActions");
useSession.setState({ loaded: true });

const row = (id: string, flags: Partial<Thread>): Thread =>
  ({ account_id: "a1", thread_id: id, subject: id, last_date: 1, unread: 0, starred: 0, in_inbox: 1, in_trash: 0, in_spam: 0, labels: [], ...flags }) as unknown as Thread;
useUi.getState().setUnreadOnly(false);
const page: Page = { threads: [row("t1", { starred: 1 }), row("t2", {})], next: null };
queryClient.setQueryData<InfiniteData<Page>>(threadsKey(useUi.getState()), { pages: [page], pageParams: [undefined] });

test("a thread in the Inbox that hasn't loaded offers Archive, and its star filled, from its row in the list", async () => {
  const a = useThreadActions({ account: "a1", thread: "t1" });
  a.archive();
  await Bun.sleep(0);
  // archived, not "moved to the Inbox" it was already in
  expect(sent.filter((u) => u.includes("/api/threads/a1/t1/"))).toEqual([expect.stringMatching(/\/t1\/archive$/)]);
  expect(a.inInbox).toBe(true);
  expect(a.starred).toBe(true);
  // unfolded, the rail shows them too, rather than nothing until Tern answers
  expect(a.ready).toBe(true);
});

test("an action done before it loads goes by the row, and what the bar shows follows the list", async () => {
  const a = useThreadActions({ account: "a1", thread: "t2" });
  a.star();
  await Bun.sleep(0);
  expect(useThreadActions({ account: "a1", thread: "t2" }).starred).toBe(true);
  expect(sent.filter((u) => u.includes("/api/threads/a1/t2/"))).toEqual([expect.stringMatching(/\/t2\/star$/)]);
});

test("a thread in no list loaded has nothing to go by", () => {
  const a = useThreadActions({ account: "a1", thread: "elsewhere" });
  expect(a.ready).toBe(false);
  expect(a.inInbox).toBe(false);
});

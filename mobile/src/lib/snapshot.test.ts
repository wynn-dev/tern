import { expect, test } from "bun:test";
import { fromSnapshot, MAX_AGE_MS, toSnapshot } from "./snapshot";
import type { AccountsResponse, Thread } from "./types";

const accounts = { accounts: [], counts: {}, labels: [] } as unknown as AccountsResponse;
const page = (ids: string[], next: string | null = null) => ({ threads: ids.map((id) => ({ account_id: "a", thread_id: id }) as Thread), next });
const unread = ["threads", "inbox", "", "unread", ""] as const;
const all = ["threads", "inbox", "", "all", ""] as const;
const NOW = 1_800_000_000_000;

test("keeps the first page of each list the app opens on, and the accounts", () => {
  const s = toSnapshot("http://tern:7420", NOW, accounts, [
    [unread, { pages: [page(["1", "2"], "c1"), page(["3"])], pageParams: [undefined, "c1"] }],
    [all, undefined],
  ]);
  expect(s).toEqual({ v: 1, server: "http://tern:7420", savedAt: NOW, accounts, lists: [[unread, page(["1", "2"], "c1")]] });
});

test("nothing loaded yet, or not paired: nothing to keep", () => {
  expect(toSnapshot("http://tern:7420", NOW, undefined, [[unread, { pages: [page(["1"])], pageParams: [undefined] }]])).toBeNull();
  expect(toSnapshot("http://tern:7420", NOW, accounts, [[unread, undefined]])).toBeNull();
  expect(toSnapshot("", NOW, accounts, [[unread, { pages: [page(["1"])], pageParams: [undefined] }]])).toBeNull();
});

test("opens on what it kept, from the same server", () => {
  const s = toSnapshot("http://tern:7420", NOW, accounts, [[unread, { pages: [page(["1"])], pageParams: [undefined] }]]);
  expect(fromSnapshot(JSON.stringify(s), "http://tern:7420", NOW + 60_000)).toEqual(s!);
});

test("another server's mail, an old inbox, a clock gone back or a broken file show nothing", () => {
  const raw = JSON.stringify(toSnapshot("http://tern:7420", NOW, accounts, [[unread, { pages: [page(["1"])], pageParams: [undefined] }]]));
  expect(fromSnapshot(raw, "http://other:7420", NOW)).toBeNull();
  expect(fromSnapshot(raw, "http://tern:7420", NOW + MAX_AGE_MS + 1)).toBeNull();
  expect(fromSnapshot(raw, "http://tern:7420", NOW - 1)).toBeNull();
  expect(fromSnapshot("{not json", "http://tern:7420", NOW)).toBeNull();
  expect(fromSnapshot(JSON.stringify({ v: 0, server: "http://tern:7420", savedAt: NOW }), "http://tern:7420", NOW)).toBeNull();
  expect(fromSnapshot(null, "http://tern:7420", NOW)).toBeNull();
});

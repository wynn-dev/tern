// The live-events stream (useLiveEvents in src/lib/client.ts) against a fake stream: once Tern answers again after
// it couldn't be reached, what's on screen refreshes, a list whose first load failed included. It mocks react,
// react-native and the stream for the whole process, so it is not a *.test file: `bun run test` runs it in a
// process of its own.
import { afterEach, expect, mock, test } from "bun:test";
import { QueryObserver } from "@tanstack/react-query";

type Listener = (e: { type: string; data?: string; xhrStatus?: number }) => void;
const streams: FakeStream[] = [];
class FakeStream {
  listeners = new Map<string, Listener[]>();
  closed = false;
  constructor() {
    streams.push(this);
  }
  addEventListener(type: string, l: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), l]);
  }
  emit(type: string, e: { xhrStatus?: number } = {}) {
    for (const l of this.listeners.get(type) ?? []) l({ type, ...e });
  }
  close() {
    this.closed = true;
  }
}

const React = await import("react");
const cleanups: (() => void)[] = [];
const hooks = { useEffect: (f: () => void | (() => void)) => void cleanups.push(f() ?? (() => {})), useCallback: <F>(f: F) => f, useMemo: <T>(f: () => T) => f(), useSyncExternalStore: (_: unknown, get: () => unknown) => get(), useDebugValue: () => {} };
mock.module("react", () => ({ ...React, ...hooks, default: { ...React, ...hooks } }));
mock.module("react-native", () => ({ Alert: { alert: () => {} }, AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) }, Dimensions: { get: () => ({ width: 390, height: 800 }) }, Platform: { OS: "ios" } }));
mock.module("react-native-sse", () => ({ default: FakeStream }));
mock.module("expo-haptics", () => ({}));
mock.module("expo-updates", () => ({ isEnabled: false }));
mock.module("expo-secure-store", () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0, getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));

const { queryClient, useLiveEvents } = await import("../src/lib/client");
const { useConnection } = await import("../src/lib/connection");
const { useSession } = await import("../src/lib/session");

const settle = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  for (const c of cleanups.splice(0)) c();
  queryClient.clear();
  useSession.setState({ pairing: null });
  useConnection.setState({ online: true, lastSeen: null });
});

test("a list that failed to load while Tern was unreachable loads once Tern answers and the stream opens", async () => {
  let up = false;
  let fetches = 0;
  const list = new QueryObserver(queryClient, {
    queryKey: ["threads", "inbox"],
    queryFn: async () => {
      fetches++;
      if (!up) throw new Error("Can't reach Tern");
      return { threads: [] };
    },
    retry: false,
  });
  const off = list.subscribe(() => {});
  await settle();
  expect(list.getCurrentResult().isError).toBe(true);

  useSession.setState({ pairing: { server: "http://tern.test", token: "tok", deviceId: null } });
  useLiveEvents();
  // the stream gets no answer either: the phone shows itself offline
  streams.at(-1)!.emit("error", { xhrStatus: 0 });
  expect(useConnection.getState().online).toBe(false);

  // Tern answers a probe; the stream opens again, for the first time
  up = true;
  useConnection.getState().report(true);
  expect(streams.length).toBe(2);
  const before = fetches;
  streams.at(-1)!.emit("open");
  await settle();
  expect(fetches).toBe(before + 1);
  expect(list.getCurrentResult().isError).toBe(false);

  // and once it's live, the next time it drops and comes back refreshes again
  streams.at(-1)!.emit("error", { xhrStatus: 0 });
  useConnection.getState().report(true);
  streams.at(-1)!.emit("open");
  await settle();
  expect(fetches).toBe(before + 2);
  off();
});

test("a launch that reached Tern doesn't load again what just loaded", async () => {
  let fetches = 0;
  const list = new QueryObserver(queryClient, { queryKey: ["threads", "all"], queryFn: async () => (fetches++, { threads: [] }), retry: false });
  const off = list.subscribe(() => {});
  await settle();
  useSession.setState({ pairing: { server: "http://tern.test", token: "tok2", deviceId: null } });
  useLiveEvents();
  streams.at(-1)!.emit("open");
  await settle();
  expect(fetches).toBe(1);
  off();
});

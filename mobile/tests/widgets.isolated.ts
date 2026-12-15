import { afterEach, expect, mock, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import type { WidgetSnapshot } from "../src/lib/widget-data";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const paired = { server: "https://synthetic.invalid", token: "dummy", deviceId: "phone" };
const day = new Date().setHours(0, 0, 0, 0);
const account = { id: "local", status: "idle", connected: true, calendar: { granted: true } };
const calendar = { id: "work", account_id: account.id, shown: 1, color: "#FFA020", access: "reader" };
const event = { account_id: account.id, calendar_id: calendar.id, id: "meeting", start: day + 5000, end: day + 6000, summary: "Breakfast" };
const mail = (inboxUnread: number) => ({ accounts: [account], counts: { accounts: { local: { inboxUnread } } } });
let listed = [event];
const api = { accounts: async () => mail(3), calendars: async () => ({ calendars: [calendar] }), events: async () => ({ events: listed }) };
let raw: string | null = null;
const snapshot = (): WidgetSnapshot => JSON.parse(raw!);
const native = { getSnapshot: () => raw, setSnapshot(json: string | null) { raw = json; return true; } };
const routes: string[] = [];
let path = "/";
const navigate = (to: string) => routes.push(path = to);
mock.module("expo", () => ({ requireOptionalNativeModule: (name: string) => name === "TernWidgets" ? native : null }));
mock.module("expo-router", () => ({ usePathname: () => path, router: { navigate, push: navigate, dismissTo: navigate } }));
mock.module("expo-secure-store", () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0 }));
mock.module("expo-updates", () => ({ isEnabled: false }));
mock.module("react-native", () => ({ AppState: {}, Alert: {} }));
mock.module("../src/lib/client", () => ({ api, queryClient }));

const react = await import("react");
let slot = 0;
let detail: unknown;
const effects: { deps: unknown[]; cleanup: void | (() => void) }[] = [];
const hooks = {
  useCallback: (callback: unknown) => callback,
  useDebugValue: () => {},
  useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
  useState: () => [detail, (next: unknown) => { detail = typeof next === "function" ? next(detail) : next; }],
  useEffect: (run: () => void | (() => void), deps: unknown[]) => {
    const index = slot++;
    const previous = effects[index];
    if (previous && deps.every((dep, offset) => dep === previous.deps[offset])) return;
    previous?.cleanup?.();
    effects[index] = { deps, cleanup: run() };
  },
};
mock.module("react", () => ({ ...react, ...hooks, default: { ...react, ...hooks } }));

const { useSession } = await import("../src/lib/session");
const { useConnection } = await import("../src/lib/connection");
const { useUi } = await import("../src/lib/ui");
const { useCal, addDays, isoDay } = await import("../src/lib/calendar");
const { calendarKeys } = await import("../src/lib/calendar-data");
const { setLeaveGuard } = await import("../src/lib/leave");
const { redirectSystemPath } = await import("../src/app/+native-intent");
const { useWidgetLink } = await import("../src/lib/widget-links");
const { keepWidgetSession, useWidgets, watchWidgets } = await import("../src/lib/widgets");
keepWidgetSession();
const render = (ready = true) => { slot = 0; useWidgets(ready); };
const settled = () => new Promise<void>((done) => setImmediate(done));
const tap = (target: string, initial = false) => redirectSystemPath({ path: `tern://widget/${target}`, initial });
const load = () => useSession.setState({ loaded: true, pairing: paired });
afterEach(() => {
  effects.splice(0).forEach(({ cleanup }) => cleanup?.());
  queryClient.clear();
  useSession.setState({ pairing: null, loaded: true });
  useSession.setState({ loaded: false });
  useConnection.getState().report(true);
  useCal.getState().reset();
  useUi.getState().reset();
  routes.length = 0;
  path = "/";
  listed = [event];
  detail = null;
});

test("the live cache drives counts, deletes, visibility and offline status; an old observer can't write after a switch", async () => {
  load();
  const stop = watchWidgets(paired, day);
  await settled();
  expect(snapshot()).toMatchObject({ unread: 3, events: [{ title: "Breakfast" }] });
  queryClient.setQueryData(["accounts"], mail(0));
  queryClient.setQueryData(calendarKeys.calendars, { calendars: [{ ...calendar, shown: 0 }] });
  await settled();
  expect(snapshot()).toMatchObject({ unread: 0, events: [] });
  queryClient.setQueryData(calendarKeys.calendars, { calendars: [calendar] });
  await settled();
  expect(snapshot()).toMatchObject({ events: [{ title: "Breakfast" }] });
  queryClient.setQueryData(calendarKeys.events(day, addDays(day, 2)), { events: [] });
  useConnection.getState().report(false);
  await settled();
  expect(snapshot()).toMatchObject({ offline: true, events: [] });
  queryClient.setQueryData(["accounts"], mail(10));
  useSession.setState({ pairing: { ...paired, deviceId: "next" } });
  expect(raw).toBeNull();
  await settled();
  expect(raw).toBeNull();
  stop?.();
});

test("cold tap waits for the paired root and opens the authorized event over Calendar; a removed event stays on Calendar", async () => {
  load();
  const stop = watchWidgets(paired, day);
  await settled();
  stop?.();
  const link = `event/${snapshot().events![0].key}`;
  queryClient.clear();
  useSession.setState({ pairing: null, loaded: false });
  expect(tap(link, true)).toBe("/");
  load();
  render(false);
  expect(routes).toBeEmpty();
  render();
  render();
  await settled();
  expect(routes).toEqual(["/calendar", "/event"]);
  expect(useCal.getState().sheet).toMatchObject([event]);
  listed = [];
  expect(tap(link)).toBeNull();
  render();
  render();
  await settled();
  expect(routes).toEqual(["/calendar", "/event", "/calendar"]);
  useSession.setState({ pairing: null });
  expect(raw).toBeNull();
});

test("leaving Calendar while checking an event cancels the sheet, even when Calendar reopens", async () => {
  load();
  render();
  await settled();
  tap(`event/${snapshot().events![0].key}`);
  render();
  render();
  path = "/new-event";
  render();
  path = "/calendar";
  render();
  await settled();
  expect(routes).toEqual(["/calendar"]);
  expect(useCal.getState().sheet).toBeNull();
});

test("warm links do not bypass edits and open the local day or unread inbox, clearing selection and filters", async () => {
  load();
  useUi.setState({ view: "trash", query: "old search", account: "work", unreadOnly: false, selected: { account: "work", thread: "open" } });
  path = "/new-event";
  tap("inbox");
  render();
  expect(routes).toBeEmpty();
  path = "/money";
  const clear = setLeaveGuard(() => {});
  for (const address of ["tern://widget/inbox", "tern:/widget/inbox", "dev.wynn.tern://widget/inbox"]) {
    expect(redirectSystemPath({ path: address, initial: false })).toBeNull();
    render();
  }
  clear();
  expect(useUi.getState().view).toBe("trash");
  const tomorrow = addDays(day, 1);
  tap(`day/${isoDay(tomorrow)}`);
  render();
  expect(useCal.getState().anchor).toBe(tomorrow);
  tap("inbox");
  render();
  expect(routes).toEqual(["/calendar", "/"]);
  expect(useUi.getState()).toMatchObject({ view: "inbox", account: null, unreadOnly: true, query: "", selected: null });
  await settled();
});

test("a launch without a pairing does not hold a widget intent across pairing", () => {
  expect(tap("today", true)).toBe("/");
  useSession.setState({ loaded: true, pairing: null });
  expect(useWidgetLink.getState().pending).toBeNull();
  expect(tap("inbox")).toBeNull();
  load();
  expect(useWidgetLink.getState().pending).toBeNull();
});

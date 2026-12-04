// New Event (src/app/new-event.tsx): what's left in Invitees that isn't an address stops Add with an alert, rather
// than the event going without that guest; an address typed and never Returned goes with it. It renders the screen
// with a hand-run react (state by call order) and mocks react-native for the whole process, so it is not a *.test
// file: `bun run test` runs it in a process of its own.
import { beforeEach, expect, mock, test } from "bun:test";

const React = await import("react");
const N = () => null;
let slot = 0;
let states: unknown[] = [];
let refs: { current: unknown }[] = [];
const alerts: unknown[][] = [];
const created: { guests?: { email: string }[] }[] = [];
const Button = Object.assign(() => null, {});
mock.module("react", () => ({
  ...React,
  useRef: (v: unknown) => (refs[slot] ??= { current: v }, refs[slot++]),
  useState: (v: unknown) => {
    const i = slot++;
    if (!(i in states)) states[i] = typeof v === "function" ? (v as () => unknown)() : v;
    return [states[i], (n: unknown) => (states[i] = typeof n === "function" ? (n as (x: unknown) => unknown)(states[i]) : n)];
  },
  useMemo: (f: () => unknown) => f(),
  useEffect: N,
}));
mock.module("react-native", () => ({
  ActionSheetIOS: {}, Alert: { alert: (...a: unknown[]) => alerts.push(a) },
  Pressable: N, ScrollView: N, Text: N, TextInput: N, View: N,
  StyleSheet: { create: (x: unknown) => x, hairlineWidth: 1 },
  PlatformColor: (x: string) => x,
}));
mock.module("@react-native-community/datetimepicker", () => ({ default: N }));
mock.module("@tanstack/react-query", () => ({ useQuery: () => ({}) }));
mock.module("expo-router", () => ({ router: { back: N }, Stack: Object.assign(N, { Screen: N, Toolbar: Object.assign(N, { Button }) }) }));
mock.module("expo-symbols", () => ({ SymbolView: N }));
mock.module("../src/lib/haptics", () => ({ haptic: { success: N, error: N, select: N, warning: N } }));
mock.module("../src/lib/useSheetInsets", () => ({ useSheetInsets: () => ({ left: 0, right: 0 }) }));
mock.module("../src/components/Toggle", () => ({ Toggle: N }));
mock.module("../src/components/Calendar/askScope", () => ({ askScope: N }));
mock.module("../src/lib/calendar-data", () => ({
  createEvent: async (_q: unknown, _a: unknown, d: { guests?: { email: string }[] }) => (created.push(d), { id: "e1", all_day: 0, start: 0, end: 1 }),
}));
mock.module("../src/lib/client", () => ({
  api: {}, queryClient: {},
  useAccounts: () => ({ data: { accounts: [{ id: "a", email: "sam@x.io" }] } }),
  useToast: { getState: () => ({ show: N }) },
}));
mock.module("../src/lib/useCalendar", () => ({
  changeEvent: N,
  useCalendars: () => ({ data: { calendars: [{ account_id: "a", id: "sam@x.io", name: "Sam", writable: true }] } }),
}));

const NewEvent = (await import("../src/app/new-event")).default as () => unknown;

type El = { type?: unknown; props?: { children?: unknown; accessibilityLabel?: string; [k: string]: unknown } };
function find(pick: (n: El) => boolean): El {
  slot = 0;
  let found: El | undefined;
  const walk = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (pick(n as El)) found ??= n as El;
    walk((n as El).props?.children);
  };
  walk(NewEvent());
  return found!;
}
const fn = (n: El, k: string) => n.props![k] as (...a: unknown[]) => unknown;
async function addWith(invitees: string) {
  fn(find((n) => n.props?.accessibilityLabel === "Title"), "onChangeText")("Lunch");
  fn(find((n) => (n.type as { name?: string })?.name === "Invitees"), "onTyping")(invitees);
  await fn(find((n) => n.type === Button && n.props?.accessibilityLabel === "Add"), "onPress")();
}

beforeEach(() => {
  states = [];
  refs = [];
  alerts.length = 0;
  created.length = 0;
});

test("a mistyped address left in Invitees stops Add and says which, rather than the guest silently left out", async () => {
  await addWith("dana@gmial");
  expect(created).toEqual([]);
  expect(alerts).toHaveLength(1);
  expect(String(alerts[0][1])).toContain("“dana@gmial” isn't an email address");
});

test("an address typed and never Returned goes with the event", async () => {
  await addWith("dana@gmail.com");
  expect(alerts).toEqual([]);
  expect(created[0].guests?.map((g) => g.email)).toEqual(["dana@gmail.com"]);
});

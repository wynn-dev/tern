// VoiceOver after a rotor Archive (src/components/ThreadList.tsx with src/lib/rowFocus.ts): focus goes on to the row
// in the archived one's place even when Tern's live refresh changes the rows again inside the wait. It renders
// ThreadList with a hand-run react (hooks by call order, effects run after each render) and mocks react-native for
// the whole process, so it is not a *.test file: `bun run test` runs it in a process of its own.
import { expect, mock, test } from "bun:test";

const N = () => null;
const O = () => ({});
let slot = 0;
const refs: { current: unknown }[] = [];
const effects: { deps: unknown[]; run: () => unknown; cleanup?: unknown }[] = [];
const due: number[] = [];
mock.module("react/jsx-dev-runtime", () => ({ jsxDEV: (type: unknown, props: unknown) => ({ type, props }), Fragment: N }));
mock.module("react", () => ({
  useRef: (v: unknown) => (refs[slot] ??= { current: v }, refs[slot++]),
  useState: (v: unknown) => [v, N],
  useMemo: (f: () => unknown) => f(),
  useCallback: (f: unknown) => f,
  useEffect: (run: () => unknown, deps: unknown[]) => {
    const i = slot++;
    const was = effects[i];
    if (!was || deps.some((d, j) => d !== was.deps[j])) {
      effects[i] = { deps, run, cleanup: was?.cleanup };
      due.push(i);
    }
  },
  memo: (c: unknown) => c,
}));
mock.module("zustand/react/shallow", () => ({ useShallow: (f: unknown) => f }));
mock.module("react-native", () => ({
  ActivityIndicator: N, KeyboardAvoidingView: N, Pressable: N, Text: N, View: N,
  LayoutAnimation: { configureNext: N, create: N },
  PlatformColor: (x: string) => x,
  StyleSheet: { create: (x: unknown) => x, hairlineWidth: 1, absoluteFill: {} },
  useWindowDimensions: O,
}));
const focused: string[] = [];
mock.module("../src/components/ThreadRow", () => ({ ThreadRow: N, focusRow: (k: string) => focused.push(k) }));
mock.module("../src/components/listGestures", () => ({ useListGestures: () => ({ toTop: N, reveal: N }) }));
mock.module("../src/components/EmptyState", () => ({ Empty: N }));
mock.module("../src/components/ZeroUnread", () => ({ ZeroUnread: N }));
mock.module("react-native-gesture-handler", () => ({ FlatList: N, GestureDetector: N, RefreshControl: N }));
mock.module("react-native-reanimated", () => ({ default: { View: N } }));
mock.module("../src/lib/keyboard", () => ({ useKeyboardPadding: () => ({}) }));
mock.module("react-native-safe-area-context", () => ({ SafeAreaProvider: N, useSafeAreaInsets: O }));
mock.module("../src/lib/haptics", () => ({ haptic: {} }));
mock.module("../src/lib/prefetch", () => ({ prefetchThreads: () => N }));
mock.module("../src/lib/useToday", () => ({ useToday: N }));
mock.module("../src/lib/useDensity", () => ({ useDensity: () => 2 }));
mock.module("../src/lib/ui", () => ({ useUi: (f: (s: object) => unknown) => f({ view: "inbox", query: "" }) }));
mock.module("../src/lib/connection", () => ({ listWaiting: N, useConnection: N, WAIT_SAID_MS: 3000 }));
mock.module("../src/lib/session", () => ({ useSession: N }));
const row = (i: number) => ({ account_id: "a", thread_id: `t${i}` });
const page = (n: number) => Array.from({ length: n }, (_, i) => row(i));
let data = { pages: [{ threads: page(60) }] };
mock.module("../src/lib/client", () => ({
  api: {}, threadsKey: () => ["threads"], useAccounts: O, useThread: O, useThreads: () => ({ data }), useToast: O,
}));

const { ThreadList } = await import("../src/components/ThreadList");
const { rotorActing } = await import("../src/lib/rowFocus");

type El = { type: (p: unknown) => unknown; props: { children: El } };
function render() {
  slot = 0;
  due.length = 0;
  const out = (ThreadList as unknown as (p: object) => El)({ onOpen: N });
  out.props.children.type(out.props.children.props); // the list inside its provider
  for (const i of due) {
    const e = effects[i];
    if (typeof e.cleanup === "function") e.cleanup();
    e.cleanup = e.run();
  }
}

test("Tern's refresh landing before the focus moves doesn't call the move off", async () => {
  render();
  rotorActing("a:t1");
  data = { pages: [{ threads: page(60).filter((t) => t.thread_id !== "t1") }] }; // archived at once
  render();
  await Bun.sleep(280); // the live event's refresh (250 ms) brings the page back to 60 rows
  data = { pages: [{ threads: [row(0), ...page(61).slice(2)] }] };
  render();
  await Bun.sleep(450);
  expect(focused).toEqual(["a:t2"]);
});

test("an Archive that fails fast and puts the row back leaves VoiceOver on that row, not the next", async () => {
  focused.length = 0;
  data = { pages: [{ threads: page(60) }] };
  render();
  rotorActing("a:t5");
  data = { pages: [{ threads: page(60).filter((t) => t.thread_id !== "t5") }] }; // archived at once
  render();
  await Bun.sleep(100); // Tern refused it: the row is back
  data = { pages: [{ threads: page(60) }] };
  render();
  await Bun.sleep(650);
  expect(focused).toEqual(["a:t5"]);
});

// Today, tapped in the agenda while it already starts on today: the list goes back to its top, as the day grid goes back
// to now. The agenda keeps its list (its key is the first day, unchanged), so it has to scroll itself. It mocks react and
// react-native for the whole process, so it is not a *.test file.
import { expect, mock, test } from "bun:test";
import { join } from "node:path";

const WORK = join(import.meta.dir, "..");
const realReact = await import(`${WORK}/node_modules/react/index.js`);
let slot = 0;
const states: unknown[] = [];
const refs: { current: unknown }[] = [];
const deps: unknown[][] = [];
let effects: (() => void)[] = [];
const hooks = {
  useState: (init: unknown) => {
    const i = slot++;
    if (!(i in states)) states[i] = typeof init === "function" ? (init as () => unknown)() : init;
    return [states[i], (v: unknown) => void (states[i] = v)];
  },
  useRef: (init: unknown) => (refs[slot] ??= { current: init }, refs[slot++]),
  useMemo: (f: () => unknown) => f(),
  useCallback: (f: unknown) => f,
  useDebugValue: () => {},
  useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
  useEffect: (f: () => void, d: unknown[]) => {
    const i = slot++;
    if (!deps[i] || d.some((x, k) => x !== deps[i][k])) effects.push(f);
    deps[i] = d;
  },
};
mock.module("react", () => ({ ...realReact, ...hooks, default: { ...realReact, ...hooks } }));
const Host = (name: string) => Object.assign(() => null, { displayName: name });
const SectionList = Host("SectionList");
mock.module("react-native", () => ({
  PlatformColor: (n: string) => n,
  ActivityIndicator: Host("ActivityIndicator"), Pressable: Host("Pressable"), Text: Host("Text"), View: Host("View"), SectionList,
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 0.5 },
  useWindowDimensions: () => ({ fontScale: 1, width: 390 }),
}));
mock.module("react-native-safe-area-context", () => ({ SafeAreaProvider: Host("SafeAreaProvider"), useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
mock.module("expo-symbols", () => ({ SymbolView: Host("SymbolView") }));

const { Agenda } = await import(`${WORK}/src/components/Calendar/Agenda.tsx`);
const { useCal } = await import(`${WORK}/src/lib/calendar.ts`);

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const now = Date.now();
const today = new Date(now).setHours(0, 0, 0, 0);
function draw() {
  slot = 0;
  effects = [];
  const tree = Agenda({ from: today, to: today + 21 * 86400_000, events: [], cals: new Map(), accounts: [], now, loading: false, onEvent() {}, onEndReached() {}, onDay() {} }) as El;
  effects.forEach((f) => f());
  return tree;
}

test("Today on today scrolls the agenda back to its top", () => {
  const scrolled: unknown[] = [];
  const tree = draw();
  expect(tree.type).toBe(SectionList);
  // the list, scrolled down through the weeks
  (tree.props.ref as { current: unknown }).current = { scrollToLocation: (p: unknown) => void scrolled.push(p) };
  draw();
  expect(scrolled).toEqual([]);
  // Today, on today: the first day stays, so the same list
  useCal.getState().revealAt(Date.now());
  expect(useCal.getState().anchor).toBe(today);
  draw();
  expect(scrolled).toEqual([{ sectionIndex: 0, itemIndex: 0, viewPosition: 0, animated: true }]);
  // drawn again with nothing new asked, it stays where you scroll it
  draw();
  expect(scrolled.length).toBe(1);
});

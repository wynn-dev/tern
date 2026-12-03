// useToday's store: every list row and reader message reads the day from it, so it keeps one timer and one AppState
// listener however many read it, and tells them all when the phone comes back on another day. It mocks react and
// react-native for the whole process, so it is not a *.test file.
import { afterAll, expect, mock, setSystemTime, test } from "bun:test";
import { join } from "node:path";

const WORK = join(import.meta.dir, "..");
const realReact = await import(`${WORK}/node_modules/react/index.js`);
let store: { subscribe: (l: () => void) => () => void; get: () => number } | null = null;
const hooks = {
  useSyncExternalStore: (subscribe: (l: () => void) => () => void, get: () => number) => ((store = { subscribe, get }), get()),
};
mock.module("react", () => ({ ...realReact, ...hooks, default: { ...realReact, ...hooks } }));
const handlers: ((s: string) => void)[] = [];
let removed = 0;
mock.module("react-native", () => ({
  AppState: {
    addEventListener: (_: string, h: (s: string) => void) => (handlers.push(h), { remove: () => void removed++ }),
  },
}));

afterAll(() => void setSystemTime());

test("one listener for every reader; back on another day, they all hear of it", async () => {
  setSystemTime(new Date(2026, 11, 3, 23, 50));
  const { useToday } = await import(`${WORK}/src/lib/useToday.ts`);
  const before = useToday();
  expect(before).toBe(new Date(2026, 11, 3).getTime());

  const heard = [0, 0];
  const offs = [store!.subscribe(() => heard[0]++), store!.subscribe(() => heard[1]++)];
  expect(handlers.length).toBe(1);

  // back from the background the same day: nothing to draw again
  handlers[0]("active");
  expect(heard).toEqual([0, 0]);

  // the next morning
  setSystemTime(new Date(2026, 11, 4, 8, 0));
  handlers[0]("background");
  expect(heard).toEqual([0, 0]);
  handlers[0]("active");
  expect(heard).toEqual([1, 1]);
  expect(store!.get()).toBe(new Date(2026, 11, 4).getTime());

  // the listener goes with the last reader
  offs[0]();
  expect(removed).toBe(0);
  offs[1]();
  expect(removed).toBe(1);
});

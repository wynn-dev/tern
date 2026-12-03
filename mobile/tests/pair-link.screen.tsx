// A tern://pair link from a Tern with Tailscale carries several url= params, which expo-router hands over as a
// new array on every render. The Pair screen must still ask "Pair with this Tern?" once per link, not on every
// re-render (a tap, a keystroke, the pairing starting). This renders Pair with a hand-rolled hook runner and
// expo-router's real useLocalSearchParams over the link the server makes.
// It mocks react and react-native for the whole process, so it is not a *.test file: `bun run test` runs it in a
// process of its own, and the repo's root `bun test` (which has no app node_modules) leaves it alone.
import { afterAll, expect, mock, test } from "bun:test";
import { join } from "node:path";

// the app folder (mobile/), wherever the test runs from
const WORK = join(import.meta.dir, "..");
const { pairingLink } = await import(`${WORK}/../src/server/devices.ts`);

const link = pairingLink(["http://mymac.tailnet.ts.net:7420", "http://100.64.1.2:7420", "http://192.168.1.5:7420"], "ABCD2345");
const { parseQueryParams } = require(`${WORK}/node_modules/expo-router/build/fork/getStateFromPath-forks.js`);
const rawRouteParams = parseQueryParams(link.replace(/^tern:\/\//, "/"), { params: {} });

let slot = 0;
const states: unknown[] = [];
const refs: { current: unknown }[] = [];
const effects: { deps?: unknown[]; cleanup?: void | (() => void) }[] = [];
const queued: (() => void)[] = [];
let localParamsCtx: unknown = null;
// what the screen was opened with: the link, or (Pair opened as the app's own screen) nothing
let routeParams: unknown = rawRouteParams;

const realReact = await import(`${WORK}/node_modules/react/index.js`);
const hooks = {
  use: (ctx: unknown) => (ctx === localParamsCtx ? routeParams : undefined),
  useState: (init: unknown) => {
    const i = slot++;
    if (!(i in states)) states[i] = typeof init === "function" ? (init as () => unknown)() : init;
    const set = (v: unknown) => {
      states[i] = typeof v === "function" ? (v as (p: unknown) => unknown)(states[i]) : v;
    };
    return [states[i], set];
  },
  useRef: (v: unknown) => (refs[slot++] ??= { current: v }),
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
    const i = slot++;
    const prev = effects[i];
    if (prev && deps && prev.deps && deps.every((d, k) => Object.is(d, prev.deps![k]))) return;
    queued.push(() => {
      if (typeof prev?.cleanup === "function") prev.cleanup();
      effects[i] = { deps, cleanup: fn() };
    });
  },
  useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
  useCallback: (f: unknown) => f,
  useDebugValue: () => {},
};
mock.module("react", () => ({ ...realReact, ...hooks, default: { ...realReact, ...hooks } }));
mock.module(`${WORK}/node_modules/expo-router/build/link/preview/PreviewRouteContext.js`, () => ({
  usePreviewInfo: () => ({ params: undefined }),
}));
const RouteMod = require(`${WORK}/node_modules/expo-router/build/Route.js`);
localParamsCtx = RouteMod.LocalRouteParamsContext;
const { useLocalSearchParams } = require(`${WORK}/node_modules/expo-router/build/hooks/useLocalSearchParams.js`);

const alerts: { title: string; buttons: { text: string; onPress?: () => void }[] }[] = [];
mock.module("expo-router", () => ({ useLocalSearchParams }));
mock.module("expo-camera", () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: false, canAskAgain: true }, () => {}] }));
// the mark's image, as Metro hands it over: an asset id
mock.module(`${WORK}/assets/icon.png`, () => ({ default: 1 }));
mock.module("expo-device", () => ({ deviceName: "Test iPhone", modelName: "iPhone" }));
mock.module("expo-glass-effect", () => ({ GlassView: () => null, isLiquidGlassAvailable: () => false }));
mock.module("expo-haptics", () => ({ notificationAsync: async () => {}, impactAsync: async () => {}, NotificationFeedbackType: { Success: 0, Error: 1 }, ImpactFeedbackStyle: { Medium: 1 } }));
mock.module("expo-symbols", () => ({ SymbolView: () => null }));
mock.module("expo-secure-store", () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0, getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
mock.module("expo-updates", () => ({ isEnabled: false }));
mock.module("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0 }) }));
mock.module("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: () => {} },
  ActivityIndicator: () => null,
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Alert: { alert: (title: string, _msg: string, buttons: { text: string; onPress?: () => void }[]) => alerts.push({ title, buttons }) },
  Image: () => null,
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  KeyboardAvoidingView: ({ children }: { children: unknown }) => children,
  Linking: { openSettings: async () => {} },
  PlatformColor: (n: string) => n,
  Pressable: (props: Record<string, unknown>) => ({ type: "Pressable", props }),
  ScrollView: ({ children }: { children: unknown }) => children,
  StyleSheet: { create: (s: unknown) => s, absoluteFill: {}, hairlineWidth: 0.5 },
  Text: () => null,
  TextInput: () => null,
  useWindowDimensions: () => ({ width: 466, height: 678 }),
  View: () => null,
}));
// pairing starts and stays in flight; the real fetch comes back after, for the other test files
const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
});

test("opening Pair from a multi-address tern://pair link asks once", async () => {
  globalThis.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
  const { default: Pair } = await import(`${WORK}/src/app/pair.tsx`);
  const render = () => {
    slot = 0;
    Pair();
    queued.splice(0).forEach((f) => f());
  };
  render();
  expect(alerts.length).toBe(1);
  expect(alerts[0].title).toBe("Pair with this Tern?");
  alerts[0].buttons.find((b) => b.text === "Pair")!.onPress!();
  render();
  render();
  expect(alerts.length).toBe(1);
});

test("what went wrong goes once the link or the code is changed", async () => {
  const { default: Pair } = await import(`${WORK}/src/app/pair.tsx`);
  const { TextInput } = await import("react-native");
  type El = { type?: unknown; props?: Record<string, unknown> };
  const all = (n: unknown, out: El[] = []): El[] => {
    if (Array.isArray(n)) n.forEach((c) => all(c, out));
    else if (n && typeof n === "object" && "props" in n) {
      out.push(n as El);
      all((n as El).props?.children, out);
    }
    return out;
  };
  const render = () => {
    slot = 0;
    const tree = Pair();
    queued.splice(0).forEach((f) => f());
    return all(tree);
  };
  const said = (els: El[]) => els.some((e) => typeof e.props?.children === "string" && e.props.children.startsWith("Paste the pairing link"));
  const field = (els: El[], label: string) => els.find((e) => e.type === TextInput && e.props?.accessibilityLabel === label)!.props!;
  let els = render();
  (field(els, "Pairing link or server address").onChangeText as (t: string) => void)("");
  els = render();
  (field(els, "Pairing code").onSubmitEditing as () => void)();
  els = render();
  expect(said(els)).toBe(true);
  (field(els, "Pairing link or server address").onChangeText as (t: string) => void)("my");
  expect(said(render())).toBe(false);
  // the code field too
  (field(els, "Pairing link or server address").onChangeText as (t: string) => void)("");
  (field(render(), "Pairing code").onSubmitEditing as () => void)();
  els = render();
  expect(said(els)).toBe(true);
  (field(els, "Pairing code").onChangeText as (t: string) => void)("A");
  expect(said(render())).toBe(false);
});

test("pairing again with the last Tern takes only the code, and tries every address it offered", async () => {
  const asked: string[] = [];
  globalThis.fetch = ((url: string) => {
    asked.push(String(url));
    return new Promise(() => {});
  }) as unknown as typeof fetch;
  const { useSession } = await import(`${WORK}/src/lib/session.ts`);
  useSession.setState({ last: ["http://mymac.tailnet.ts.net:7420", "http://100.64.1.2:7420"] });
  // a fresh screen, opened as the app's own (the pairing ended), not from a link
  routeParams = {};
  states.length = refs.length = effects.length = 0;
  const { default: Pair } = await import(`${WORK}/src/app/pair.tsx`);
  const { TextInput } = await import("react-native");
  type El = { type?: unknown; props?: Record<string, unknown> };
  const all = (n: unknown, out: El[] = []): El[] => {
    if (Array.isArray(n)) n.forEach((c) => all(c, out));
    else if (n && typeof n === "object" && "props" in n) {
      out.push(n as El);
      all((n as El).props?.children, out);
    }
    return out;
  };
  const render = () => {
    slot = 0;
    const tree = Pair();
    queued.splice(0).forEach((f) => f());
    return all(tree);
  };
  const field = (els: El[], label: string) => els.find((e) => e.type === TextInput && e.props?.accessibilityLabel === label)!.props!;
  let els = render();
  expect(field(els, "Pairing link or server address").value).toBe("mymac.tailnet.ts.net:7420");
  // with an address there, the code isn't "not needed"
  expect(field(els, "Pairing code").placeholder).toBe("Code");
  (field(els, "Pairing code").onChangeText as (t: string) => void)("k7px 2m9q");
  els = render();
  // pairing stays in flight: the addresses asked are what matters
  void (field(els, "Pairing code").onSubmitEditing as () => Promise<void>)();
  await new Promise((r) => setTimeout(r, 0));
  expect(asked).toEqual(["http://mymac.tailnet.ts.net:7420/api/session", "http://100.64.1.2:7420/api/session"]);
});

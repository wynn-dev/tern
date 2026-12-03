// A mail scaled to fit, opened at its own size (the full-size sheet): its page must run the measuring script, which
// lifts a written mail's near-black colours in dark mode and paints a designed mail's page colour edge to edge
// (`data-full`). react-native-webview only injects `injectedJavaScript` when the WebView has an `onMessage`
// (apple/RNCWebViewImpl.m: `if(_messagingEnabled){ ... addUserScript:self.atEndScript }`), so the sheet's WebView
// needs one. It mocks react and react-native for the whole process, so it is not a *.test file.
import { expect, mock, test } from "bun:test";
import { join } from "node:path";

const WORK = join(import.meta.dir, "..");
const realReact = await import(`${WORK}/node_modules/react/index.js`);
let slot = 0;
const states: unknown[] = [];
const hooks = {
  useState: (init: unknown) => {
    const i = slot++;
    if (!(i in states)) states[i] = typeof init === "function" ? (init as () => unknown)() : init;
    return [states[i], (v: unknown) => void (states[i] = typeof v === "function" ? (v as (p: unknown) => unknown)(states[i]) : v)];
  },
  useMemo: (f: () => unknown) => f(),
  // effects don't run here: the page the reader wants is already the first one it draws
  useEffect: () => {},
};
mock.module("react", () => ({ ...realReact, ...hooks, default: { ...realReact, ...hooks } }));
const Host = (name: string) => Object.assign(() => null, { displayName: name });
mock.module("react-native", () => ({
  PlatformColor: (n: string) => n,
  Linking: { openURL: async () => {} },
  ActivityIndicator: Host("ActivityIndicator"), Modal: Host("Modal"), Pressable: Host("Pressable"), Text: Host("Text"), View: Host("View"),
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 0.5 },
  useColorScheme: () => "dark",
  useWindowDimensions: () => ({ fontScale: 1, width: 390 }),
}));
const WebView = Host("WebView");
mock.module("react-native-webview", () => ({ WebView }));
// the placeholder's pulse: never drawn here (a component's body runs only when this test calls it)
mock.module("react-native-reanimated", () => ({ default: { View: Host("Animated.View") }, cancelAnimation: () => {}, Easing: { inOut: () => {}, ease: 0 }, useAnimatedStyle: () => ({}), useReducedMotion: () => false, useSharedValue: (v: unknown) => ({ value: v }), withRepeat: () => 0, withTiming: () => 0 }));
mock.module("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ left: 0, right: 0, top: 0, bottom: 0 }) }));
mock.module("expo-router", () => ({ router: { push: () => {} } }));
mock.module("expo-symbols", () => ({ SymbolView: Host("SymbolView") }));
mock.module("expo-web-browser", () => ({ openBrowserAsync: async () => {} }));

const { MailBody } = await import(`${WORK}/src/components/MailBody.tsx`);

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
function find(node: unknown, pred: (e: El) => boolean): El[] {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((n) => find(n, pred));
  const e = node as El;
  return [...(pred(e) ? [e] : []), ...find(e.props?.children, pred)];
}
const render = (props: Record<string, unknown>) => {
  slot = 0;
  return MailBody(props);
};

test("the full-size page runs the measuring script, as the reader's does", () => {
  // a written mail wider than the folded screen, its text near-black: scaled to fit, then pinched open
  const props = { id: "m1", html: '<div style="width:900px"><font color="#111111">Your receipt</font></div>', text: "Your receipt", title: "Receipt" };
  // the page draws out of sight, reports its height and goes on screen; a pinch on it opens the sheet
  const drawing = find(render(props), (e) => e.type === WebView)[0];
  expect(typeof drawing.props.onMessage).toBe("function");
  (drawing.props.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ height: 300, zoom: 0.43 }) } });
  const reader = find(render(props), (e) => e.type === WebView)[0];
  (reader.props.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ pinch: true }) } });
  const sheet = find(render(props), (e) => typeof e.type === "function" && (e.type as { name?: string }).name === "FullSize")[0];
  expect(sheet).toBeDefined();
  slot = 100;
  const page = find((sheet.type as (p: unknown) => unknown)(sheet.props), (e) => e.type === WebView)[0];
  expect(String((page.props.source as { html: string }).html)).toContain("data-dark");
  expect(page.props.injectedJavaScript).toBeDefined();
  // without an onMessage, iOS never injects it: the near-black text stays near-black on the dark sheet
  expect(typeof page.props.onMessage).toBe("function");
});

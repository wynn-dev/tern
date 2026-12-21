import { expect, mock, test } from "bun:test";

const root = `${import.meta.dir}/../src`;
const insights = `${root}/money/insights`;
const react = await import(`${import.meta.dir}/../node_modules/react/index.js`);
const hooks = {
  useState: (value: unknown) => [value, () => {}],
  useCallback: (callback: unknown) => callback,
  useMemo: (compute: () => unknown) => compute(),
  useRef: (current: unknown) => ({ current }),
};
mock.module("react", () => ({ ...react, ...hooks, default: { ...react, ...hooks } }));
mock.module("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  View: "View", Pressable: "Pressable", Text: "Text", ScrollView: "ScrollView",
}));
type Pan = { activeOffsetX: number[]; failOffsetY: number[]; onActivate(e: { x: number }): void; onUpdate(e: { x: number }): void; onDeactivate(): void };
mock.module("react-native-gesture-handler", () => ({ GestureDetector: "GestureDetector", usePanGesture: (config: Pan) => config }));
mock.module("react-native-svg", () => ({ default: "Svg", Circle: "Circle", Line: "Line", Path: "Path", Rect: "Rect", Text: "SvgText", G: "G" }));
mock.module(`${root}/money/design.tsx`, () => ({ support: "#5B5B62" }));
mock.module(`${root}/components/theme.ts`, () => ({ C: {} }));
mock.module(`${root}/lib/haptics.ts`, () => ({ haptic: { select() {} } }));
mock.module(`${insights}/ui.tsx`, () => ({ useThemeInk: () => ({}) }));
const { DivergingBarsChart, GroupedColumnsChart, NetWorthTrendChart } = await import(`${insights}/charts.tsx`);

type Element = { type: string | ((props: any) => Element); props: Record<string, any> };
const months = Array.from({ length: 3 }, (_, i) => ({ month: `2026-${String(i + 10)}`, income: 200, expenses: 80, net: 120 }));
const points = months.map(row => ({ date: `${row.month}-01`, value: row.net }));
const charts = [GroupedColumnsChart, DivergingBarsChart, NetWorthTrendChart] as ((props: object) => Element)[];
const draw = (Chart: (props: object) => Element, activeIndex: number | null, onActiveIndexChange = (_: number | null) => {}) =>
  Chart({ months, points, currency: "GBP", activeIndex, onActiveIndexChange });

test("a chart handed a pick past its end reads its last point instead of crashing", () => {
  for (const Chart of charts) {
    expect(draw(Chart, 10).props.accessibilityValue.text).toBe(draw(Chart, 2).props.accessibilityValue.text);
  }
});

test("a sideways drag is a native pan around the chart, so iOS's swipe-from-anywhere Back doesn't take it first", () => {
  for (const Chart of charts) {
    const picks: (number | null)[] = [];
    const area = draw(Chart, null, index => picks.push(index));
    const detector = (area.type as (props: object) => Element)(area.props);
    expect(detector.type).toBe("GestureDetector");
    const pan = detector.props.gesture as Pan;
    expect(pan.activeOffsetX).toEqual([-6, 6]);
    expect(pan.failOffsetY).toEqual([-10, 10]);
    const press = (detector.props.children as Element).props.children as Element;
    expect(press.type).toBe("Pressable");
    expect(typeof press.props.onPress).toBe("function");
    pan.onActivate({ x: 0 });
    pan.onUpdate({ x: 10_000 });
    expect(picks).toEqual([0, 2]);
  }
});

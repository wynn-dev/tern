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
const responder = { onMoveShouldSetResponder: () => true, onResponderMove: () => {} };
mock.module("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} }, PanResponder: { create: () => ({ panHandlers: responder }) },
  View: "View", Pressable: "Pressable", Text: "Text", ScrollView: "ScrollView",
}));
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
const draw = (Chart: (props: object) => Element, activeIndex: number | null) =>
  Chart({ months, points, currency: "GBP", activeIndex, onActiveIndexChange() {} });

test("a chart handed a pick past its end reads its last point instead of crashing", () => {
  for (const Chart of charts) {
    expect(draw(Chart, 10).props.accessibilityValue.text).toBe(draw(Chart, 2).props.accessibilityValue.text);
  }
});

test("dragging reaches the chart: the drag handlers sit around the Pressable, not on it", () => {
  for (const Chart of charts) {
    const area = draw(Chart, null);
    const wrapper = (area.type as (props: object) => Element)(area.props);
    expect(wrapper.type).toBe("View");
    expect(wrapper.props.onMoveShouldSetResponder).toBe(responder.onMoveShouldSetResponder);
    const press = wrapper.props.children as Element;
    expect(press.type).toBe("Pressable");
    expect(press.props.onMoveShouldSetResponder).toBeUndefined();
    expect(typeof press.props.onPress).toBe("function");
  }
});

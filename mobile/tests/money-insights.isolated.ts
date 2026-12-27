import { beforeEach, expect, mock, test } from "bun:test";

const root = `${import.meta.dir}/../src`;
const insights = `${root}/money/insights`;
const react = await import(`${import.meta.dir}/../node_modules/react/index.js`);
let state: unknown[];
let slot = 0;
const hooks = {
  useState(initial: unknown) {
    const index = slot++;
    if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
    const values = state;
    return [values[index], (next: unknown) => { values[index] = typeof next === "function" ? next(values[index]) : next; }];
  },
  useEffect: (run: () => void) => run(),
  useMemo: (compute: () => unknown) => compute(),
  useCallback: (callback: unknown) => callback,
  // a ref lives as long as the component, as in React, so a guard held in one survives a render
  useRef: (current: unknown): { current: unknown } => hooks.useState({ current })[0] as { current: unknown },
};
mock.module("react", () => ({ ...react, ...hooks, default: { ...react, ...hooks } }));
const alerts: unknown[][] = [];
mock.module("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles }, Platform: { OS: "ios" }, useColorScheme: () => "light",
  ActionSheetIOS: { showActionSheetWithOptions: ({ options }: { options: string[] }, pick: (index: number) => void) => pick(options.indexOf("Delete Group")) },
  Pressable: "Pressable", View: "View", Text: "Text", Switch: "Switch", TextInput: "TextInput", ActivityIndicator: "Spinner", ScrollView: "ScrollView", FlatList: "FlatList", Alert: { alert: (...args: unknown[]) => alerts.push(args) }, PixelRatio: { getFontScale: () => 1 }, useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1, scale: 3 }),
}));
mock.module("@react-native-community/datetimepicker", () => ({ default: "DatePicker" }));
mock.module("@react-native-segmented-control/segmented-control", () => ({ default: "Segments" }));
mock.module("expo-symbols", () => ({ SymbolView: "SymbolView" }));
const infinite = mock((_options: { queryKey: string[]; getNextPageParam: (last: { next: number | null }) => number | undefined }) => ({}));
mock.module("@tanstack/react-query", () => ({ useQueryClient: () => ({}), useInfiniteQuery: infinite }));
mock.module(`${root}/components/theme.ts`, () => ({ C: {}, BAR_TEXT_MAX: 1, GROUP_RADIUS: 10 }));
mock.module(`${root}/lib/useSizeClass.ts`, () => ({ useSizeClass: () => ({ sizeClass: "compact" }) }));
mock.module(`${root}/lib/haptics.ts`, () => ({ haptic: { select() {} } }));
mock.module(`${insights}/charts.tsx`, () => ({
  NetWorthSparkline: "Sparkline", SpendingPaceChart: "Pace", HistoryBarsChart: "History", RenewalStripChart: "Renewal",
  ComparisonBars: "Bars", DivergingBarsChart: "Diverging", GroupedColumnsChart: "Columns", NetWorthTrendChart: "Trend",
}));
const go = mock(() => {});
const discard = mock(() => {});
const editEntry = mock(() => {});
const api = mock(async (path: string) => ({ total: path.includes("categoryId=2") ? 1 : 0 }));
let bar: { title?: string; items?: (string | { key: string; onPress?: () => void })[] } = {};
const money = { settings: { currency: "GBP" }, owner: true, go, editEntry, api, notify() {}, active: () => true };
const data = new Map<string, unknown>();
mock.module(`${root}/money/native.tsx`, () => ({
  useMoney: () => money, useRead: (path: string) => ({ data: data.get(path) }), useDirty() {}, discard,
  useBar: (next: typeof bar) => { bar = next; },
  Page: "Page", Group: "Group", Row: "Row", Sheet: "Sheet", Field: "Field", IconButton: "IconButton", Button: "Button",
}));
mock.module(`${root}/money/design.tsx`, () => ({
  AmountField: "AmountField", Figure: "Figure", InlineAction: "InlineAction", Item: "Item", List: "List", SectionTitle: "SectionTitle", Share: "Share", TextAction: "TextAction",
  Note: "Note", tone: {}, type: {}, MARGIN: 20, support: "#5B5B62", ContextMenu: "ContextMenu", DayHeader: "DayHeader",
  EntryMark: "EntryMark", AccountName: "AccountName",
}));
mock.module(`${root}/money/category.tsx`, () => ({ CategorySheet: "CategorySheet" }));
function barAction(key: string) {
  const item = bar.items?.find(entry => typeof entry !== "string" && entry.key === key);
  if (!item || typeof item === "string") throw new Error(`Missing bar item ${key}`);
  return item;
}
const { HomeScreen } = await import(`${insights}/Home.tsx`);
const { BudgetScreen } = await import(`${insights}/Budget.tsx`);
const { SubscriptionsScreen } = await import(`${insights}/Subscriptions.tsx`);
const { ReportScreen } = await import(`${insights}/Reports.tsx`);
const { ActivityScreen } = await import(`${insights}/Activity.tsx`);
const { reportApiQuery, reportQuery } = await import(`${insights}/logic.ts`);

type Element = { type: string | ((props: any) => Element); props: Record<string, any> };
function nodes(tree: unknown): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!react.isValidElement(tree)) return [];
  const element = tree as Element;
  return [element, ...nodes(element.props.children)];
}
function find(tree: Element, name: string, title?: string) {
  const found = nodes(tree).find(({ type, props }) => (typeof type === "string" ? type : type.name) === name && (!title || props.title === title));
  if (!found) throw new Error(`Missing ${name} ${title ?? ""}`);
  return found;
}
function render(component: Element["type"], props: Record<string, unknown>) {
  const values: unknown[] = [];
  return () => {
    state = values;
    slot = 0;
    if (typeof component !== "function") throw new Error("Expected a component");
    return component(props);
  };
}
function child(element: Element) { return render(element.type, element.props); }

beforeEach(() => {
  data.clear(); alerts.length = 0; go.mockClear(); discard.mockClear(); api.mockClear(); money.owner = true;
  const category = { name: "Food", budgeted: 1000, activity: 0, available: 1000 };
  data.set("/budget/2026-03", { ...category, toBudget: 0, groups: [
    { ...category, id: 1, name: "Bills", categories: [{ ...category, id: 1 }, { ...category, id: 2, hidden: true }] },
    { ...category, id: 2, categories: [{ ...category, id: 3 }] },
  ] });
});

test("Home add requires an open account and restricted attention has no live retry", () => {
  const home = render(HomeScreen, {});
  for (const accounts of [[], [{ closed: true }]]) {
    data.set("/accounts", accounts);
    home();
    barAction("add").onPress!();
    expect(go).toHaveBeenLastCalledWith("/accounts?add=choose");
  }
  data.set("/accounts", [{ closed: false }]);
  home();
  barAction("add").onPress!();
  expect(editEntry).toHaveBeenLastCalledWith({});
  money.owner = false;
  data.set("/attention", { items: [{ id: "ibkr", text: "Failed", who: "person", action: { label: "Retry", post: "/api/connections/ibkr/pull" } }] });
  const brief = child(find(home(), "FinancialBrief"));
  const needs = child(find(brief(), "NeedsYouBlock"));
  const row = find(needs(), "Item", "Failed");
  expect(row.props.onPress).toBeUndefined();
  expect(row.props.subtitle).toContain("computer");
});

test("Home lists the newest entries without a category and a tap sorts one there", () => {
  const entry = (id: number) => ({ id, accountId: 1, accountName: "Current", date: "2026-12-20", amount: -8600, payeeName: "Ticketmaster", categoryId: null });
  data.set("/accounts", [{ id: 1, currency: "GBP", closed: false }]);
  data.set("/transactions?uncategorized=true&limit=3", { total: 12, items: [entry(1), entry(2), entry(3)] });
  const needs = child(find(child(find(render(HomeScreen, {})(), "FinancialBrief"))(), "NeedsYouBlock"));
  const rows = nodes(needs()).filter(node => node.type === "Item");
  expect(rows.map(node => node.props.title)).toEqual(["Ticketmaster", "Ticketmaster", "Ticketmaster", "All 12 transactions to categorize"]);
  rows[1].props.onPress();
  expect(go).not.toHaveBeenCalled();
  expect(find(needs(), "CategorySheet").props.row.id).toBe(2);
});

test("identical bank failures each have a named Retry for the right link", async () => {
  const links = ["North Bank", "South Bank"].map((bank, index) => ({
    id: index + 1, bank, state: "active", daysLeft: 30, lastError: "Timed out",
  }));
  data.set("/accounts", [{ closed: false }]);
  data.set("/connections/enable-banking", { links });
  data.set("/attention", { items: links.map(({ id }) => ({
    id: `bank:${id}`, text: "Bank sync failed: timed out", who: "person",
    action: { label: "Retry", post: `/api/connections/enable-banking/links/${id}/sync` },
  })) });
  const home = render(HomeScreen, {});
  const brief = child(find(home(), "FinancialBrief"));
  const needs = child(find(brief(), "NeedsYouBlock"));
  const retries = nodes(needs()).filter(node => node.type === "Item" && node.props.trailing?.props.children === "Retry");
  expect(retries.map(node => node.props.title)).toEqual(links.map(link => link.bank));
  for (const retry of retries) await retry.props.onPress();
  expect(api.mock.calls.map(([path]) => path)).toEqual(links.map(link => `/connections/enable-banking/links/${link.id}/sync`));
});

test("Custom opens on the report dates without navigating until Apply", () => {
  data.set("/reports/net-worth", { from: "2026-03-01", to: "2026-03-20" });
  const reports = render(ReportScreen, { reportId: "net-worth", search: {} });
  reports();
  barAction("range").onPress!();
  const dates = child(find(reports(), "DateRangeSheet"));
  nodes(dates()).find(node => node.type === "Pressable" && nodes(node).some(item => item.props.children === "Custom"))!.props.onPress();
  expect(go).not.toHaveBeenCalled();
  find(dates(), "DatePicker").props.onValueChange(null, new Date(2026, 2, 8));
  find(dates(), "Button", "Apply Custom Range").props.onPress();
  expect(go).toHaveBeenCalledWith("/reports/net-worth?range=custom&from=2026-03-08&to=2026-03-20", { replace: true });
});

test("past balances stay unavailable instead of using the live account when closing FX is missing", () => {
  data.set("/accounts", [{ id: 1, currency: "USD", balance: 90000 }]);
  data.set("/reports/net-worth", { from: "2026-03-01", to: "2026-03-20", missingRates: true, leftOut: ["Cash"],
    points: [{ date: "2026-03-20", netWorth: 0 }], accounts: [{ id: 1, name: "Cash", group: "cash", change: null, end: null }] });
  const reports = render(ReportScreen, { reportId: "net-worth", search: {} });
  const view = child(find(reports(), "NetWorthView"))();
  expect(find(view, "Item", "Cash").props.value).toBe("—");
  expect(nodes(view).some(node => node.props.children === "Missing FX rates")).toBe(true);
});

test("Activity keeps page requests separate by filter and stops at the last cursor", () => {
  const page = (source: string) => {
    render(ActivityScreen, { search: { source }, refreshToken: 0 })();
    return infinite.mock.calls.at(-1)![0];
  };
  const first = page("person");
  expect(first.queryKey).not.toEqual(page("mcp:").queryKey);
  expect(first.getNextPageParam({ next: 2 })).toBe(2);
  expect(first.getNextPageParam({ next: null })).toBeUndefined();
});

test("folded Hide guards edits, and Move, Edit and Delete wait for dismissal before opening their own pickers", async () => {
  for (const [action, editor, field] of [["onMove", "MoveBudgetSheet", "From"], ["onMove", "MoveBudgetSheet", "To"],
    ["onEdit", "CategoryEditorSheet", "Group"], ["onDelete", "DeleteCategorySheet", "Move transactions to"]]) {
    const budget = render(BudgetScreen, { month: "2026-03", search: { categoryId: 1 } });
    const inspector = () => find(budget(), "CategoryInspectorBody").props;
    inspector().onPlanInputChange("20");
    inspector().onToggleHidden();
    expect(discard).toHaveBeenCalled();
    expect(inspector().planInput).toBe("20");
    expect(api.mock.calls.some(([path]) => path.startsWith("/categories/"))).toBe(false);
    inspector().onPlanInputChange("10");
    inspector()[action]();
    expect(find(budget(), "Sheet").props.visible).toBe(false);
    expect(nodes(budget()).some(node => typeof node.type === "function" && node.type.name === editor)).toBe(false);
    find(budget(), "Sheet").props.onDismiss();
    const sheet = child(find(budget(), editor));
    if (action === "onDelete") {
      api.mockResolvedValueOnce({ total: 1 });
      sheet();
      await Promise.resolve();
    }
    find(sheet(), "Row", field).props.onPress();
    expect(find(find(sheet(), "Sheet"), "ChoiceSheet")).toBeDefined();
  }
});

test("folded Budget keeps one menu: the months lead it instead of sitting on the rail", () => {
  const budget = render(BudgetScreen, { month: "2026-03", search: {} });
  budget();
  expect(bar.items?.some(item => typeof item !== "string" && (item.key === "previous" || item.key === "next"))).toBe(false);
  const more = barAction("more") as unknown as { items: { key: string; items?: { key: string; title: string; onPress: () => void }[] }[] };
  const months = more.items[0];
  expect(months.key).toBe("months");
  expect(months.items!.map(item => item.key)).toEqual(["previous", "next"]);
  months.items![1].onPress();
  expect(go).toHaveBeenCalled();
});

test("Move Budget warns only once someone picks the same place at both ends", () => {
  const budget = render(BudgetScreen, { month: "2026-03", search: {} });
  budget();
  const more = barAction("more") as unknown as { items: { key: string; onPress: () => void }[] };
  more.items.find(item => item.key === "move")!.onPress();
  const sheet = child(find(budget(), "MoveBudgetSheet"));
  // fresh from the menu both ends are the unplanned money, which isn't a mistake yet
  expect(find(sheet(), "Row", "From").props.value).toBe(find(sheet(), "Row", "To").props.value);
  expect(find(sheet(), "AmountLead").props.lineTone).toBeUndefined();
  expect(find(sheet(), "AmountLead").props.line).not.toBe("Choose two different places");
  for (const end of ["From", "To"]) {
    find(sheet(), "Row", end).props.onPress();
    find(find(sheet(), "Sheet"), "ChoiceSheet").props.onSelect(["1"]);
  }
  expect(find(sheet(), "AmountLead").props.line).toBe("Choose two different places");
  expect(find(sheet(), "AmountLead").props.lineTone).toBe("warn");
});

test("Move Budget opened with its amount filled in isn't an edit until something changes", () => {
  const category = { name: "Food", budgeted: 1000, activity: -1500, available: -500 };
  data.set("/budget/2026-03", { ...category, toBudget: 0, groups: [{ ...category, id: 1, name: "Bills", categories: [{ ...category, id: 1 }] }] });
  const budget = render(BudgetScreen, { month: "2026-03", search: {} });
  find(budget(), "Item", "1\u00a0category over plan").props.onPress();
  const sheet = child(find(budget(), "MoveBudgetSheet"));
  const moveSheet = () => find(sheet(), "Sheet");
  expect(find(sheet(), "AmountLead").props.value).not.toBe("");
  expect(moveSheet().props.dirty).toBe(false);
  find(sheet(), "AmountLead").props.onChangeText("4");
  expect(moveSheet().props.dirty).toBe(true);
});

test("group deletion counts hidden categories and never moves transactions inside that group", async () => {
  const budget = render(BudgetScreen, { month: "2026-03", search: {} });
  nodes(budget()).find(node => node.type === "Pressable" && node.props.accessibilityLabel === "Bills options")!.props.onPress();
  const deletion = find(budget(), "DeleteCategorySheet");
  expect(deletion.props.categoryIds).toEqual([1, 2]);
  expect(deletion.props.replacementChoices.map(({ id }: { id: number }) => id)).toEqual([3]);
  const sheet = child(deletion);
  sheet();
  await Promise.resolve(); await Promise.resolve();
  expect(find(sheet(), "Row", "Move transactions to")).toBeDefined();
});

test("subscription picker is nested and schedule-only edits and tracking toggles guard changes", () => {
  const today = "2026-05-01";
  data.set("/subscriptions", { today, currency: "GBP", totals: [], subscriptions: [{ id: 1, name: "Gym", active: true,
    amount: 1000, anchor: today, nextRenewal: today, currency: "GBP", cadence: "monthly", charges: [] }] });
  const subscriptions = render(SubscriptionsScreen, { initialOpen: "new" });
  subscriptions();
  const editor = find(subscriptions(), "SubscriptionEditorSheet");
  const create = child(editor);
  find(create(), "AmountLead").props.onCurrencyPress();
  find(find(create(), "Sheet"), "ChoiceSheet").props.onSelect(["USD"]);
  expect(find(create(), "Sheet").props.dirty).toBe(true);
  const schedule = child(editor);
  find(schedule(), "Segments").props.onChange({ nativeEvent: { selectedSegmentIndex: 2 } });
  expect(find(schedule(), "Sheet").props.dirty).toBe(true);
  const dates = child(editor);
  find(dates(), "Row", "Next Renewal").props.onPress();
  find(dates(), "DatePicker").props.onValueChange(null, new Date(2026, 4, 3));
  expect(find(dates(), "Sheet").props.dirty).toBe(true);
  const tracked = render(SubscriptionsScreen, { initialOpen: 1 });
  tracked();
  const edit = child(find(tracked(), "SubscriptionEditorSheet"));
  expect(find(edit(), "AmountLead").props.line).toBe("£120.00 a year");
  find(edit(), "AmountLead").props.top.props.onChangeText("Edited");
  find(edit(), "Button", "Stop Tracking").props.onPress();
  expect(discard).toHaveBeenCalledTimes(1);
  expect(api).not.toHaveBeenCalled();
});

test("a point picked on a longer report is dropped when a cached shorter one shows", () => {
  const path = `/reports/cash-flow${reportApiQuery(reportQuery({}))}`;
  const month = (i: number) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, inflow: 200, outflow: 80, transfers: 0, net: 120, starting: 0, ending: 0 });
  data.set(path, { from: "2026-01-01", to: "2026-12-31", months: Array.from({ length: 12 }, (_, i) => month(i)) });
  const reports = render(ReportScreen, { reportId: "cash-flow", search: {} });
  const view = find(reports(), "CashFlowView");
  const props = { ...view.props };
  const cashFlow = render(view.type, props);
  find(cashFlow(), "Diverging").props.onActiveIndexChange(10);
  expect(find(cashFlow(), "Diverging").props.activeIndex).toBe(10);
  props.report = { from: "2026-10-01", to: "2026-12-31", months: Array.from({ length: 3 }, (_, i) => month(i + 9)) };
  expect(find(cashFlow(), "Diverging").props.activeIndex).toBeNull();
});

test("a spending group opens as a page of its own, keeping the range, and is named in the bar", () => {
  const search = { range: "this-year" as const };
  const groups = [
    { groupId: 4, name: "Everyday", amount: 7500, previous: 0, categories: [{ categoryId: 9, name: "Groceries", amount: 7500, previous: 0 }] },
    { groupId: null, name: "Uncategorized", amount: 2500, previous: 0, categories: [{ categoryId: null, name: "Uncategorized", amount: 2500, previous: 0 }] },
  ];
  const report = { from: "2026-01-01", to: "2026-12-31", previousFrom: "2025-01-01", previousTo: "2025-12-31", months: 12, total: 10000, previousTotal: 0, groups };
  const props = { report, search, accountIds: undefined, currency: "GBP", sortBy: "amount" };
  data.set(`/reports/spending${reportApiQuery(reportQuery(search))}`, report);
  const View = find(render(ReportScreen, { reportId: "spending", search })(), "SpendingView").type;
  find(render(View, props)(), "Bars").props.rows[0].onPress();
  expect(go).toHaveBeenLastCalledWith("/reports/spending?range=this-year&group=4");
  const opened = render(View, { ...props, search: { ...search, group: 4 } })();
  expect(find(opened, "Bars").props.rows.map((row: { label: string }) => row.label)).toEqual(["Groceries"]);
  expect(find(opened, "Lead").props).toMatchObject({ figure: "£75.00", sentence: "75% of all spending" });
  render(ReportScreen, { reportId: "spending", search: { ...search, group: 4 } })();
  expect(bar?.title).toBe("Everyday");
});

test("a new empty group stays on Budget with a way to add its first category", () => {
  const empty = { name: "Travel", budgeted: 0, activity: 0, available: 0 };
  const month = data.get("/budget/2026-03") as { groups: unknown[] };
  data.set("/budget/2026-03", { ...month, groups: [...month.groups, { ...empty, id: 9, categories: [] }] });
  const budget = render(BudgetScreen, { month: "2026-03", search: {} });
  const add = nodes(budget()).find(node => node.type === "TextAction" && node.props.title === "Add Category");
  expect(add).toBeDefined();
  add!.props.onPress();
  expect(find(budget(), "CategoryEditorSheet").props.initialGroupId).toBe(9);
});

test("long-press Stop Tracking that fails says so instead of closing quietly", async () => {
  const today = "2026-05-01";
  data.set("/subscriptions", { today, currency: "GBP", totals: [], subscriptions: [{ id: 1, name: "Gym", active: true,
    amount: 1000, anchor: today, nextRenewal: today, currency: "GBP", cadence: "monthly", charges: [] }] });
  api.mockImplementationOnce(async () => { throw new Error("Tern isn’t reachable"); });
  const subscriptions = render(SubscriptionsScreen, {});
  const menu = find(subscriptions(), "ContextMenu");
  menu.props.actions()[1][0].onSelected();
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  expect(alerts).toEqual([["Couldn’t Finish", "Tern isn’t reachable"]]);
});

test("a large net worth change wraps onto a second line with \"in 90 days\" kept whole", () => {
  data.set("/accounts", [{ closed: false }]);
  const home = render(HomeScreen, {});
  const brief = find(home(), "FinancialBrief");
  const netWorth = { missingRates: false, leftOut: [], accounts: [], points: [{ date: "2026-09-22", netWorth: 2_087_821 }, { date: "2026-12-21", netWorth: 117_016_290 }] };
  const shown = render(brief.type, { data: { ...brief.props.data, netWorth } })();
  const line = nodes(shown).find(node => node.type === "Text" && node.props.children === "+£1,149,284.69 in\u00a090\u00a0days")!;
  expect(line.props.numberOfLines).toBeGreaterThan(1);
});

test("Track on one untracked subscription and then another sends both, and a failure says so", async () => {
  const today = "2026-05-01";
  data.set("/subscriptions", { today, currency: "GBP", totals: [], subscriptions: ["Gym", "Music"].map((name, index) => ({
    id: index + 1, name, active: false, amount: 1000, anchor: today, nextRenewal: today, currency: "GBP", cadence: "monthly", charges: [] })) });
  const view = render(SubscriptionsScreen, {});
  let finish = (_: { total: number }) => {};
  api.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  api.mockImplementationOnce(() => Promise.reject(new Error("Tern isn’t reachable")));
  for (const title of ["Gym", "Music"]) child(find(view(), "Item", title).props.trailing)().props.onPress();
  finish({ total: 0 });
  for (let i = 0; i < 6; i++) await Promise.resolve();
  expect(api.mock.calls.map(([path]) => path)).toEqual(["/subscriptions/1", "/subscriptions/2"]);
  expect(alerts.map(([title]) => title)).toEqual(["Couldn’t Finish"]);
});

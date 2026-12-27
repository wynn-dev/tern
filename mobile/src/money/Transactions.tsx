import { useInfiniteQuery } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Swipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { useAnimatedReaction, useSharedValue, type SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C } from "@/components/theme";
import { fromIsoDay, isoDay } from "@/lib/calendar";
import { haptic } from "@/lib/haptics";
import type { Account, Transaction, TransactionFilter, TransactionPage } from "../../../money/src/shared/types";
import { CategorySheet, useCategories, usePickCategory } from "./category";
import { ChoiceSheet, DateRow, Picker, Search, SwitchRow, useAction, useDebounce } from "./Controls";
import { search, today } from "./data";
import { Entry, PayeePicker, useDeleteEntries } from "./Entry";
import { transactionDay, wordSize } from "./format";
import { Import } from "./Import";
import { checkEntries, dayTotals, filterPeriod, filters, takesCategory, transactionTitle } from "./ledger";
import { AccountName, ContextMenu, DayHeader, EntryMark, Figure, Item, MARGIN, Note, support, TextAction, tone, type, type MenuAction } from "./design";
import { Button, Group, Load, Row, Sheet, useBar, useMoney, usePull, useRead, type BarItem } from "./native";
import { useDraftIds } from "./MoneyHost";
import { useSplit } from "./useSplit";

const scopes = { cash: "Net cash flow", income: "Income", goal: "Goal spending", spending: "Spending", budget: "Budget activity" };

function SwipeActions({ translation, inset, category, edit, erase }: {
  translation: SharedValue<number>; inset: SharedValue<number>; category?(): void; edit(): void; erase(): void;
}) {
  useAnimatedReaction(() => translation.value, offset => { inset.value = Math.max(0, -offset); });
  return <View accessibilityElementsHidden style={styles.swipe}>
    {category && <Pressable style={[styles.edit, { backgroundColor: C.tint }]} accessibilityRole="button" accessibilityLabel="Category" onPress={category}>
      <SymbolView name="tag" size={19} weight="medium" tintColor="white" />
    </Pressable>}
    <Pressable style={styles.edit} accessibilityRole="button" accessibilityLabel="Edit" onPress={edit}>
      <SymbolView name="pencil" size={21} weight="medium" tintColor={C.bg} />
    </Pressable>
    <Pressable style={[styles.edit, { backgroundColor: C.red }]} accessibilityRole="button" accessibilityLabel="Delete" onPress={erase}>
      <SymbolView name="trash" size={19} weight="medium" tintColor="white" />
    </Pressable>
  </View>;
}

function SwipeRow({ children, category, edit, erase }: { children: ReactNode; category?(): void; edit(): void; erase(): void }) {
  const inset = useSharedValue(0);
  return <Swipeable overshootRight={false} childrenContainerStyle={{ backgroundColor: C.bg }}
    renderRightActions={(_, translation, swipe) => <SwipeActions translation={translation} inset={inset}
      category={category && (() => { swipe.close(); category(); })} edit={() => { swipe.close(); edit(); }} erase={() => { swipe.close(); erase(); }} />}>
    <Animated.View style={{ paddingLeft: inset }}>{children}</Animated.View>
  </Swipeable>;
}

export function Transactions() {
  const { path } = useMoney();
  const id = Number(path.split("?")[0].split("/")[2]);
  const accounts = useRead<Account[]>("/accounts");
  if (id) return <Entry id={id} />;
  if (!accounts.data) return <Load error={accounts.error} retry={accounts.refetch} />;
  return <Register accounts={accounts.data} />;
}

/** With an account, its own entries: `lead` is what stands above them, `options` what its menu adds. */
export function Register({ accounts, account, lead, options = [] }: { accounts: Account[]; account?: Account; lead?: ReactNode; options?: BarItem[] }) {
  const { path, api, go, editEntry, owner, format, settings, notify, suspended, active: isActive, refresh, wide } = useMoney();
  const pull = usePull(refresh);
  const count = useMemo(() => new Intl.NumberFormat(settings.locale || "en-GB"), [settings.locale]);
  const { bottom } = useSafeAreaInsets();
  const [filter, setFilter] = useState(() => filters(path));
  const [text, setText] = useState(filter.search ?? "");
  const term = useDebounce(text);
  const [panel, show] = useState<"filter" | "csv" | "category" | "review">();
  const [sorting, sort] = useState<Transaction>();
  const [selection, select] = useState<number[] | null>(null);
  const { selected: detail, open, close: shut } = useSplit(wide);
  const [pinned, pin] = useState(Number(new URLSearchParams(path.split("?")[1]).get("open")) || undefined);
  const waiting = useDraftIds();
  const list = useRef<FlatList<Transaction>>(null);
  const action = useAction();
  const scoped = account?.id ?? filter.accountId;
  const query = { ...filter, accountId: scoped, search: term.trim() };
  const active = !!search({ ...filter, search: "" });
  const page = useInfiniteQuery({ queryKey: ["register", query], enabled: !suspended,
    queryFn: ({ pageParam, signal }) => api<TransactionPage>(`/transactions${search({ ...query, limit: 80, offset: pageParam })}`, undefined, signal),
    initialPageParam: 0, getNextPageParam: (last, _, offset) => last.items.length && offset + last.items.length < last.total ? offset + last.items.length : undefined });
  const match = useRead<TransactionPage>(pinned ? `/transactions${search({ ...query, transactionId: pinned, limit: 1 })}` : null);
  const rows = useMemo(() => page.data?.pages.flatMap(part => part.items) ?? [], [page.data]);
  const reload = async () => {
    const updated = await page.refetch({ throwOnError: true });
    return updated.data?.pages.flatMap(part => part.items) ?? [];
  };
  const remove = useDeleteEntries(reload);
  const followed = useRef(false);
  const linked = match.data?.items.find(row => row.id === pinned);
  useEffect(() => {
    if (followed.current || !pinned || !match.data) return;
    followed.current = true;
    if (linked) open(linked.id);
    else { pin(undefined); notify("This entry is no longer in these results."); }
  }, [pinned, linked, match.data, notify]);
  const summary = page.data?.pages[0];
  const selected = rows.filter(row => selection?.includes(row.id));
  const edit = (row: Transaction) => editEntry({ row, next: rows.slice(rows.findIndex(item => item.id === row.id) + 1).filter(item => item.id !== row.transferId) });
  const currency = (id: number) => accounts.find(item => item.id === id)?.currency;
  const apply = (value: TransactionFilter) => {
    list.current?.scrollToOffset({ offset: 0, animated: false });
    setFilter(value); show(undefined); select(null); shut(); pin(undefined);
  };
  const toggle = (id: number) => select(previous => previous?.includes(id) ? previous.filter(key => key !== id) : [...previous ?? [], id]);
  const review = () => { setText(""); apply({ uncategorized: true, accountId: scoped }); show("review"); };
  const link = () => action.run(async () => {
    const [first, second] = selected;
    if (selected.some(item => item.transferId || item.startingBalance) || first.accountId === second.accountId || first.amount * second.amount >= 0 ||
      (currency(first.accountId) === currency(second.accountId) && first.amount + second.amount !== 0)) {
      throw new Error("Choose two ordinary entries in different accounts. Money out must match money in, unless the currencies differ.");
    }
    const readPair = () => Promise.all(selected.map(row => api<Transaction>(`/transactions/${row.id}`)));
    checkEntries(selected, await readPair());
    const [linked] = await api<Transaction[][]>("/transactions/link", { method: "POST", body: { pairs: [[first.id, second.id]] } });
    select(null);
    notify("Linked as a transfer", async () => {
      checkEntries(linked, await readPair());
      for (const row of selected) await api(`/transactions/${row.id}`, { method: "PATCH", body: {
        ...(row === first && { transferAccountId: null }), payeeId: row.payeeId, categoryId: row.categoryId,
      } });
    });
  });
  const view = (row: Transaction) => selection ? toggle(row.id) : open(row.id);
  const more = () => { if (!page.isFetching && page.hasNextPage) void page.fetchNextPage(); };
  const totals = summary?.sums.map(sum => format(filter.scope && filter.scope !== "income" && filter.scope !== "cash" ? -sum.amount : sum.amount, sum.currency, !filter.scope));
  // an account's own figure stands above the list: the net of all its entries would only say it again
  const restated = !!lead && !active && !text && summary?.sums.length === 1 && summary.sums[0].amount === account?.balance;
  const add = () => accounts.some(item => !item.closed) ? editEntry({ accountId: scoped }) : go("/accounts?add=choose");
  const days = useMemo(() => dayTotals(rows, accounts, !!page.hasNextPage), [rows, accounts, page.hasNextPage]);
  // a wide list (unfolded, nothing open beside it) sets each day's date in a column of its own, as a statement does;
  // folded, the day heads its rows with its net, so names and amounts keep the width
  const [listWidth, setListWidth] = useState(0);
  const statement = listWidth >= 520;
  const { fontScale } = useWindowDimensions();
  // at accessibility text sizes the words take the mark's room, and a long name gets smaller rather than broken in two
  const big = fontScale >= 1.35;
  const nameWidth = big && listWidth ? listWidth - 2 * MARGIN - (statement ? 46 : 0) - (selection ? 34 : 0) : undefined;
  useBar(selection ? {
    title: `${count.format(selected.length)} Selected`,
    items: [
      { key: "all", label: "Select All Loaded", icon: "checklist", onPress: () => select(rows.map(row => row.id)) },
      "space",
      { key: "category", label: "Assign Category", icon: "tag", disabled: !selected.length, onPress: () => show("category") },
      { key: "link", label: "Link as Transfer", icon: "link", hidden: selected.length !== 2, disabled: action.busy, onPress: link },
      { key: "delete", label: "Delete", icon: "trash", disabled: !selected.length, onPress: () => remove(selected, () => select(null)) },
      "space",
      { key: "done", label: "Done", icon: "checkmark", prominent: true, onPress: () => select(null) },
    ],
  } : {
    title: account?.name ?? "Transactions",
    items: [
      { key: "more", label: "Ledger Options", icon: "ellipsis", items: [
        { key: "select", label: "Select Entries", icon: "checkmark.circle", onPress: () => select([]) },
        { key: "review", label: "Categorize Entries", icon: "tag", onPress: review },
        { key: "csv", label: "Import CSV", icon: "square.and.arrow.down", hidden: !owner || account?.type === "investment", onPress: () => show("csv") },
        ...options,
      ] },
      "space",
      { key: "add", label: "Add Transaction", icon: "plus", onPress: add },
    ],
  });
  const scope = filter.scope ? scopes[filter.scope] : filter.uncategorized ? "Uncategorized" : active ? "Filtered" : null;
  return <View style={styles.root}>
    <View style={[styles.register, !!detail && wide && { flex: 1.35 }]} onLayout={event => setListWidth(event.nativeEvent.layout.width)}>
      <FlatList ref={list} data={rows} keyExtractor={row => String(row.id)} initialNumToRender={13} windowSize={7}
        contentContainerStyle={{ paddingBottom: bottom + 32 }} automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
        onEndReached={more} onEndReachedThreshold={0.75} {...pull}
        ListHeaderComponent={<>
          {!selection && !text && lead}
          {!selection && <View style={styles.top}>
            <View style={{ flex: 1 }}><Search value={text} onChange={value => { setText(value); pin(undefined); list.current?.scrollToOffset({ offset: 0, animated: false }); }} hint={wide && detail ? "Search" : "Payee, category or amount"} /></View>
            {/* filters sit with the search they narrow, as Mail's do, and fill in while any is on */}
            <Pressable accessibilityRole="button" accessibilityLabel={active ? "Filters, On" : "Filters"} hitSlop={8} onPress={() => show("filter")}
              style={({ pressed }) => [styles.filter, active && { backgroundColor: C.tint }, pressed && { opacity: 0.5 }]}>
              <SymbolView name="line.3.horizontal.decrease" size={17} weight="semibold" tintColor={active ? "white" : C.label} />
            </Pressable>
          </View>}
          {/* the joiner keeps a minus on its figure's line where the total wraps */}
          {summary && (<View style={styles.summary}>
            <Text numberOfLines={big ? 4 : 2} style={[type.footnote, { flex: 1 }]}>{scope ? `${scope}, ` : ""}{count.format(summary.total)} {summary.total === 1 ? "entry" : "entries"}{totals?.length && !restated ? `, net\u00a0${totals.join(", ").replace(/−/g, "−\u2060")}` : ""}</Text>
            {active && <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear Filters" onPress={() => apply({})}><Text style={[type.footnote, { color: C.tint }]}>Clear</Text></Pressable>}
          </View>)}
          {match.error && pinned ? <Load error={match.error} retry={match.refetch} /> :
            linked && !selection && !rows.some(row => row.id === pinned) ? <Item title="Linked Entry" subtitle={transactionTitle(linked)} onPress={() => view(linked)} /> : null}
        </>}
        ListEmptyComponent={page.isPending ? <Load /> : !page.error ? <View style={styles.empty}>
          <Text style={type.title}>{active || text ? "No Matches" : "No Transactions Yet"}</Text>
          <Text style={[type.subhead, { textAlign: "center" }]}>{active || text ? "Nothing here fits this search and these filters." : "Add one, import a CSV or connect a bank."}</Text>
          <TextAction align="center" title={active || text ? "Clear Search and Filters" : "Add Transaction"} onPress={() => { if (active || text) { setText(""); apply({}); } else add(); }} />
        </View> : undefined}
        ListFooterComponent={page.error ? <Load error={page.error} retry={page.refetch} /> : page.isFetchingNextPage ? <ActivityIndicator style={{ margin: 16 }} /> : undefined}
        renderItem={({ item, index }) => {
          const takes = takesCategory(accounts, item.accountId, item.transferAccountId);
          const label = item.transferId ? item.categoryName ?? "Transfer" : item.categoryName ?? (takes ? "Uncategorized" : "");
          const category = takes ? () => sort(item) : undefined;
          const selectedRow = selection ? selection.includes(item.id) : item.id === (detail ?? pinned);
          const pending = item.status === "pending";
          const name = transactionTitle(item);
          const unit = currency(item.accountId);
          const erase = () => remove([item], () => shut());
          const income = item.amount > 0 && !item.transferId;
          const first = rows[index - 1]?.date !== item.date;
          const lastOfDay = rows[index + 1]?.date !== item.date;
          const day = days.get(item.date);
          const when = new Date(fromIsoDay(item.date));
          const monthChange = statement && rows[index - 1]?.date.slice(0, 7) !== item.date.slice(0, 7);
          const line = <Pressable accessibilityRole="button" accessibilityState={{ selected: selectedRow }} onLongPress={selection ? () => toggle(item.id) : undefined} onPress={() => view(item)}
            accessibilityLabel={[waiting.has(item.id) && "Unsaved edit", name, format(item.amount, unit, true), pending && "Pending", label, item.accountName,
              item.balance != null && `Balance ${format(item.balance, unit)}`].filter(Boolean).join(", ")}
            accessibilityActions={selection ? [] : [...(category ? [{ name: "category", label: "Change Category" }] : []), { name: "edit", label: "Edit" }, { name: "select", label: "Select" }, { name: "delete", label: "Delete" }]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              if (actionName === "category") category?.();
              if (actionName === "edit") edit(item);
              if (actionName === "select") toggle(item.id);
              if (actionName === "delete") erase();
            }}
            style={({ pressed }) => [styles.ruled, (pressed || selectedRow) && { backgroundColor: C.selected }]}>
            {selection && <SymbolView name={selectedRow ? "checkmark.circle.fill" : "circle"} tintColor={selectedRow ? C.tint : C.tertiary} size={22} style={{ alignSelf: "center" }} />}
            {statement && <View style={styles.gutter}>{first && <>
              <Text allowFontScaling={false} style={styles.dayNumber}>{when.getDate()}</Text>
              <Text allowFontScaling={false} style={styles.weekday}>{when.toLocaleDateString(settings.locale || undefined, { weekday: "short" })}</Text>
            </>}</View>}
            {!big && <View style={{ justifyContent: "center", paddingVertical: 10 }}>
              <EntryMark category={label} transfer={!!item.transferId} uncategorized={label === "Uncategorized"} />
            </View>}
            {/* two lines, each with its own end, as a mail row's: a long name only ever gives way to the figure beside it */}
            <View style={[styles.label, !lastOfDay && styles.rule]}>
              <View style={[styles.sides, big && styles.stacked]}>
                <Text style={[styles.payee, big && { fontSize: wordSize(name, 17, nameWidth, fontScale, 11) }, { flexGrow: 1, flexShrink: big ? 0 : 1, flexBasis: big ? "auto" : 0 }]} numberOfLines={big ? 3 : 1}>{name}</Text>
                {/* a row swiped open to Edit and Delete is narrower: the figures get smaller rather than cut off */}
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[type.figure, styles.number, income && { color: tone.positive }]}>{format(item.amount, unit, true)}</Text>
              </View>
              <View style={[styles.sides, big && styles.stacked]}>
                <View style={styles.subtitle}>
                  {waiting.has(item.id) && <Text style={[type.subhead, styles.draft]}>Draft</Text>}
                  {pending && <SymbolView name="clock" tintColor={support} size={13} accessibilityElementsHidden importantForAccessibility="no" />}
                  {!!label && <Text style={[type.subhead, styles.kind, label === "Uncategorized" && { color: tone.warning }]} numberOfLines={1}>{label}</Text>}
                </View>
                {!account ? <View style={styles.whose}><AccountName id={item.accountId} name={item.accountName} size={7} style={{ fontSize: 14 }} /></View> :
                  item.balance != null && <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[type.subhead, styles.number]}>{format(item.balance, unit)}</Text>}
              </View>
            </View>
          </Pressable>;
          const menu = (): MenuAction[][] => [
            [...(category ? [{ id: "category", title: "Change Category", icon: "tag" as const, onSelected: category }] : []), { id: "edit", title: "Edit", icon: "pencil", onSelected: () => edit(item) },
              { id: "select", title: "Select", icon: "checkmark.circle", onSelected: () => select([item.id]) }],
            [{ id: "delete", title: "Delete", icon: "trash", destructive: true, onSelected: erase }],
          ];
          return <>
            {monthChange && <Text accessibilityRole="header" style={styles.month}>{when.toLocaleDateString(settings.locale || undefined, { month: "long", year: "numeric" })}</Text>}
            {!statement && first && <DayHeader title={transactionDay(item.date)} detail={day && day.amount && !lastOfDay ? format(day.amount, day.currency, true) : undefined} />}
            {selection ? line : <SwipeRow category={category} edit={() => edit(item)} erase={erase}>
              <ContextMenu id={`entry-${item.id}`} actions={menu}>{line}</ContextMenu>
            </SwipeRow>}
          </>;
        }} />
    </View>
    {detail != null && wide && <View style={styles.detail}><Entry key={detail} id={detail} close={() => shut()} split /></View>}
    {sorting && <CategorySheet row={sorting} close={() => sort(undefined)} />}
    {panel === "filter" && <Filters accounts={accounts} value={filter} fixed={!!account} apply={apply} close={() => show(undefined)} />}
    {panel === "csv" && owner && <Import accounts={accounts} accountId={scoped} close={() => show(undefined)} />}
    {panel === "review" && <Review rows={rows} accounts={accounts} busy={page.isFetching} error={page.error} retry={page.refetch} more={more} close={() => show(undefined)} />}
    {panel === "category" && <BatchCategory rows={selected} reload={reload} accounts={accounts} close={() => show(undefined)} done={() => { show(undefined); select(null); }} />}
  </View>;
}

const periods = [{ id: "any", name: "Any Time" }, { id: "month", name: "This Month" }, { id: "last", name: "Last Month" },
  { id: "quarter", name: "Last 3 Months" }, { id: "year", name: "This Year" }, { id: "custom", name: "Custom Dates" }];

function Filters({ value, fixed, accounts, apply, close }: {
  value: TransactionFilter; fixed: boolean; accounts: Account[]; apply(value: TransactionFilter): void; close(): void;
}) {
  const { settings } = useMoney();
  const [draft, set] = useState(value);
  const [pick, choose] = useState<"accounts" | "categories" | "payee">();
  const [payee, name] = useState("");
  // Custom Dates stays chosen even while its dates still match a preset, so From and Through show to change them
  const [custom, setCustom] = useState(false);
  const groups = useCategories();
  const patch = (change: TransactionFilter) => set({ ...draft, ...change });
  const date = today(settings);
  const ids = draft.accountId ? [draft.accountId] : draft.accountIds ?? [];
  const categoryIds = draft.categoryIds ?? [];
  const selected = pick === "accounts" ? ids : categoryIds;
  const span = (delta: number) => {
    const current = new Date(fromIsoDay(date));
    return [isoDay(new Date(current.getFullYear(), current.getMonth() + delta, 1).getTime()),
      isoDay(new Date(current.getFullYear(), current.getMonth() + (delta === -2 ? 0 : delta) + 1, 0).getTime())];
  };
  const spans: Record<string, string[]> = { month: span(0), last: span(-1), quarter: span(-2), year: [`${date.slice(0, 4)}-01-01`, `${date.slice(0, 4)}-12-31`] };
  const period = filterPeriod(draft, spans, custom);
  return <Sheet title="Filters" onClose={close} onSave={() => apply(draft)} saveLabel="Apply">
    <Group>
      {draft.scope && <Button title={`Remove ${scopes[draft.scope]} Filter`} onPress={() => patch({ scope: undefined })} />}
      {!!draft.change && <Button title="Remove Activity Filter" onPress={() => patch({ change: undefined })} />}
      {!fixed && <Row title="Accounts" value={ids.length ? accounts.filter(item => ids.includes(item.id)).map(item => item.name).join(", ") : "All"} onPress={() => choose("accounts")} />}
      <Row title="Categories" value={categoryIds.length ? groups.items.filter(item => categoryIds.includes(item.id)).map(item => item.name).join(", ") : "All"} onPress={() => choose("categories")} />
      <SwitchRow title="Uncategorized" value={!!draft.uncategorized} set={uncategorized => patch({ uncategorized, categoryIds: undefined })} />
      <Picker title="Status" choices={[{ id: null, name: "All" }, { id: "pending", name: "Pending" }, { id: "cleared", name: "Cleared" }]}
        value={draft.status ?? null} set={status => patch({ status: status === "pending" || status === "cleared" ? status : undefined })} />
      <Row title="Payee" value={draft.payeeId ? payee || "Selected" : "All"} onPress={() => choose("payee")} />
    </Group>
    <Group title="Dates">
      <Picker title="Period" value={period} choices={periods} set={key => { setCustom(key === "custom"); return key === "any" ? patch({ from: undefined, to: undefined }) :
        key === "custom" ? patch({ from: draft.from ?? date, to: draft.to }) : patch({ from: spans[key][0], to: spans[key][1] }); }} />
      {period === "custom" && (["from", "to"] as const).map(key => draft[key] ? <DateRow key={key} title={key === "from" ? "From" : "Through"} value={draft[key]} set={day => patch({ [key]: day })} /> :
        <Row key={key} title={key === "from" ? "From" : "Through"} value="Any Date" onPress={() => patch({ [key]: date })} />)}
    </Group>
    <Button title="Clear Filters" onPress={() => apply({})} />
    {pick === "payee" ? <PayeePicker onClose={() => choose(undefined)} pick={item => { name(item.name); patch({ payeeId: item.id ?? undefined }); }} /> : pick &&
      <ChoiceSheet title={pick === "accounts" ? "Accounts" : "Categories"} choices={pick === "accounts" ? accounts : groups.items} selected={selected}
        onSave={() => choose(undefined)} onClose={() => choose(undefined)} pick={id => {
          const next = selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id];
          patch(pick === "accounts" ? { accountId: next.length === 1 ? next[0] : undefined, accountIds: next.length > 1 ? next : undefined } : { categoryIds: next, uncategorized: false });
        }} />}
  </Sheet>;
}

function BatchCategory({ rows: selection, accounts, reload, close, done }: { rows: Transaction[]; accounts: Account[]; reload(): Promise<Transaction[]>; close(): void; done(): void }) {
  const { api, notify } = useMoney();
  const [rows] = useState(selection);
  const categories = useCategories();
  const { run } = useAction();
  if (rows.some(row => !takesCategory(accounts, row.accountId, row.transferAccountId))) {
    return <Sheet title="Category" onClose={close}><Note>Select only on-budget entries that take a category.</Note></Sheet>;
  }
  return <ChoiceSheet title="Category" onClose={close} choices={[{ id: null, name: "Uncategorized", leading: <EntryMark category="" uncategorized size={30} /> }, ...categories.items.filter(item => !item.hidden)]}
    selected={[]} pick={categoryId => run(async () => {
      checkEntries(rows, await reload());
      await api("/transactions", { method: "PATCH", body: { ids: rows.map(row => row.id), patch: { categoryId } } });
      done(); notify("Category updated");
    })} />;
}

function Review({ rows, accounts, busy, error, retry, more, close }: {
  rows: Transaction[]; accounts: Account[]; busy: boolean; error: Error | null; retry(): void; more(): void; close(): void;
}) {
  const { format } = useMoney();
  const pick = usePickCategory();
  const [skip, setSkip] = useState<number[]>([]);
  const categories = useCategories();
  const action = useAction();
  const [last, remember] = useState<{ id: number; undo(): Promise<void> }>();
  const row = rows.find(item => !item.categoryId && !skip.includes(item.id) && takesCategory(accounts, item.accountId, item.transferAccountId));
  useEffect(() => { if (!row && !error && !busy) more(); }, [row, error, busy, more]);
  const currency = row && accounts.find(item => item.id === row.accountId)?.currency;
  // skipped entries are still uncategorized: reaching the end then isn't "everything has a category"
  const skipped = rows.filter(item => !item.categoryId && skip.includes(item.id)).length;
  return <ChoiceSheet title="Categorize" choices={row ? categories.items.filter(item => !item.hidden) : []} selected={[]} onClose={close}
    lead={<View style={styles.review}>
      {error ? <Load error={error} retry={retry} /> : row ? <View accessible style={styles.reviewLead}>
        <EntryMark category="" uncategorized size={52} />
        <Text numberOfLines={2} style={styles.reviewName}>{transactionTitle(row)}</Text>
        <Figure text={format(row.amount, currency, true)} currency={currency ?? ""} size={40} color={row.amount > 0 ? tone.positive : C.label} />
        <Text style={type.subhead}>{`${transactionDay(row.date)}, ${row.accountName}`}</Text>
      </View> : busy ? <Load /> : skipped ? <View accessible style={styles.reviewLead}>
        <SymbolView name="forward.end.circle.fill" size={52} tintColor={C.secondary} />
        <Text style={styles.reviewName}>{`${skipped} skipped, still uncategorized`}</Text>
      </View> : <View accessible style={styles.reviewLead}>
        <SymbolView name="checkmark.circle.fill" size={52} tintColor={tone.positive} />
        <Text style={styles.reviewName}>Everything has a category</Text>
      </View>}
      {categories.error && <Load error={categories.error} retry={categories.refetch} />}
      <View style={styles.reviewActions}>
        {last && <TextAction title="Undo" icon="arrow.uturn.backward" disabled={action.busy} onPress={() => action.run(async () => {
          await last.undo();
          setSkip(skip.filter(id => id !== last.id)); remember(undefined);
        })} />}
        {row && <TextAction title="Skip" icon="forward" disabled={action.busy} onPress={() => setSkip([...skip, row.id])} />}
        {!row && !busy && !error && skipped > 0 && <TextAction title="Review Skipped" icon="arrow.counterclockwise" onPress={() => setSkip([])} />}
      </View>
    </View>}
    pick={categoryId => action.run(async () => {
      if (!row) return;
      const { undo } = await pick(row, categoryId);
      haptic.select(); setSkip([...skip, row.id]); remember({ id: row.id, undo });
    })} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: "row" }, register: { flex: 1, backgroundColor: C.bg },
  top: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 4 },
  filter: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: C.fill },
  summary: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: MARGIN, paddingTop: 4, minHeight: 24 },
  statement: { paddingHorizontal: MARGIN, paddingTop: 10, paddingBottom: 4, gap: 2 },
  empty: { margin: 32, gap: 8, alignItems: "center" },
  line: { minHeight: 64, paddingLeft: MARGIN, paddingRight: MARGIN, paddingVertical: 10, gap: 12, flexDirection: "row", alignItems: "center", backgroundColor: C.bg },
  ruled: { minHeight: 62, paddingLeft: MARGIN, gap: 12, flexDirection: "row", alignItems: "stretch", backgroundColor: C.bg },
  gutter: { width: 40, alignItems: "center", paddingTop: 10, marginLeft: -6 },
  dayNumber: { fontSize: 24, fontWeight: "300", color: C.label, fontVariant: ["tabular-nums"], lineHeight: 28 },
  weekday: { fontSize: 12, fontWeight: "600", color: C.secondary, textTransform: "uppercase", letterSpacing: 0.4 },
  month: { fontSize: 28, fontWeight: "700", letterSpacing: -0.6, color: C.label, paddingHorizontal: MARGIN, paddingTop: 22, paddingBottom: 6 },
  rule: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  label: { flex: 1, justifyContent: "center", gap: 2, paddingVertical: 10, paddingRight: MARGIN },
  sides: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", columnGap: 12 },
  // at accessibility text sizes what no longer fits beside goes under
  stacked: { flexWrap: "wrap", justifyContent: "flex-start" },
  payee: { fontSize: 17, fontWeight: "500", letterSpacing: -0.4, color: C.label },
  review: { paddingTop: 12, paddingBottom: 4 },
  reviewLead: { alignItems: "center", gap: 4, paddingHorizontal: MARGIN },
  reviewName: { color: C.label, fontWeight: "600", fontSize: 20, textAlign: "center", marginTop: 6 },
  reviewActions: { flexDirection: "row", justifyContent: "center", marginTop: 4, marginBottom: 4 },
  subtitle: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  // as Mail marks a conversation with a draft in it
  draft: { color: C.red, fontWeight: "600" },
  // the category keeps its letters, the account gives way first
  kind: { flexShrink: 1 }, whose: { flexShrink: 20, minWidth: 40 },
  number: { flexShrink: 0, maxWidth: "60%", fontVariant: ["tabular-nums"] },
  swipe: { flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 12 },
  edit: { justifyContent: "center", alignItems: "center", width: 48, height: 48, borderRadius: 24, backgroundColor: C.label },
  detail: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: C.separator },
});

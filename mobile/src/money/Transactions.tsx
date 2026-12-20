import { useInfiniteQuery } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActionSheetIOS, ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import Swipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { useAnimatedReaction, useSharedValue, type SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C } from "@/components/theme";
import { fromIsoDay, isoDay } from "@/lib/calendar";
import type { Account, Transaction, TransactionFilter, TransactionPage } from "../../../money/src/shared/types";
import { ChoiceSheet, DateRow, Picker, Search, SwitchRow, useAction, useDebounce } from "./Controls";
import { search, today } from "./data";
import { Entry, EntryEditor, PayeePicker, useCategories, useDeleteEntries } from "./Entry";
import { transactionDay } from "./format";
import { Import } from "./Import";
import { checkEntries, filters, takesCategory, transactionTitle } from "./ledger";
import { Amount, Button, Group, Heading, IconButton, Load, Row, Sheet, useMoney, useRead } from "./native";

const scopes = { cash: "Net cash flow", income: "Income", goal: "Goal spending", spending: "Spending", budget: "Budget activity" };

function SwipeActions({ translation, inset, edit, erase }: {
  translation: SharedValue<number>; inset: SharedValue<number>; edit(): void; erase(): void;
}) {
  useAnimatedReaction(() => translation.value, offset => { inset.value = Math.max(0, -offset); });
  return <View accessibilityElementsHidden style={styles.swipe}>
    <Pressable style={styles.edit} accessibilityRole="button" accessibilityLabel="Edit" onPress={edit}>
      <SymbolView name="pencil" size={21} weight="medium" tintColor={C.bg} />
    </Pressable>
    <Pressable style={[styles.edit, { backgroundColor: C.red }]} accessibilityRole="button" accessibilityLabel="Delete" onPress={erase}>
      <SymbolView name="trash" size={19} weight="medium" tintColor="white" />
    </Pressable>
  </View>;
}

function SwipeRow({ children, edit, erase }: { children: ReactNode; edit(): void; erase(): void }) {
  const inset = useSharedValue(0);
  const [touched, setTouched] = useState(false);
  return <Swipeable overshootRight={false} childrenContainerStyle={{ backgroundColor: C.bg }}
    renderRightActions={(_, translation, swipe) => !touched ? <View style={styles.swipe} /> : <SwipeActions translation={translation} inset={inset}
      edit={() => { swipe.close(); edit(); }} erase={() => { swipe.close(); erase(); }} />}>
    <Animated.View onTouchStart={touched ? undefined : () => setTouched(true)} style={{ paddingLeft: inset }}>{children}</Animated.View>
  </Swipeable>;
}

export function Transactions() {
  const { path, back } = useMoney();
  const id = Number(path.split("?")[0].split("/")[2]);
  const accounts = useRead<Account[]>("/accounts");
  if (id) return <Entry id={id} />;
  if (!accounts.data) return <Load error={accounts.error} retry={accounts.refetch} />;
  if (path.startsWith("/transactions/new")) return <EntryEditor accounts={accounts.data} accountId={filters(path).accountId} close={back} />;
  return <Register accounts={accounts.data} />;
}

export function Register({ accounts, account }: { accounts: Account[]; account?: Account }) {
  const { path, api, go, detailBack, owner, format, settings, notify, suspended, active: isActive, refresh } = useMoney();
  const count = useMemo(() => new Intl.NumberFormat(settings.locale || "en-GB"), [settings.locale]);
  const { bottom } = useSafeAreaInsets();
  const [filter, setFilter] = useState(() => filters(path));
  const [text, setText] = useState(filter.search ?? "");
  const term = useDebounce(text);
  const [panel, show] = useState<"filter" | "add" | "csv" | "category" | "review" | Transaction>();
  const [wide, setWide] = useState(false);
  const [selection, select] = useState<number[] | null>(null);
  const [detail, open] = useState<number>();
  const [pinned, pin] = useState(Number(new URLSearchParams(path.split("?")[1]).get("open")) || undefined);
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
  useLayoutEffect(() => {
    if (detail == null) return;
    detailBack(() => open(undefined));
    return () => detailBack(null);
  }, [detail, detailBack]);
  const summary = page.data?.pages[0];
  const selected = rows.filter(row => selection?.includes(row.id));
  const index = typeof panel === "object" ? rows.findIndex(row => row.id === panel.id) : -1;
  const next = index >= 0 && rows[index + 1]?.id !== rows[index].transferId ? rows[index + 1] : undefined;
  const currency = (id: number) => accounts.find(item => item.id === id)?.currency;
  const apply = (value: TransactionFilter) => {
    list.current?.scrollToOffset({ offset: 0, animated: false });
    setFilter(value); show(undefined); select(null); open(undefined); pin(undefined);
  };
  const toggle = (id: number) => select(previous => previous?.includes(id) ? previous.filter(key => key !== id) : [...previous ?? [], id]);
  const options = () => {
    if (!isActive()) return;
    const items = ["Select Entries", "Review Uncategorized", ...(owner ? ["Import CSV"] : []), "Cancel"];
    ActionSheetIOS.showActionSheetWithOptions({ options: items, cancelButtonIndex: items.length - 1 }, index => {
      if (!isActive()) return;
      if (index === 0) select([]);
      if (index === 1) { setText(""); apply({ uncategorized: true, accountId: scoped }); show("review"); }
      if (items[index] === "Import CSV") show("csv");
    });
  };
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
  const add = () => accounts.some(item => !item.closed) ? show("add") : go("/accounts?add=choose");
  return <View style={styles.root} onLayout={event => setWide(event.nativeEvent.layout.width >= 580)}>
    <View style={[styles.register, !!detail && !wide && { display: "none" }]}>
      <View style={styles.top}>
        <Heading title={selection ? `${count.format(selected.length)} Selected` : account?.name ?? "Transactions"} action={selection ?
          <IconButton title="Cancel Selection" icon="xmark" onPress={() => select(null)} /> : <View style={styles.actions}>
            <IconButton title="Ledger Options" icon="ellipsis" onPress={options} />
            <IconButton title="Add Transaction" icon="plus" onPress={add} />
          </View>} />
        {selection ? <View style={styles.actions}>
          <IconButton title="Select Loaded Entries" icon="checkmark.circle" onPress={() => select(rows.map(row => row.id))} />
          <IconButton title="Assign Category" icon="tag" disabled={!selected.length} onPress={() => show("category")} />
          {selected.length === 2 && <IconButton title="Link as Transfer" icon="link" disabled={action.busy} onPress={link} />}
          <IconButton title="Delete" icon="trash" disabled={!selected.length} onPress={() => remove(selected, () => select(null))} />
        </View> : <View style={styles.actions}>
          <View style={{ flex: 1 }}><Search value={text} onChange={value => { setText(value); pin(undefined); list.current?.scrollToOffset({ offset: 0, animated: false }); }} hint={wide && detail ? "Search" : "Payee, category or amount"} /></View>
          <IconButton title="Filters" icon={active ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle"} onPress={() => show("filter")} />
        </View>}
        {summary && <View style={styles.summary}>
          <Text style={styles.caption}>{filter.scope ? scopes[filter.scope] : filter.uncategorized ? "Uncategorized" : "Net"} ({count.format(summary.total)})</Text>
          <Text style={[styles.caption, { flexShrink: 1, textAlign: "right" }]}>{totals?.join(", ")}</Text>
          {active && <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear Filters" onPress={() => apply({})}><SymbolView name="xmark.circle.fill" tintColor={C.secondary} size={17} /></Pressable>}
        </View>}
      </View>
      <FlatList ref={list} data={rows} keyExtractor={row => String(row.id)} initialNumToRender={13} windowSize={7}
        contentContainerStyle={{ paddingBottom: bottom + 32 }} automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
        onEndReached={more} onEndReachedThreshold={0.75} refreshing={page.isRefetching} onRefresh={refresh}
        ListHeaderComponent={match.error && pinned ? <Load error={match.error} retry={match.refetch} /> :
          linked && !selection && !rows.some(row => row.id === pinned) ? <Row title="Linked Entry" subtitle={transactionTitle(linked)} onPress={() => view(linked)} /> : undefined}
        ListEmptyComponent={page.isPending ? <Load /> : !page.error ? <View style={{ margin: 28, gap: 12, alignItems: "center" }}>
          <Text style={styles.primary}>{active || text ? "No Matches" : "No Transactions Yet"}</Text>
          <Button title={active || text ? "Clear Search and Filters" : "Add Transaction"} onPress={() => { if (active || text) { setText(""); apply({}); } else add(); }} />
        </View> : undefined}
        ListFooterComponent={page.error ? <Load error={page.error} retry={page.refetch} /> : page.isFetchingNextPage ? <ActivityIndicator /> : undefined}
        renderItem={({ item, index }) => {
          const label = item.transferId ? item.categoryName ?? "Transfer" : item.categoryName ?? (takesCategory(accounts, item.accountId) ? "Uncategorized" : "");
          const selectedRow = selection ? selection.includes(item.id) : item.id === (detail ?? pinned);
          const pending = item.status === "pending";
          const name = transactionTitle(item);
          const unit = currency(item.accountId);
          const erase = () => remove([item], () => open(undefined));
          const subtitle = !label || filter.uncategorized || filter.categoryIds?.length === 1 ? item.accountName : label;
          const line = <Pressable accessibilityRole="button" accessibilityState={{ selected: selectedRow }} onLongPress={() => toggle(item.id)} onPress={() => view(item)}
            accessibilityLabel={[name, format(item.amount, unit, true), pending && "Pending", label, item.accountName,
              item.balance != null && `Balance ${format(item.balance, unit)}`].filter(Boolean).join(", ")}
            accessibilityActions={selection ? [] : [{ name: "edit", label: "Edit" }, { name: "select", label: "Select" }, { name: "delete", label: "Delete" }]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              if (actionName === "edit") show(item);
              if (actionName === "select") toggle(item.id);
              if (actionName === "delete") erase();
            }}
            style={({ pressed }) => [styles.line, (pressed || selectedRow) && styles.selected]}>
            {selection && <SymbolView name={selectedRow ? "checkmark.circle.fill" : "circle"} tintColor={selectedRow ? C.tint : C.tertiary} size={21} />}
            <View style={styles.label}>
              <Text style={styles.primary} numberOfLines={1}>{name}</Text>
              <View style={styles.subtitle}>
                {pending && <SymbolView name="clock" tintColor={C.label} size={14} />}
                <Text style={[styles.secondary, selectedRow && { opacity: 0.84 }]} numberOfLines={1}>{subtitle}</Text>
              </View>
            </View>
            <View style={styles.numbers}>
              <Amount amount={item.amount} currency={currency(item.accountId)} signed style={{ fontWeight: "500", color: item.amount > 0 && !item.transferId ? C.green : C.label }} />
              {item.balance != null && <Amount amount={item.balance} currency={currency(item.accountId)} style={styles.secondary} />}
            </View>
          </Pressable>;
          return <>
            {rows[index - 1]?.date !== item.date && <Text style={styles.date}>{transactionDay(item.date)}</Text>}
            {selection ? line : <SwipeRow edit={() => show(item)} erase={erase}>{line}</SwipeRow>}
          </>;
        }} />
    </View>
    {detail != null && <View style={styles.detail}><Entry key={detail} id={detail} close={() => open(undefined)} split={wide} /></View>}
    {panel === "filter" && <Filters accounts={accounts} value={filter} fixed={!!account} apply={apply} close={() => show(undefined)} />}
    {(panel === "add" || typeof panel === "object") && <EntryEditor key={typeof panel === "object" ? panel.id : panel} accounts={accounts} row={typeof panel === "object" ? panel : undefined} accountId={scoped}
      close={() => show(undefined)} next={next ? () => show(next) : undefined} />}
    {panel === "csv" && owner && <Import accounts={accounts} accountId={scoped} close={() => show(undefined)} />}
    {panel === "review" && <Review rows={rows} accounts={accounts} busy={page.isFetching} error={page.error} retry={page.refetch} more={more} close={() => show(undefined)} />}
    {panel === "category" && <BatchCategory rows={selected} reload={reload} accounts={accounts} close={() => show(undefined)} done={() => { show(undefined); select(null); }} />}
  </View>;
}

function Filters({ value, fixed, accounts, apply, close }: {
  value: TransactionFilter; fixed: boolean; accounts: Account[]; apply(value: TransactionFilter): void; close(): void;
}) {
  const { settings } = useMoney();
  const [draft, set] = useState(value);
  const [pick, choose] = useState<"accounts" | "categories" | "payee">();
  const [payee, name] = useState("");
  const groups = useCategories();
  const patch = (change: TransactionFilter) => set({ ...draft, ...change });
  const date = today(settings);
  const ids = draft.accountId ? [draft.accountId] : draft.accountIds ?? [];
  const categoryIds = draft.categoryIds ?? [];
  const selected = pick === "accounts" ? ids : categoryIds;
  const range = (delta: number) => {
    const current = new Date(fromIsoDay(date));
    const from = isoDay(new Date(current.getFullYear(), current.getMonth() + delta, 1).getTime());
    const to = isoDay(new Date(current.getFullYear(), current.getMonth() + (delta === -2 ? 0 : delta) + 1, 0).getTime());
    patch({ from, to });
  };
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
      <View style={styles.actions}><Button title="This Month" onPress={() => range(0)} /><Button title="Last Month" onPress={() => range(-1)} /></View>
      <View style={styles.actions}><Button title="Last 3 Months" onPress={() => range(-2)} /><Button title="This Year" onPress={() => patch({ from: `${date.slice(0, 4)}-01-01`, to: `${date.slice(0, 4)}-12-31` })} /></View>
      {(["from", "to"] as const).map(key => draft[key] ? <DateRow key={key} title={key === "from" ? "From" : "Through"} value={draft[key]} set={day => patch({ [key]: day })} /> :
        <Row key={key} title={key === "from" ? "From" : "Through"} value="Any Date" onPress={() => patch({ [key]: date })} />)}
      {(draft.from || draft.to) && <Button title="All Dates" onPress={() => patch({ from: undefined, to: undefined })} />}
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
    return <Sheet title="Category" onClose={close}><Text style={styles.primary}>Select only on-budget entries that take a category.</Text></Sheet>;
  }
  return <ChoiceSheet title="Category" onClose={close} choices={[{ id: null, name: "Uncategorized" }, ...categories.items.filter(item => !item.hidden)]}
    selected={[]} pick={categoryId => run(async () => {
      checkEntries(rows, await reload());
      await api("/transactions", { method: "PATCH", body: { ids: rows.map(row => row.id), patch: { categoryId } } });
      done(); notify("Category updated");
    })} />;
}

function Review({ rows, accounts, busy, error, retry, more, close }: {
  rows: Transaction[]; accounts: Account[]; busy: boolean; error: Error | null; retry(): void; more(): void; close(): void;
}) {
  const { api, format } = useMoney();
  const [skip, setSkip] = useState<number[]>([]);
  const categories = useCategories();
  const action = useAction();
  const [last, remember] = useState<Transaction>();
  const row = rows.find(item => !item.categoryId && !skip.includes(item.id) && takesCategory(accounts, item.accountId, item.transferAccountId));
  useEffect(() => { if (!row && !error && !busy) more(); }, [row, error, busy, more]);
  return <ChoiceSheet title="Review" choices={row ? categories.items.filter(item => !item.hidden) : []} selected={[]} onClose={close}
    header={<View style={{ margin: 16, gap: 8 }}>
      {error ? <Load error={error} retry={retry} /> : row ? <Group><Row title={transactionTitle(row)} subtitle={`${transactionDay(row.date)}, ${row.accountName}`} value={format(row.amount, accounts.find(item => item.id === row.accountId)?.currency)} /></Group> :
        busy ? <Load /> : <Text style={styles.primary}>Review complete</Text>}
      {categories.error && <Load error={categories.error} retry={categories.refetch} />}
      <View style={styles.actions}>
        {row && <Button title="Skip" disabled={action.busy} onPress={() => setSkip([...skip, row.id])} />}
        {last && <Button title="Undo" disabled={action.busy} onPress={() => action.run(async () => {
          checkEntries([last], [await api<Transaction>(`/transactions/${last.id}`)]);
          await api(`/transactions/${last.id}`, { method: "PATCH", body: { categoryId: null } });
          setSkip(skip.filter(id => id !== last.id)); remember(undefined);
        })} />}
      </View>
    </View>}
    pick={categoryId => action.run(async () => {
      if (!row) return;
      checkEntries([row], [await api<Transaction>(`/transactions/${row.id}`)]);
      const saved = await api<Transaction>(`/transactions/${row.id}`, { method: "PATCH", body: { categoryId } });
      setSkip([...skip, row.id]); remember(saved);
    })} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: "row" }, register: { flex: 1, backgroundColor: C.bg },
  top: { paddingHorizontal: 16, paddingTop: 10, gap: 8 }, actions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap" },
  summary: { flexDirection: "row", alignItems: "center", gap: 12, justifyContent: "space-between", minHeight: 28 },
  caption: { color: C.label, opacity: 0.7, fontSize: 15, fontVariant: ["tabular-nums"], flexShrink: 1 },
  date: { fontSize: 15, fontWeight: "600", color: C.label, opacity: 0.72, paddingHorizontal: 18, paddingTop: 18, paddingBottom: 6 },
  line: { minHeight: 65, marginHorizontal: 8, paddingHorizontal: 10, paddingVertical: 10, gap: 12, flexDirection: "row", alignItems: "center", backgroundColor: C.bg,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  selected: { backgroundColor: C.selected, borderRadius: 12, borderBottomColor: "transparent" },
  label: { flex: 1, gap: 3 }, primary: { fontSize: 17, fontWeight: "500", color: C.label },
  subtitle: { flexDirection: "row", alignItems: "center", gap: 5 },
  secondary: { fontSize: 15, color: C.label, opacity: 0.7, flexShrink: 1 }, numbers: { maxWidth: "48%", alignItems: "flex-end", gap: 3 },
  swipe: { width: 48 * 2 + 9 + 12 * 2, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 12 },
  edit: { justifyContent: "center", alignItems: "center", width: 48, height: 48, borderRadius: 24, backgroundColor: C.label },
  detail: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: C.separator },
});

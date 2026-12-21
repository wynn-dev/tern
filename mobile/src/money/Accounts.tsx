import { useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Line, Polyline } from "react-native-svg";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import { dayLabel, fromIsoDay, isoDay } from "@/lib/calendar";
import type { Account, AccountType, AccountValue, Holding, NewAccount } from "../../../money/src/shared/types";
import { AccountConnection } from "./Connections";
import { confirm, DateRow, Picker, SegmentedControl, SwitchRow, useAction } from "./Controls";
import { decimal, digits, minor, today } from "./data";
import { transactionDay } from "./format";
import { Import } from "./Import";
import { accountGroups, grouping, holdingSummary, subtotal, timeAxis } from "./ledger";
import { AmountField, Figure, Hero, Item, List, MARGIN, SectionTitle, support, TextAction, tone, type } from "./design";
import { Button, Field, Group, Load, Page, Row, Sheet, useBar, useMoney, useRead, type BarItem } from "./native";
import { Register } from "./Transactions";

export const currencies = "EUR USD GBP CHF SEK NOK DKK ISK PLN CZK HUF RON BGN TRY JPY CNY HKD SGD KRW INR IDR MYR PHP THB AUD NZD CAD MXN BRL ILS ZAR".split(" ").map(name => ({ name, id: name }));
const types = { checking: "Checking", savings: "Savings", credit: "Credit card", cash: "Cash", investment: "Investment", loan: "Loan" };
const providers = { enablebanking: "Enable Banking", ibkr: "Interactive Brokers", snaptrade: "SnapTrade" };

export function Accounts() {
  const { path, go, back, owner, settings, format } = useMoney();
  const id = Number(path.split("?")[0].split("/")[2]);
  const query = new URLSearchParams(path.split("?")[1]);
  const register = query.has("from") || query.has("to") || query.has("register");
  const [adding, add] = useState(query.get("add"));
  const [groupBy, setGroup] = useState<typeof grouping[number]>("Type");
  const [width, setWidth] = useState(0);
  const [sheet, show] = useState<SheetName>(path.includes("import=schwab") ? "import" : undefined);
  const accounts = useRead<Account[]>("/accounts");
  if (!accounts.data) return <Load error={accounts.error} retry={accounts.refetch} />;
  const all = accounts.data;
  const account = all.find(item => item.id === id);
  if (account && path.endsWith("/holdings")) return <Holdings account={account} />;
  if (account && register) return <Register accounts={all} account={account} />;
  if (id && !account) return accounts.isFetching ? <Load /> : <Page title="Account Unavailable">
    {accounts.error && <Load error={accounts.error} retry={accounts.refetch} />}
    <Button title="Go Back" onPress={back} />
  </Page>;
  const active = all.filter(item => !item.closed);
  const total = subtotal(active, false);
  const split = width >= 585;
  const close = () => { add(null); if (query.has("add")) go("/accounts", { replace: true }); };
  return <View style={styles.root} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    <AccountsBar account={account} split={split} groupBy={groupBy} group={active.length > 1 ? setGroup : undefined} add={() => add(owner ? "choose" : "manual")}
      sheet={sheet} show={show} />
    {(!account || split) && <View style={account ? { width: Math.min(330, width * 0.43) } : { flex: 1 }}>
      <Page bare>
        {active.length > 0 && <Hero caption={`${total.missing ? "Known balances" : "Net worth"}${active.some(item => item.currency !== settings.currency) ? ` in ${settings.currency}` : ""}`}
          line={total.missing ? `Missing rates for ${total.missing} ${total.missing === 1 ? "account" : "accounts"}` : `Across ${active.length} ${active.length === 1 ? "account" : "accounts"}`}
          lineTone={total.missing ? "warning" : "quiet"} style={{ paddingTop: 8 }}>
          {total.amount != null && <Figure text={format(total.amount)} currency={settings.currency} size={account ? 34 : 46} />}
        </Hero>}
        {!all.length && <TextAction title="Add Account" icon="plus" onPress={() => add(owner ? "choose" : "manual")} />}
        {accountGroups(all, groupBy).map(({ items, title }) => {
          const native = groupBy === "Currency";
          const { amount, missing } = subtotal(items, native);
          const sum = !items[0].closed && items.length > 1 ? `${missing && amount != null ? "Known " : ""}${amount == null ? "—" : format(amount, native ? title : undefined)}` : undefined;
          return <View key={title}>
            <SectionTitle title={title} detail={sum} style={account ? { paddingTop: 20 } : undefined} />
            <List>{items.map(item => <AccountRow key={item.id} item={item} selected={id === item.id} compact={!!account} wide={split && !account}
              onPress={() => go(`/accounts/${item.id}`, { replace: !!account })} />)}</List>
          </View>;
        })}
      </Page>
    </View>}
    {account && <View style={{ flex: 1, borderLeftColor: C.separator, borderLeftWidth: split ? StyleSheet.hairlineWidth : 0 }}>
      <AccountDetail key={account.id} account={account} accounts={all} sheet={sheet} show={show} named={split} />
    </View>}
    {adding && <AddAccount step={owner ? adding : "manual"} set={add} close={close} />}
  </View>;
}

type SheetName = "edit" | "import" | "value" | undefined;

/** The bar: the list's grouping and Add, and with an account open its own options, beside the list or on its own. */
function AccountsBar({ account, split, groupBy, group, add, show }: {
  account?: Account; split: boolean; groupBy: typeof grouping[number]; group?: (value: typeof grouping[number]) => void; add(): void;
  sheet: SheetName; show(value: SheetName): void;
}) {
  const { owner, go } = useMoney();
  const investment = account?.type === "investment";
  const options: BarItem | null = account ? { key: "options", label: "Account Options", icon: "ellipsis", items: [
    { key: "edit", label: "Edit Account", icon: "pencil", onPress: () => show("edit") },
    { key: "value", label: "Record Value", icon: "chart.line.uptrend.xyaxis", hidden: !(investment && !account.provider), onPress: () => show("value") },
    { key: "import", label: investment ? "Import Schwab Files" : "Import CSV", icon: "square.and.arrow.down",
      hidden: !(owner && (!investment || (!account.provider && account.currency === "USD"))), onPress: () => show("import") },
  ] } : null;
  const groupMenu: BarItem[] = group ? [{ key: "group", label: "Group By", title: "Group By", items: grouping.map(name => ({
    key: `by-${name}`, label: name, on: name === groupBy, onPress: () => group(name) })) }] : [];
  useBar(account && !split ? { title: account.name, items: ["space", options!] } : { title: "Accounts", items: [
    ...(groupMenu.length || options ? [{ key: "more", label: "Account Options", icon: "ellipsis" as const, items: [...(options?.items ?? []), ...groupMenu] }] : []),
    "space", { key: "add", label: "Add Account", icon: "plus", onPress: add },
  ] });
  return null;
}

function AccountRow({ item, selected, compact, wide, onPress }: { item: Account; selected: boolean; compact: boolean; wide: boolean; onPress(): void }) {
  const { settings, format } = useMoney();
  const investment = item.type === "investment";
  const values = useRead<AccountValue[]>(investment ? `/accounts/${item.id}/values` : null);
  const balances = useRead<AccountValue[]>(!investment || values.data?.length === 0 ? `/accounts/${item.id}/balances` : null);
  const history = investment && values.data?.length !== 0 ? values : balances;
  const current = today(settings);
  const min = monthsAgo(current, 3);
  const points = history.data?.filter(point => point.date >= min && point.date <= current) ?? [];
  const last = points.at(-1);
  const axis = timeAxis(points);
  const change = last && points.length > 1 ? last.value - points[0].value : null;
  const low = Math.min(...points.map(point => point.value));
  const high = Math.max(...points.map(point => point.value));
  const valued = values.data?.at(-1);
  const subtitle = history.error ? "History unavailable" : valued ? `Valued ${transactionDay(valued.date).toLowerCase()}` : investment && values.data ? "No valuation" :
    item.provider ? providers[item.provider] : !item.onBudget ? "Tracking only" : types[item.type] !== item.name ? types[item.type] : undefined;
  const foreign = item.currency !== settings.currency;
  const ink = change == null || change === 0 ? support : change > 0 ? tone.positive : tone.negative;
  const trend = change != null && `${format(change, item.currency, true)} in 3 months`;
  const label = [item.name, subtitle, format(item.balance, item.currency), foreign && item.budgetBalance != null && format(item.budgetBalance), trend].filter(Boolean).join(", ");
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={onPress}
    style={({ pressed }) => [styles.block, compact && { paddingVertical: 10 }, (pressed || selected) && { backgroundColor: C.selected }]}>
    <View style={{ flex: 1, gap: 1 }}>
      <Text numberOfLines={1} style={[type.body, { fontWeight: "500" }]}>{item.name}</Text>
      <Figure text={format(item.balance, item.currency)} currency={item.currency} size={compact ? 17 : 28} weight={compact ? "500" : "600"} color={compact ? support : C.label} style={{ alignSelf: "flex-start" }} />
      {!compact && (subtitle || foreign) ? <Text numberOfLines={1} style={type.footnote}>
        {[subtitle, foreign && (item.budgetBalance == null ? "no exchange rate" : `${format(item.budgetBalance)} in ${settings.currency}`)].filter(Boolean).join(", ")}
      </Text> : null}
    </View>
    {change != null && !compact && <View style={{ alignItems: "flex-end", gap: 4 }}>
      <Svg height={34} width={wide ? 132 : 92} viewBox="0 0 100 28" preserveAspectRatio="none">
        <Polyline points={points.map((point, index) => `${2 + 96 * axis[index]},${high === low ? 14 : 25 - 22 * (point.value - low) / (high - low)}`).join(" ")}
          stroke={ink} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" fill="none" vectorEffect="non-scaling-stroke" />
      </Svg>
      <Text numberOfLines={1} style={[type.footnote, { color: ink, fontVariant: ["tabular-nums"], fontWeight: "500" }]}>{trend}</Text>
    </View>}
  </Pressable>;
}

function monthsAgo(current: string, count: number) {
  const now = new Date(fromIsoDay(current));
  const month = now.getMonth() - count;
  return isoDay(new Date(now.getFullYear(), month, Math.min(now.getDate(), new Date(now.getFullYear(), month + 1, 0).getDate())).getTime());
}

function AddAccount({ step, set, close }: { step: string; set(value: string): void; close(): void }) {
  const { api, settings, go } = useMoney();
  const schwab = step === "schwab";
  const [name, rename] = useState("");
  const [currency, setCurrency] = useState(settings.currency);
  const [type, select] = useState<AccountType>("checking");
  const [balance, enter] = useState("");
  const [negative, negate] = useState(false);
  const [initialDate] = useState(() => today(settings));
  const [date, choose] = useState(initialDate);
  const [budget, include] = useState(true);
  const amount = useRef<TextInputInstance>(null);
  const connect = (provider: string) => { close(); go(`/settings?section=connections#${provider}`); };
  if (step === "choose" || step === "bank") return <Sheet title="Add Account" onClose={close}>
    <Group>
      <Row icon="pencil" title="Add Manually" onPress={() => set("manual")} />
      <Row icon="building.columns" title="Connect a Bank" onPress={() => connect("enable-banking")} />
    </Group>
    <Group title="Investments">
      <Row icon="chart.line.uptrend.xyaxis" title="Interactive Brokers" onPress={() => connect("ibkr")} />
      <Row icon="chart.bar" title="SnapTrade" subtitle="Schwab, tastytrade and more" onPress={() => connect("snaptrade")} />
      <Row icon="doc.text" title="Schwab Files" onPress={() => set("schwab")} />
    </Group>
  </Sheet>;
  const save = async () => {
    const amount = balance ? minor(balance, currency) : 0;
    if (amount == null || amount < 0) throw new Error("Enter a balance without a sign.");
    const body: NewAccount = schwab ? { name: name.trim(), type: "investment", currency: "USD", onBudget: false } :
      { name: name.trim(), type, currency, onBudget: budget && currency === settings.currency, startingBalance: negative ? -amount : amount, startingDate: date };
    const created = await api<Account>("/accounts", { method: "POST", body });
    close(); go(`/accounts/${created.id}${schwab ? "?import=schwab" : ""}`);
  };
  return <Sheet title={schwab ? "Schwab Account" : "New Account"} onClose={close} dirty={!!name || !!balance || type !== "checking" || currency !== settings.currency || !budget || negative || date !== initialDate} onSave={save} disabled={!name.trim()}>
    {!schwab && <View style={styles.lead}>
      <TextInput accessibilityLabel="Account name" autoFocus placeholder="Account Name" placeholderTextColor={C.tertiary} value={name} onChangeText={rename}
        returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => amount.current?.focus()} selectionColor={C.tint} maxFontSizeMultiplier={1.3} style={styles.naming} />
      <AmountField inputRef={amount} value={balance} set={enter} currency={currency} incoming={!negative} flip={() => negate(!negative)} balance label={`Opening balance in ${currency}`} />
      <Text accessibilityElementsHidden style={styles.hint}>{negative ? "Owed when you start, like a card or loan" : "Opening balance"}</Text>
    </View>}
    <Group footer={schwab ? "A USD investment account for your exported files." : undefined}>
      {schwab && <Field label="Name" autoFocus placeholder="Account name" value={name} onChangeText={rename} />}
      {!schwab && <Picker title="Type" value={type} choices={(Object.keys(types) as AccountType[]).map(id => ({ id, name: types[id] }))}
        set={value => { select(value); include(!["investment", "loan"].includes(value)); }} />}
      {!schwab && <Picker title="Currency" value={currency} choices={currencies} set={setCurrency} />}
      {!schwab && currency === settings.currency && <SwitchRow title="On budget" value={budget} set={include} />}
      {!schwab && <DateRow title="Opening date" value={date} set={choose} />}
    </Group>
  </Sheet>;
}

/** named: the bar shows the list's title beside it, so the account names itself above its balance. */
function AccountDetail({ account, accounts, sheet, show, named }: { account: Account; accounts: Account[]; sheet: SheetName; show(value: SheetName): void; named: boolean }) {
  const { owner, format, settings, go } = useMoney();
  const route = `/accounts/${account.id}`;
  const investment = account.type === "investment";
  const values = useRead<AccountValue[]>(`${route}/values`);
  const balances = useRead<AccountValue[]>(!values.data?.length ? `${route}/balances` : null);
  const latest = values.data?.at(-1);
  const series = !values.data || latest ? values : balances;
  const close = () => show(undefined);
  const kind = account.closed ? "Closed" : latest ? `Valued ${transactionDay(latest.date).toLowerCase()}` : types[account.type] !== account.name ? types[account.type] : undefined;
  const lines = [
    named && kind,
    account.currency !== settings.currency && (account.budgetBalance == null ? "No exchange rate" : `${format(account.budgetBalance)} in ${settings.currency}`),
    account.balance !== account.clearedBalance && `${format(account.balance - account.clearedBalance, account.currency)} pending`,
  ].filter(Boolean).join(", ");
  return <Page bare>
    <Hero caption={named ? account.name : kind} line={lines || undefined} style={{ paddingTop: 8 }}>
      <Figure text={format(account.balance, account.currency)} currency={account.currency} size={46} />
    </Hero>
    {series.data && !series.error ? <History account={account} points={series.data} snapshots={!!latest} /> : <Load error={series.error} retry={series.refetch} />}
    <List inset={MARGIN + 38}>
      <Item icon="list.bullet" title="Transactions" onPress={() => go(`${route}?register=true`)} />
      {investment && <Item icon="chart.pie" title="Holdings" onPress={() => go(`${route}/holdings`)} />}
    </List>
    {owner && <AccountConnection account={account} />}
    {sheet === "edit" && <EditAccount account={account} close={close} />}
    {sheet === "import" && <Import accounts={accounts} accountId={account.id} schwab={investment} close={close} />}
    {sheet === "value" && <RecordValue account={account} close={close} />}
  </Page>;
}

function EditAccount({ account, close }: { account: Account; close(): void }) {
  const { api, notify, go } = useMoney();
  const [name, set] = useState(account.name);
  const counts = useRead<{ total: number }>(`/transactions?accountId=${account.id}&limit=1`);
  const { busy, run } = useAction();
  const route = `/accounts/${account.id}`;
  const toggle = async (closed: boolean) => { await api(route, { method: "PATCH", body: { closed } }); };
  return <Sheet title="Edit Account" onClose={close} dirty={name !== account.name} disabled={!name.trim() || busy} onSave={async () => {
    await api(route, { method: "PATCH", body: { name: name.trim() } }); close();
  }}>
    <View style={styles.lead}>
      <TextInput accessibilityLabel="Account name" placeholder="Account Name" placeholderTextColor={C.tertiary} value={name} onChangeText={set}
        returnKeyType="done" selectionColor={C.tint} maxFontSizeMultiplier={1.3} style={styles.naming} />
      <Text style={styles.hint}>{counts.data ? `${counts.data.total.toLocaleString("en")} ${counts.data.total === 1 ? "transaction" : "transactions"}` : " "}</Text>
    </View>
    <Group>
      <Button title={account.closed ? "Reopen Account" : "Close Account"} disabled={busy || name !== account.name} onPress={() => run(async () => {
        await toggle(!account.closed); close(); notify(account.closed ? "Account reopened" : "Account closed", () => toggle(account.closed));
      })} />
      <Button title="Delete Account" destructive disabled={busy} onPress={() => confirm(`Delete ${account.name}?`,
        `${counts.data ? `This deletes ${counts.data.total} ${counts.data.total === 1 ? "transaction" : "transactions"}.` : "This deletes its transactions."} Transfers in other accounts become ordinary entries. This can’t be undone.`, "Delete", () => run(async () => {
          await api(route, { method: "DELETE" }); close(); go("/accounts");
        }))} />
    </Group>
  </Sheet>;
}

function RecordValue({ account, close }: { account: Account; close(): void }) {
  const { settings, api } = useMoney();
  const [initial] = useState(() => ({ date: today(settings), text: decimal(account.balance, account.currency) }));
  const [date, set] = useState(initial.date);
  const [text, enter] = useState(initial.text);
  return <Sheet title="Record Value" onClose={close} dirty={date !== initial.date || text !== initial.text} onSave={async () => {
    const value = minor(text, account.currency);
    if (value == null) throw new Error("Enter an account value.");
    await api(`/accounts/${account.id}/values`, { method: "PUT", body: { date, value } }); close();
  }}>
    <View style={styles.lead}>
      <Text numberOfLines={2} style={styles.naming}>{account.name}</Text>
      <AmountField value={text} set={enter} currency={account.currency} autoFocus keyboardType="numbers-and-punctuation" label={`Value in ${account.currency}`} />
      <Text accessibilityElementsHidden style={styles.hint}>What the account is worth on this date</Text>
    </View>
    <Group><DateRow title="Date" value={date} set={set} /></Group>
  </Sheet>;
}

function History({ points, account, snapshots }: { points: AccountValue[]; account: Account; snapshots: boolean }) {
  const { format, settings, go } = useMoney();
  const [range, setRange] = useState(1);
  const [start, opening] = useState<string>();
  const [end, closing] = useState<string>();
  const [width, measure] = useState(300);
  const [scrubbing, scrub] = useState(false);
  if (points.length < 2) return null;
  const current = today(settings);
  const min = range === 2 ? current.slice(0, 4) + "-01-01" : monthsAgo(current, [1, 3, 0, 12, 0][range]);
  const shown = range === 4 ? points : points.filter(item => item.date >= min && item.date <= current);
  const last = shown.find(item => item.date === end) ?? shown.at(-1);
  const first = shown.find(item => item.date === start && last && item.date < last.date) ?? shown[0];
  const low = Math.min(...shown.map(item => item.value));
  const high = Math.max(...shown.map(item => item.value));
  const axis = timeAxis(shown);
  const pointX = (index: number) => 2 + axis[index] * (width - 4);
  const pointY = (value: number) => high === low ? 65 : 118 - 106 * (value - low) / (high - low);
  const pick = (touch: number) => {
    const index = axis.reduce((nearest, _, index) => Math.abs(pointX(index) - touch) < Math.abs(pointX(nearest) - touch) ? index : nearest, 0);
    const date = shown[Math.max(index, 1)].date;
    if (date !== end) { haptic.select(); closing(date); }
  };
  const options = shown.map(item => ({ id: item.date, name: transactionDay(item.date), detail: format(item.value, account.currency) }));
  const from = new Date(fromIsoDay(first?.date ?? current));
  const date = (item: AccountValue) => dayLabel(fromIsoDay(item.date), { day: "numeric", month: "short", year: item.date.slice(0, 4) === current.slice(0, 4) ? undefined : "numeric" });
  return <View style={{ gap: 12, paddingBottom: 12 }}>
    <SegmentedControl style={{ marginHorizontal: MARGIN }} values={snapshots ? ["1M", "3M", "YTD", "1Y", "All"] : ["1M", "3M", "YTD", "1Y"]} selectedIndex={range}
      onChange={event => { setRange(event.nativeEvent.selectedSegmentIndex); opening(undefined); closing(undefined); }} />
    {first && last && first.date < last.date ? <>
      <View accessible accessibilityRole="adjustable" accessibilityLabel={`Balance from ${first.date}, ${format(first.value, account.currency)} to`} accessibilityValue={{ text: `${last.date} ${format(last.value, account.currency)}` }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]} onAccessibilityAction={event => closing(shown[Math.max(1, Math.min(shown.length - 1, shown.indexOf(last) + (event.nativeEvent.actionName === "increment" ? 1 : -1)))].date)}
        onLayout={event => measure(event.nativeEvent.layout.width)} style={{ marginHorizontal: MARGIN, paddingVertical: 6 }}
        onStartShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
        onResponderGrant={event => { scrub(true); pick(event.nativeEvent.locationX); }} onResponderMove={event => pick(event.nativeEvent.locationX)}
        onResponderRelease={() => scrub(false)} onResponderTerminate={() => scrub(false)}>
        <Svg width={width} height={130} pointerEvents="none">
          <Line x1={0} x2={width} y1={pointY(first.value)} y2={pointY(first.value)} stroke={C.separator} strokeDasharray="3 5" />
          <Polyline points={shown.map((item, index) => `${pointX(index)},${pointY(item.value)}`).join(" ")} fill="none" stroke={C.label} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {(scrubbing || end) && <>
            <Line x1={pointX(shown.indexOf(last))} x2={pointX(shown.indexOf(last))} y1={0} y2={130} stroke={C.secondary} strokeWidth={1} />
            <Circle cx={pointX(shown.indexOf(last))} cy={pointY(last.value)} r={4.5} fill={C.label} stroke={C.bg} strokeWidth={2} />
          </>}
        </Svg>
      </View>
      <Group plain>
        <Picker title="Opening" subtitle={date(first)} display={format(first.value, account.currency)} choices={options.filter(item => item.id < last.date)} value={first.date} set={opening} />
        <Picker title="Closing" subtitle={date(last)} display={format(last.value, account.currency)} choices={options.filter(item => item.id > first.date)} value={last.date} set={closing} />
        <Row title={snapshots ? "Value change" : "Balance change"} subtitle={snapshots && first.value > 0 ? `${((last.value / first.value - 1) * 100).toFixed(1)}% change, not return` : undefined}
          value={format(last.value - first.value, account.currency, true)} onPress={() => go(`/accounts/${account.id}?from=${isoDay(from.setDate(from.getDate() + 1))}&to=${last.date}`)} />
      </Group>
    </> : <Text style={[styles.label, { marginHorizontal: MARGIN }]}>Choose a longer range to compare balances.</Text>}
  </View>;
}

function Holdings({ account }: { account: Account }) {
  const { format, refresh } = useMoney();
  const holdings = useRead<Holding[]>(`/accounts/${account.id}/holdings`);
  const values = useRead<AccountValue[]>(`/accounts/${account.id}/values`);
  const { bottom } = useSafeAreaInsets();
  const [asset, choose] = useState<string | null>(null);
  const [detail, open] = useState<Holding>();
  useBar({ title: "Holdings" });
  if (!holdings.data) return <Load error={holdings.error} retry={holdings.refetch} />;
  const all = holdings.data;
  const summary = holdingSummary(all, values.data?.at(-1));
  const filtered = summary && asset && all.some(item => item.assetClass === asset) ? all.filter(item => item.assetClass === asset) : all;
  const amount = (value: number) => format(value, account.currency);
  return <View style={{ flex: 1, backgroundColor: C.bg }}>
    <FlatList data={filtered} contentContainerStyle={{ paddingBottom: bottom + 24 }}
      refreshing={holdings.isRefetching} onRefresh={refresh} ListHeaderComponent={<View style={{ paddingBottom: 6 }}>
        {all.length > 0 && !summary && <Text style={[type.subhead, { marginHorizontal: MARGIN, paddingTop: 8 }]}>Holdings from different dates</Text>}
        {summary && <><Hero caption={`${account.name}, valued ${transactionDay(summary.date).toLowerCase()}`} style={{ paddingTop: 8 }}
          line={summary.difference ? `Account value less holdings: ${amount(summary.difference)}. Weights use holdings only.` : undefined}>
          <Figure text={amount(summary.total)} currency={account.currency} />
        </Hero>
          <Group plain><Picker title="Allocation" value={asset} set={choose} choices={[{ id: null, name: "All" }, ...Array.from(new Set(all.map(item => item.assetClass)), id => ({
            id, name: id.toUpperCase(), detail: amount(all.filter(item => item.assetClass === id).reduce((sum, item) => sum + item.value, 0)),
          }))]} /></Group></>}
      </View>} ListEmptyComponent={<Item title="No Holdings Reported" />}
      ItemSeparatorComponent={() => <View style={{ height: StyleSheet.hairlineWidth, marginLeft: MARGIN, backgroundColor: C.separator }} />}
      renderItem={({ item }) => <Item title={item.symbol} subtitle={item.name} value={amount(item.value)} onPress={() => open(item)} />} />
    {detail && <Sheet title={detail.symbol} onClose={() => open(undefined)}><Group title={detail.name}>
      <Row title="Value" value={amount(detail.value)} />
      <Row title="Quantity" value={String(detail.quantity)} />
      <Row title="Unit price" value={format(Math.round(detail.price * 10 ** digits(detail.currency)), detail.currency)} />
      {summary && summary.total > 0 && detail.asOf === summary.date && <Row title="Weight" value={`${(100 * detail.value / summary.total).toFixed(1)}%`} />}
      {detail.costBasis != null && <Row title="Cost basis" value={amount(detail.costBasis)} />}
      {detail.unrealizedPnl != null && <Row title="Unrealized gain" value={amount(detail.unrealizedPnl)} />}
      <Row title="As of" value={detail.asOf} />
    </Group></Sheet>}
  </View>;
}

const styles = StyleSheet.create({
  lead: { alignItems: "center", gap: 6, paddingHorizontal: MARGIN, paddingTop: 12, paddingBottom: 10 },
  hint: { fontSize: 15, color: support, textAlign: "center" },
  naming: { color: C.label, fontWeight: "600", fontSize: 20, textAlign: "center", alignSelf: "stretch", padding: 0 },
  root: { flex: 1, flexDirection: "row" }, head: { gap: 6, paddingHorizontal: 4 },
  account: { paddingHorizontal: MARGIN, paddingVertical: 10, minHeight: 60, flexDirection: "row", alignItems: "center", gap: 12 },
  block: { paddingHorizontal: MARGIN, paddingVertical: 14, flexDirection: "row", alignItems: "center", gap: 12 },
  groupTitle: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", marginHorizontal: 16, gap: 4 },
  caption: { fontSize: 15, fontWeight: "600", color: C.label, opacity: 0.72 },
  label: { fontSize: 15, color: C.label, opacity: 0.75 }, name: { fontSize: 17, color: C.label, fontWeight: "500" },
  balance: { fontSize: 36, letterSpacing: -1, fontWeight: "600" },
});

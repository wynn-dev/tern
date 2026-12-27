import { SymbolView } from "expo-symbols";
import { useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Line, Polyline } from "react-native-svg";
import { AccountDot } from "@/components/AccountDot";
import { C } from "@/components/theme";
import { shapeAt } from "@/lib/accountMark";
import { haptic } from "@/lib/haptics";
import { dayLabel, fromIsoDay, isoDay } from "@/lib/calendar";
import type { Account, AccountType, AccountValue, Holding, NewAccount } from "../../../money/src/shared/types";
import { AccountConnection } from "./Connections";
import { confirm, DateRow, Picker, SegmentedControl, SwitchRow, useAction } from "./Controls";
import { decimal, digits, minor, today } from "./data";
import { transactionDay } from "./format";
import { Import } from "./Import";
import { accountGroups, grouping, holdingSummary, subtotal, timeAxis } from "./ledger";
import { accountColor, AmountField, DayHeader, Figure, Hero, Item, List, MARGIN, support, TextAction, tone, type } from "./design";
import { Button, Field, Group, Load, Page, Row, Sheet, useBar, useMoney, useRead, type BarItem } from "./native";
import { Register } from "./Transactions";

export const currencies = "EUR USD GBP CHF SEK NOK DKK ISK PLN CZK HUF RON BGN TRY JPY CNY HKD SGD KRW INR IDR MYR PHP THB AUD NZD CAD MXN BRL ILS ZAR".split(" ").map(name => ({ name, id: name }));
const types = { checking: "Checking", savings: "Savings", credit: "Credit card", cash: "Cash", investment: "Investment", loan: "Loan" };
const providers = { enablebanking: "Enable Banking", ibkr: "Interactive Brokers", snaptrade: "SnapTrade" };

export function Accounts() {
  const { path, go, back, owner, settings, format } = useMoney();
  const id = Number(path.split("?")[0].split("/")[2]);
  const query = new URLSearchParams(path.split("?")[1]);
  const [adding, add] = useState(query.get("add"));
  const [groupBy, setGroup] = useState<typeof grouping[number]>("Type");
  const accounts = useRead<Account[]>("/accounts");
  const active = accounts.data?.filter(item => !item.closed) ?? [];
  const start = () => add(owner ? "choose" : "manual");
  useBar(id || !accounts.data ? null : { title: "Accounts", items: [
    ...(active.length > 1 ? [{ key: "group", label: "Group By", icon: "line.3.horizontal.decrease" as const, items: grouping.map(name => ({
      key: `by-${name}`, label: name, on: name === groupBy, onPress: () => setGroup(name) })) }] : []),
    "space", { key: "add", label: "Add Account", icon: "plus", onPress: start },
  ] });
  if (!accounts.data) return <Load error={accounts.error} retry={accounts.refetch} />;
  const all = accounts.data;
  const account = all.find(item => item.id === id);
  if (account && path.endsWith("/holdings")) return <Holdings account={account} />;
  if (account && path.endsWith("/history")) return <Balance account={account} />;
  if (account) return <Ledger key={account.id} account={account} accounts={all} />;
  if (id) return accounts.isFetching ? <Load /> : <Page title="Account Unavailable">
    {accounts.error && <Load error={accounts.error} retry={accounts.refetch} />}
    <Button title="Go Back" onPress={back} />
  </Page>;
  const total = subtotal(active, false);
  const close = () => { add(null); if (query.has("add")) go("/accounts", { replace: true }); };
  const worth = `${total.missing ? "Known balances" : "Net worth"}${active.some(item => item.currency !== settings.currency) ? ` in ${settings.currency}` : ""}`;
  return <Page bare>
    {active.length > 0 && <Item title={worth} titleStyle={{ fontWeight: "600" }} style={{ minHeight: 60 }}
      subtitle={total.missing ? <Text style={[type.subhead, { color: tone.warning }]}>{`Missing rates for ${total.missing} ${total.missing === 1 ? "account" : "accounts"}`}</Text> :
        `Across ${active.length} ${active.length === 1 ? "account" : "accounts"}`}
      value={total.amount != null && <Figure text={format(total.amount)} currency={settings.currency} size={22} />} hint="Opens the net worth report" onPress={() => go("/reports/net-worth")} />}
    {!all.length && <TextAction title="Add Account" icon="plus" onPress={start} />}
    {accountGroups(all, groupBy).map(({ items, title }) => {
      const native = groupBy === "Currency";
      const { amount, missing } = subtotal(items, native);
      const sum = !items[0].closed && items.length > 1 ? `${missing && amount != null ? "Known " : ""}${amount == null ? "—" : format(amount, native ? title : undefined)}` : undefined;
      return <View key={title}>
        <DayHeader title={title} detail={sum} />
        <List inset={MARGIN + 22}>{items.map(item => <AccountRow key={item.id} item={item} onPress={() => go(`/accounts/${item.id}`)} />)}</List>
      </View>;
    })}
    {adding && <AddAccount step={owner ? adding : "manual"} set={add} close={close} />}
  </Page>;
}

/** Three months of an account: its valuations for an investment that has them, else its balance day by day. */
function useTrend(item: Account) {
  const { settings, format } = useMoney();
  const investment = item.type === "investment";
  const values = useRead<AccountValue[]>(investment ? `/accounts/${item.id}/values` : null);
  const balances = useRead<AccountValue[]>(!investment || values.data?.length === 0 ? `/accounts/${item.id}/balances` : null);
  const history = investment && values.data?.length !== 0 ? values : balances;
  const current = today(settings);
  const min = monthsAgo(current, 3);
  const points = history.data?.filter(point => point.date >= min && point.date <= current) ?? [];
  const change = points.length > 1 ? points[points.length - 1].value - points[0].value : null;
  const valued = values.data?.at(-1);
  return { points, error: history.error, change: change == null ? undefined : `${format(change, item.currency, true)} in 3 months`,
    valued: valued ? `Valued ${transactionDay(valued.date).toLowerCase()}` : investment && values.data ? "No valuation" : undefined };
}

/** Where a balance has been, as a line with no axes: its figure stands beside it. */
function Spark({ points, width, height }: { points: AccountValue[]; width: number; height: number }) {
  if (points.length < 2) return null;
  const axis = timeAxis(points);
  const low = Math.min(...points.map(point => point.value));
  const high = Math.max(...points.map(point => point.value));
  return <Svg width={width} height={height} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Polyline points={points.map((point, index) => `${1 + (width - 2) * axis[index]},${high === low ? height / 2 : height - 2 - (height - 4) * (point.value - low) / (high - low)}`).join(" ")}
      stroke={support} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" fill="none" />
  </Svg>;
}

function AccountRow({ item, onPress }: { item: Account; onPress(): void }) {
  const { settings, format } = useMoney();
  const { points, change, valued, error } = useTrend(item);
  // at accessibility text sizes the balance goes under the name and the line gives up its room
  const { fontScale, width } = useWindowDimensions();
  const big = fontScale >= 1.35;
  const foreign = item.currency !== settings.currency;
  const kind = error ? "History unavailable" : valued ?? (item.provider ? providers[item.provider] : !item.onBudget ? "Tracking only" : types[item.type] !== item.name ? types[item.type] : undefined);
  const rate = foreign ? item.budgetBalance == null ? "no exchange rate" : `${format(item.budgetBalance)} in ${settings.currency}` : undefined;
  const line = [kind, rate].filter(Boolean).join(", ");
  const name = <Text numberOfLines={big ? 2 : 1} style={[type.body, { fontWeight: "500" }, !big && { flex: 1 }]}>{item.name}</Text>;
  const kindly = line ? <Text numberOfLines={big ? 3 : 2} style={[type.subhead, !big && { flex: 1 }]}>{line}</Text> : null;
  const balance = <Text numberOfLines={1} style={type.figure}>{format(item.balance, item.currency)}</Text>;
  const moved = change && <Text numberOfLines={1} style={[type.footnote, { fontVariant: ["tabular-nums"] }]}>{change}</Text>;
  return <Pressable accessibilityRole="button" accessibilityLabel={[item.name, format(item.balance, item.currency), line, change].filter(Boolean).join(", ")} onPress={onPress}
    style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]}>
    <AccountDot color={accountColor(item.id)} shape={shapeAt(item.id - 1)} size={10} style={{ alignSelf: "flex-start", marginTop: big ? 12 : 6 }} />
    <View style={{ flex: 1, gap: 2 }}>
      {big ? <>{name}{kindly}{balance}{moved}</> : <>
        <View style={styles.side}>{name}{balance}</View>
        <View style={styles.side}>{kindly ?? <View style={{ flex: 1 }} />}<Spark points={points} width={width >= 600 ? 72 : 34} height={14} />{moved}</View>
      </>}
    </View>
  </Pressable>;
}

type SheetName = "edit" | "import" | "value" | undefined;

/**
 * An account opens on its entries, as a mailbox does on its mail: the same register, under the balance and where it has
 * been lately. The full balance history is a tap on that line.
 */
function Ledger({ account, accounts }: { account: Account; accounts: Account[] }) {
  const { path, owner } = useMoney();
  const query = new URLSearchParams(path.split("?")[1]);
  const [sheet, show] = useState<SheetName>(query.get("import") === "schwab" ? "import" : undefined);
  const investment = account.type === "investment";
  const close = () => show(undefined);
  const options: BarItem[] = [
    { key: "edit-account", label: "Edit Account", icon: "building.columns", onPress: () => show("edit") },
    { key: "value", label: "Record Value", icon: "chart.line.uptrend.xyaxis", hidden: !(investment && !account.provider), onPress: () => show("value") },
    { key: "schwab", label: "Import Schwab Files", icon: "square.and.arrow.down", hidden: !(owner && investment && !account.provider && account.currency === "USD"), onPress: () => show("import") },
  ];
  // a balance change's own entries are dated, and answer for that change rather than for the account
  const dated = query.has("from") || query.has("to");
  return <>
    <Register accounts={accounts} account={account} options={options} lead={dated ? undefined : <AccountLead account={account} />} />
    {sheet === "edit" && <EditAccount account={account} close={close} />}
    {sheet === "import" && <Import accounts={accounts} accountId={account.id} schwab={investment} close={close} />}
    {sheet === "value" && <RecordValue account={account} close={close} />}
  </>;
}

/** What qualifies a balance: that it's closed or valued, what it is in your own currency, what's still pending. */
function useStanding(account: Account, valued?: string) {
  const { format, settings } = useMoney();
  return [account.closed ? "Closed" : valued,
    account.currency !== settings.currency && (account.budgetBalance == null ? "No exchange rate" : `${format(account.budgetBalance)} in ${settings.currency}`),
    account.balance !== account.clearedBalance && `${format(account.balance - account.clearedBalance, account.currency)} pending`,
  ].filter(Boolean).join(", ");
}

function AccountLead({ account }: { account: Account }) {
  const { go, format } = useMoney();
  const { points, change, valued, error } = useTrend(account);
  const standing = useStanding(account, valued);
  const big = useWindowDimensions().fontScale >= 1.35;
  const balance = format(account.balance, account.currency);
  return <View style={{ paddingBottom: 6 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={["Balance", balance, standing, change].filter(Boolean).join(", ")} accessibilityHint="Opens its balance history"
      onPress={() => go(`/accounts/${account.id}/history`)} style={({ pressed }) => [styles.lead, big && { flexDirection: "column", alignItems: "flex-start" }, pressed && { backgroundColor: C.selected }]}>
      <View style={{ flexShrink: 1, flexGrow: big ? 0 : 1, gap: 2 }}>
        <Figure text={balance} currency={account.currency} size={30} />
        {standing || error ? <Text style={type.subhead}>{error ? "History unavailable" : standing}</Text> : null}
      </View>
      <View style={{ alignItems: big ? "flex-start" : "flex-end", gap: 4 }}>
        <Spark points={points} width={96} height={30} />
        {change ? <Text style={[type.footnote, { fontVariant: ["tabular-nums"] }]}>{change}</Text> : null}
      </View>
      {!big && <SymbolView name="chevron.right" size={13} weight="semibold" tintColor={C.tertiary} accessibilityElementsHidden importantForAccessibility="no" />}
    </Pressable>
    {account.type === "investment" && <Item title="Holdings" onPress={() => go(`/accounts/${account.id}/holdings`)} />}
  </View>;
}

/** An account's balance over time, and where it comes from. */
function Balance({ account }: { account: Account }) {
  const { owner, format, go } = useMoney();
  const route = `/accounts/${account.id}`;
  const values = useRead<AccountValue[]>(`${route}/values`);
  const balances = useRead<AccountValue[]>(!values.data?.length ? `${route}/balances` : null);
  const latest = values.data?.at(-1);
  const series = !values.data || latest ? values : balances;
  const standing = useStanding(account, latest && `Valued ${transactionDay(latest.date).toLowerCase()}`);
  return <Page title={account.name}>
    <Hero line={standing || undefined} style={{ paddingTop: 8 }}>
      <Figure text={format(account.balance, account.currency)} currency={account.currency} size={30} />
    </Hero>
    {series.data && !series.error ? <History account={account} points={series.data} snapshots={!!latest} /> : <Load error={series.error} retry={series.refetch} />}
    {account.type === "investment" && <Item title="Holdings" onPress={() => go(`${route}/holdings`)} />}
    {owner && <AccountConnection account={account} />}
  </Page>;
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
    {!schwab && <View style={styles.form}>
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
    <View style={styles.form}>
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
    <View style={styles.form}>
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
    </> : <Text style={[type.subhead, { marginHorizontal: MARGIN }]}>Choose a longer range to compare balances.</Text>}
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
  naming: { color: C.label, fontWeight: "600", fontSize: 20, alignSelf: "stretch", padding: 0 },
  form: { gap: 6, paddingHorizontal: MARGIN, paddingTop: 12, paddingBottom: 10 },
  hint: { fontSize: 15, color: support },
  side: { flexDirection: "row", alignItems: "center", gap: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 62, paddingHorizontal: MARGIN, paddingVertical: 10 },
  lead: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: MARGIN, paddingTop: 4, paddingBottom: 10 },
});

import { useState } from "react";
import { ActionSheetIOS, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Line, Polyline } from "react-native-svg";
import { C } from "@/components/theme";
import { dayLabel, fromIsoDay, isoDay } from "@/lib/calendar";
import type { Account, AccountType, AccountValue, Holding, NewAccount } from "../../../money/src/shared/types";
import { AccountConnection } from "./Connections";
import { confirm, DateRow, Picker, SegmentedControl, SwitchRow, useAction } from "./Controls";
import { decimal, digits, minor, today } from "./data";
import { transactionDay } from "./format";
import { Import } from "./Import";
import { accountGroups, grouping, holdingSummary, subtotal, timeAxis } from "./ledger";
import { Amount, Button, Field, Group, Heading, IconButton, Load, Page, Row, Sheet, useMoney, useRead } from "./native";
import { Register } from "./Transactions";

export const currencies = "EUR USD GBP CHF SEK NOK DKK ISK PLN CZK HUF RON BGN TRY JPY CNY HKD SGD KRW INR IDR MYR PHP THB AUD NZD CAD MXN BRL ILS ZAR".split(" ").map(name => ({ name, id: name }));
const types = { checking: "Checking", savings: "Savings", credit: "Credit card", cash: "Cash", investment: "Investment", loan: "Loan" };
const providers = { enablebanking: "Enable Banking", ibkr: "Interactive Brokers", snaptrade: "SnapTrade" };

export function Accounts() {
  const { path, go, back, owner, settings, format, active: isActive } = useMoney();
  const id = Number(path.split("?")[0].split("/")[2]);
  const query = new URLSearchParams(path.split("?")[1]);
  const register = query.has("from") || query.has("to") || query.has("register");
  const [adding, add] = useState(query.get("add"));
  const [groupBy, setGroup] = useState<typeof grouping[number]>("Type");
  const [width, setWidth] = useState(0);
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
  const groupAccounts = () => ActionSheetIOS.showActionSheetWithOptions({
    title: "Group Accounts By", options: [...grouping, "Cancel"], cancelButtonIndex: grouping.length,
  }, index => { if (isActive() && grouping[index]) setGroup(grouping[index]); });
  const close = () => { add(null); if (query.has("add")) go("/accounts", { replace: true }); };
  return <View style={styles.root} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    {(!account || split) && <View style={account ? { width: Math.min(330, width * 0.43) } : { flex: 1 }}>
      <Page title="Accounts" action={<View style={{ flexDirection: "row" }}>
        {active.length > 1 && <IconButton title={`Group Accounts by ${groupBy}`} icon="arrow.up.arrow.down" onPress={groupAccounts} />}
        <IconButton title="Add Account" icon="plus" onPress={() => add(owner ? "choose" : "manual")} />
      </View>}>
        {active.length > 0 && <View style={styles.head}>
          <Text style={styles.label}>{total.missing ? "Known balances" : "Net worth"}{active.some(item => item.currency !== settings.currency) ? ` in ${settings.currency}` : ""}</Text>
          {total.amount != null && <Amount amount={total.amount} style={styles.balance} />}
          {!!total.missing && <Text style={styles.label}>Missing rates for {total.missing} {total.missing === 1 ? "account" : "accounts"}</Text>}
        </View>}
        {!all.length && <Group><Button title="Add Account" icon="plus" onPress={() => add(owner ? "choose" : "manual")} /></Group>}
        {accountGroups(all, groupBy).map(({ items, title }) => {
          const native = groupBy === "Currency";
          const { amount, missing } = subtotal(items, native);
          return <View style={{ gap: 7 }} key={title}>
            <View style={styles.groupTitle}>
              <Text accessibilityRole="header" style={styles.caption}>{title}</Text>
              {!items[0].closed && items.length > 1 && <Text style={styles.caption}>{missing && amount != null ? "Known " : ""}{amount == null ? "—" : format(amount, native ? title : undefined)}</Text>}
            </View>
            <Group>{items.map(item => <AccountRow key={item.id} item={item} selected={id === item.id} compact={!!account} wide={split && !account}
              onPress={() => go(`/accounts/${item.id}`, { replace: !!account })} />)}</Group>
          </View>;
        })}
      </Page>
    </View>}
    {account && <View style={{ flex: 1, borderLeftColor: C.separator, borderLeftWidth: split ? StyleSheet.hairlineWidth : 0 }}>
      <AccountDetail key={account.id} account={account} accounts={all} />
    </View>}
    {adding && <AddAccount step={owner ? adding : "manual"} set={add} close={close} />}
  </View>;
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
  const subtitle = history.error ? "History unavailable" : valued ? `Valued ${transactionDay(valued.date)}` : investment && values.data ? "No valuation" :
    item.provider ? providers[item.provider] : !item.onBudget ? "Tracking only" : types[item.type] !== item.name ? types[item.type] : undefined;
  const foreign = item.currency !== settings.currency;
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    style={({ pressed }) => [styles.account, (pressed || selected) && { backgroundColor: C.selected }]}>
    <View style={{ flex: 1, gap: 3 }}>
      <Text style={styles.name}>{item.name}</Text>
      {subtitle && !compact && <Text style={styles.label}>{subtitle}</Text>}
      {compact && <Amount amount={item.balance} currency={item.currency} style={styles.label} />}
    </View>
    {change != null && <View accessible accessibilityLabel={`Three months, ${format(change, item.currency, true)}`} style={{ alignItems: "center", gap: 3 }}>
      <Svg height={28} width={wide ? 100 : 56} viewBox="0 0 100 28" preserveAspectRatio="none">
        <Polyline points={points.map((point, index) => `${2 + 96 * axis[index]},${high === low ? 14 : 25 - 22 * (point.value - low) / (high - low)}`).join(" ")}
          stroke={C.label} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" fill="none" />
      </Svg>
      {wide && <Text style={[styles.label, { fontSize: 13 }]}>{format(change, item.currency, true)} in 3M</Text>}
    </View>}
    {!compact && <View style={{ alignItems: "flex-end", gap: 3, minWidth: wide ? 144 : undefined, maxWidth: "42%" }}>
      <Amount amount={item.balance} currency={item.currency} style={{ fontWeight: "500" }} />
      {foreign && <Text style={styles.label}>{item.budgetBalance == null ? "No rate" : format(item.budgetBalance)}</Text>}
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
  const connect = (provider: string) => { close(); go(`/settings?section=connections#${provider}`); };
  if (step === "choose" || step === "bank") return <Sheet title="Add Account" onClose={close}>
    <Group>
      <Row icon="pencil" title="Add Manually" onPress={() => set("manual")} />
      <Row icon="building.columns" title="Connect a Bank" onPress={() => connect("enable-banking")} />
    </Group>
    <Group title="Investments">
      <Row title="Interactive Brokers" onPress={() => connect("ibkr")} />
      <Row title="SnapTrade" subtitle="Schwab, tastytrade and more" onPress={() => connect("snaptrade")} />
      <Row title="Schwab Files" onPress={() => set("schwab")} />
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
    <Group footer={schwab ? "A USD investment account for your exported files." : undefined}>
      <Field label="Name" autoFocus placeholder="Account name" value={name} onChangeText={rename} />
      {!schwab && <Picker title="Type" value={type} choices={(Object.keys(types) as AccountType[]).map(id => ({ id, name: types[id] }))}
        set={value => { select(value); include(!["investment", "loan"].includes(value)); }} />}
      {!schwab && <Picker title="Currency" value={currency} choices={currencies} set={setCurrency} />}
      {!schwab && currency === settings.currency && <SwitchRow title="On budget" value={budget} set={include} />}
    </Group>
    {!schwab && <Group title="Opening balance">
      <Field label={currency} value={balance} onChangeText={enter} keyboardType="decimal-pad" placeholder="0" />
      <SwitchRow title="Negative balance" value={negative} set={negate} />
      <DateRow title="Date" value={date} set={choose} />
    </Group>}
  </Sheet>;
}

function AccountDetail({ account, accounts }: { account: Account; accounts: Account[] }) {
  const { owner, format, settings, go, path } = useMoney();
  const [sheet, show] = useState<"edit" | "import" | "value" | undefined>(path.includes("import=schwab") ? "import" : undefined);
  const route = `/accounts/${account.id}`;
  const investment = account.type === "investment";
  const values = useRead<AccountValue[]>(`${route}/values`);
  const balances = useRead<AccountValue[]>(!values.data?.length ? `${route}/balances` : null);
  const latest = values.data?.at(-1);
  const series = !values.data || latest ? values : balances;
  const close = () => show(undefined);
  return <Page title={account.name} action={<IconButton title="Account Options" icon="ellipsis" onPress={() => show("edit")} />}>
    <View style={styles.head}>
      <Text style={styles.label}>{account.closed ? "Closed" : latest ? `Valued ${transactionDay(latest.date)}` : types[account.type]}</Text>
      <Amount amount={account.balance} currency={account.currency} style={styles.balance} />
      {account.currency !== settings.currency && <Text style={styles.label}>{account.budgetBalance == null ? "No exchange rate" : format(account.budgetBalance)}</Text>}
      {account.balance !== account.clearedBalance && <Text style={styles.label}>{format(account.clearedBalance, account.currency)} cleared, {format(account.balance - account.clearedBalance, account.currency)} pending</Text>}
    </View>
    {series.data && !series.error ? <History account={account} points={series.data} snapshots={!!latest} /> : <Load error={series.error} retry={series.refetch} />}
    <Group>
      <Row title="Transactions" icon="arrow.left.arrow.right" onPress={() => go(`${route}?register=true`)} />
      {investment && <Row title="Holdings" icon="chart.pie" onPress={() => go(`${route}/holdings`)} />}
      {investment && !account.provider && <Row title="Record Value" icon="chart.line.uptrend.xyaxis" onPress={() => show("value")} />}
      {owner && (!investment || (!account.provider && account.currency === "USD")) && <Row title={investment ? "Import Schwab Files" : "Import CSV"} icon="square.and.arrow.down" onPress={() => show("import")} />}
    </Group>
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
    <Group><Field label="Name" value={name} onChangeText={set} /></Group>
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
  }}><Group><DateRow title="Date" value={date} set={set} /><Field label={account.currency} keyboardType="numbers-and-punctuation" value={text} onChangeText={enter} /></Group></Sheet>;
}

function History({ points, account, snapshots }: { points: AccountValue[]; account: Account; snapshots: boolean }) {
  const { format, settings, go } = useMoney();
  const [range, setRange] = useState(1);
  const [start, opening] = useState<string>();
  const [end, closing] = useState<string>();
  const [width, measure] = useState(300);
  if (points.length < 2) return null;
  const current = today(settings);
  const min = range === 2 ? current.slice(0, 4) + "-01-01" : monthsAgo(current, [1, 3, 0, 12, 0][range]);
  const shown = range === 4 ? points : points.filter(item => item.date >= min && item.date <= current);
  const last = shown.find(item => item.date === end) ?? shown.at(-1);
  const first = shown.find(item => item.date === start && last && item.date < last.date) ?? shown[0];
  const low = Math.min(...shown.map(item => item.value));
  const high = Math.max(...shown.map(item => item.value));
  const axis = timeAxis(shown);
  const pointX = (index: number) => 6 + axis[index] * (width - 12);
  const pointY = (value: number) => high === low ? 65 : 118 - 106 * (value - low) / (high - low);
  const options = shown.map(item => ({ id: item.date, name: transactionDay(item.date), detail: format(item.value, account.currency) }));
  const from = new Date(fromIsoDay(first?.date ?? current));
  const date = (item: AccountValue) => dayLabel(fromIsoDay(item.date), { day: "numeric", month: "short", year: item.date.slice(0, 4) === current.slice(0, 4) ? undefined : "numeric" });
  return <View style={{ gap: 12 }}>
    <SegmentedControl values={snapshots ? ["1M", "3M", "YTD", "1Y", "All"] : ["1M", "3M", "YTD", "1Y"]} selectedIndex={range}
      onChange={event => { setRange(event.nativeEvent.selectedSegmentIndex); opening(undefined); closing(undefined); }} />
    {first && last && first.date < last.date ? <>
      <Pressable accessibilityRole="adjustable" accessibilityLabel={`Balance from ${first.date}, ${format(first.value, account.currency)} to`} accessibilityValue={{ text: `${last.date} ${format(last.value, account.currency)}` }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]} onAccessibilityAction={event => closing(shown[Math.max(1, Math.min(shown.length - 1, shown.indexOf(last) + (event.nativeEvent.actionName === "increment" ? 1 : -1)))].date)}
        onLayout={event => measure(event.nativeEvent.layout.width)} onPress={event => {
          const touch = event.nativeEvent.locationX;
          const index = axis.reduce((nearest, _, index) => Math.abs(pointX(index) - touch) < Math.abs(pointX(nearest) - touch) ? index : nearest, 0);
          closing(shown[Math.max(index, 1)].date);
        }}>
        <Svg width={width} height={130} pointerEvents="none">
          <Line x1={6} x2={width - 6} y1={pointY(first.value)} y2={pointY(first.value)} stroke={C.separator} strokeDasharray="4 4" />
          <Polyline points={shown.map((item, index) => `${pointX(index)},${pointY(item.value)}`).join(" ")} fill="none" stroke={C.label} strokeWidth={2.5} strokeLinejoin="round" />
          {[first, last].map(item => <Line key={item.date} x1={pointX(shown.indexOf(item))} x2={pointX(shown.indexOf(item))} y1={pointY(item.value)} y2={129} stroke={C.tint} strokeWidth={1} />)}
          {[first, last].map(item => <Circle key={item.date} cx={pointX(shown.indexOf(item))} cy={pointY(item.value)} r={5} fill={C.tint} />)}
        </Svg>
      </Pressable>
      <Group>
        <Picker title="Opening" subtitle={date(first)} display={format(first.value, account.currency)} choices={options.filter(item => item.id < last.date)} value={first.date} set={opening} />
        <Picker title="Closing" subtitle={date(last)} display={format(last.value, account.currency)} choices={options.filter(item => item.id > first.date)} value={last.date} set={closing} />
        <Row title={snapshots ? "Value change" : "Balance change"} subtitle={snapshots && first.value > 0 ? `${((last.value / first.value - 1) * 100).toFixed(1)}% change, not return` : undefined}
          value={format(last.value - first.value, account.currency, true)} onPress={() => go(`/accounts/${account.id}?from=${isoDay(from.setDate(from.getDate() + 1))}&to=${last.date}`)} />
      </Group>
    </> : <Text style={styles.label}>Choose a longer range to compare balances.</Text>}
  </View>;
}

function Holdings({ account }: { account: Account }) {
  const { format, refresh } = useMoney();
  const holdings = useRead<Holding[]>(`/accounts/${account.id}/holdings`);
  const values = useRead<AccountValue[]>(`/accounts/${account.id}/values`);
  const { bottom } = useSafeAreaInsets();
  const [asset, choose] = useState<string | null>(null);
  const [detail, open] = useState<Holding>();
  if (!holdings.data) return <Load error={holdings.error} retry={holdings.refetch} />;
  const all = holdings.data;
  const summary = holdingSummary(all, values.data?.at(-1));
  const filtered = summary && asset && all.some(item => item.assetClass === asset) ? all.filter(item => item.assetClass === asset) : all;
  const amount = (value: number) => format(value, account.currency);
  return <View style={{ flex: 1, backgroundColor: C.bg }}>
    <FlatList data={filtered} contentContainerStyle={{ paddingBottom: bottom + 24 }}
      refreshing={holdings.isRefetching} onRefresh={refresh} ListHeaderComponent={<View style={{ padding: 16, gap: 14 }}>
        <Heading title="Holdings" />
        {all.length > 0 && !summary && <Text style={styles.label}>Holdings from different dates</Text>}
        {summary && <><Text style={styles.label}>{transactionDay(summary.date)}</Text><Amount amount={summary.total} currency={account.currency} style={styles.balance} />
          {!!summary.difference && <Text style={styles.label}>Account value less holdings: {amount(summary.difference)}. Weights use holdings only.</Text>}
          <Picker title="Allocation" value={asset} set={choose} choices={[{ id: null, name: "All" }, ...Array.from(new Set(all.map(item => item.assetClass)), id => ({
            id, name: id.toUpperCase(), detail: amount(all.filter(item => item.assetClass === id).reduce((sum, item) => sum + item.value, 0)),
          }))]} /></>}
      </View>} ListEmptyComponent={<Row title="No Holdings Reported" />} renderItem={({ item }) => <Row title={item.symbol} subtitle={item.name} value={amount(item.value)} onPress={() => open(item)} />} />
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
  root: { flex: 1, flexDirection: "row" }, head: { gap: 6, paddingHorizontal: 4 },
  account: { paddingHorizontal: 16, paddingVertical: 12, minHeight: 62, flexDirection: "row", alignItems: "center", gap: 10 },
  groupTitle: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", marginHorizontal: 16, gap: 4 },
  caption: { fontSize: 15, fontWeight: "600", color: C.label, opacity: 0.72 },
  label: { fontSize: 15, color: C.label, opacity: 0.75 }, name: { fontSize: 17, color: C.label, fontWeight: "500" },
  balance: { fontSize: 36, letterSpacing: -1, fontWeight: "600" },
});

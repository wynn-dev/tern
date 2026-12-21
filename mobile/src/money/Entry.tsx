import { SymbolView } from "expo-symbols";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { haptic } from "@/lib/haptics";
import { C } from "@/components/theme";
import type { HistoryLine } from "../../../money/src/shared/activity";
import type { Account, CategoryGroup, NewTransaction, Page as Result, Payee, Transaction, TransactionPage } from "../../../money/src/shared/types";
import { ChoiceSheet, confirm, DateRow, Picker, SwitchRow, useAction, useDebounce } from "./Controls";
import { decimal, minor, search, today } from "./data";
import { transactionDay } from "./format";
import { formatDayTime } from "./insights/format";
import { sourceName } from "./insights/logic";
import { changes, checkEntries, deletion, takesCategory, transactionTitle } from "./ledger";
import { AmountField, EntryMark, Figure, Hero, Item, List, SectionTitle, support, TextAction, tone, type } from "./design";
import { Button, Field, Group, Load, Page, Row, Sheet, useBar, useMoney, useRead } from "./native";

export function usePayees(text: string) {
  const { api, suspended } = useMoney();
  const term = useDebounce(text.trim());
  const query = useInfiniteQuery({ queryKey: ["/payees", term], enabled: !suspended,
    initialPageParam: 0, queryFn: ({ pageParam, signal }) => api<Result<Payee>>(`/payees${search({ search: term, limit: 80, offset: pageParam })}`, undefined, signal),
    getNextPageParam: (last, _, offset) => last.items.length && offset + last.items.length < last.total ? offset + last.items.length : undefined });
  return { ...query, items: query.data?.pages.flatMap(page => page.items) ?? [],
    more: () => { if (!query.isFetching && query.hasNextPage) void query.fetchNextPage(); } };
}

export function PayeePicker({ onClose, pick, create, exclude }: {
  onClose(): void; pick(value: { id: number | null; name: string }): void; create?: boolean; exclude?: number;
}) {
  const [text, set] = useState("");
  const query = usePayees(text);
  const choose = (value: { id: number | null; name: string }) => { pick(value); onClose(); };
  return <ChoiceSheet title="Payee" onClose={onClose} selected={[]} choices={query.items.filter(item => item.id !== exclude)}
    search={{ value: text, set }} more={query.more} pick={id => choose(query.items.find(item => item.id === id)!)}
    header={<View style={{ paddingBottom: 4 }}>
      {create && !!text.trim() && <TextAction icon="plus.circle.fill" title={`Use “${text.trim()}”`} onPress={() => choose({ id: null, name: text.trim() })} />}
      {!exclude && <TextAction icon="xmark.circle" title="No Payee" onPress={() => choose({ id: null, name: "" })} />}
    </View>}
    footer={(query.isFetching || query.error) && <Load error={query.error} retry={query.refetch} />} />;
}

export function useCategories() {
  const query = useRead<CategoryGroup[]>("/categories");
  const items = query.data?.flatMap(group => group.categories.map(item => ({ ...item, detail: group.name, leading: <EntryMark category={item.name} size={30} /> }))) ?? [];
  return { ...query, items };
}

export function useDeleteEntries(reload?: () => Promise<Transaction[]>) {
  const { api, notify, owner } = useMoney();
  const { run } = useAction();
  return (rows: Transaction[], done: () => void) => run(async () => {
    const { commit, count, message, undo } = await deletion(api, rows, owner ? "owner" : "ledger");
    confirm(`Delete ${count === 1 ? "Transaction" : `${count} Transactions`}?`, message, "Delete", () => run(async () => {
      await commit(reload);
      done();
      notify(count === 1 ? "Transaction deleted" : `${count} transactions deleted`, undo);
    }));
  });
}

export function EntryEditor({ row: original, accounts, accountId, close, next }: {
  row?: Transaction; accounts: Account[]; accountId?: number; close(): void; next?(): void;
}) {
  const { settings, api, notify } = useMoney();
  const [row] = useState(original);
  const source = accounts.find(account => account.id === (row?.accountId ?? accountId)) ?? accounts.find(account => !account.closed);
  const target = accounts.find(account => account.id === row?.transferAccountId);
  const [initial] = useState(() => ({
    date: row?.date ?? today(settings), accountId: source?.id, incoming: (row?.amount ?? -1) > 0,
    value: row && source ? decimal(Math.abs(row.amount), source.currency) : "", notes: row?.notes ?? "",
    categoryId: row?.categoryId ?? null, pending: row?.status === "pending", transferId: row?.transferAccountId ?? null,
    received: row?.transferAmount != null && target ? decimal(Math.abs(row.transferAmount), target.currency) : "",
    payee: { id: row?.payeeId ?? null, name: row?.payeeName ?? "" },
  }));
  const [draft, setDraft] = useState(initial);
  const change = (patch: Partial<typeof initial>) => setDraft(previous => ({ ...previous, ...patch }));
  const [picking, show] = useState(false);
  const categories = useCategories();
  const account = accounts.find(item => item.id === draft.accountId);
  const other = accounts.find(item => item.id === draft.transferId);
  const amount = account && minor(draft.value, account.currency);
  const fx = other && account && other.currency !== account.currency;
  const received = fx ? minor(draft.received, other.currency) : null;
  const quote = useRead<{ amount: number | null }>(fx && amount && !draft.received ? `/fx/convert${search({ amount, from: account!.currency, to: other.currency, date: draft.date })}` : null);
  const last = useRead<TransactionPage>(draft.payee.id && draft.payee.id !== initial.payee.id && !draft.categoryId && !other ? `/transactions?payeeId=${draft.payee.id}&limit=1` : null);
  const recent = last.data?.items[0];
  const save = async (after: () => void) => {
    if (!account || amount == null || amount < 0) throw new Error("Choose an account and enter the amount without a sign.");
    if (draft.transferId && !other) throw new Error("This transfer account is no longer available.");
    const preserveAmount = row && draft.incoming === initial.incoming && draft.received === initial.received &&
      draft.accountId === initial.accountId && draft.transferId === initial.transferId;
    if (fx && !preserveAmount && (received == null || received <= 0)) throw new Error(`Enter the amount in ${other.currency}.`);
    const input: NewTransaction = {
      accountId: account.id, date: draft.date, amount: draft.incoming ? amount : -amount, notes: draft.notes,
      categoryId: draft.categoryId, status: draft.pending ? "pending" : "cleared",
      ...(other ? { transferAccountId: other.id, transferAmount: preserveAmount || received === null ? undefined : draft.incoming ? -received : received } :
        draft.payee.id || !draft.payee.name ? { payeeId: draft.payee.id } : { payeeName: draft.payee.name }),
    };
    if (!row) await api("/transactions", { method: "POST", body: input });
    else {
      const patch = changes(row, input);
      if (Object.keys(patch).length) {
        const path = `/transactions/${row.id}`;
        checkEntries([row], [await api<Transaction>(path)]);
        await api(path, { method: "PATCH", body: patch });
      }
    }
    notify(row ? "Changes saved" : "Transaction added");
    after();
  };
  const canCategorize = account && takesCategory(accounts, account.id, draft.transferId);
  const category = categories.items.find(item => item.id === draft.categoryId)?.name ?? (draft.categoryId != null ? row?.categoryName : undefined);
  return <Sheet plain title={row ? "Edit Transaction" : "New Transaction"} dirty={JSON.stringify(initial) !== JSON.stringify(draft)}
    onClose={close} onSave={() => save(close)} onNext={next && (() => save(next))}>
    <View style={styles.lead}>
      <EntryMark category={other ? "" : category ?? ""} transfer={!!other} uncategorized={!other && !category} size={52} />
      <Text numberOfLines={2} style={[styles.name, !draft.payee.name && !other && { color: support }]}>{other ? `${draft.incoming ? "From" : "To"} ${other.name}` : draft.payee.name || "No payee"}</Text>
      <AmountField value={draft.value} set={value => change({ value })} currency={account?.currency} incoming={draft.incoming}
        flip={() => change({ incoming: !draft.incoming })} autoFocus={!row} />
      <Text accessibilityElementsHidden style={type.subhead}>{draft.incoming ? `Money in to ${account?.name ?? "the account"}` : `Money out of ${account?.name ?? "the account"}`}</Text>
    </View>
    <Group plain>
      {!other && <Row title="Payee" value={draft.payee.name || "None"} onPress={() => show(true)} />}
      {(canCategorize || draft.categoryId != null) && <Picker title="Category" choices={[{ id: null, name: "None", leading: <EntryMark category="" uncategorized size={30} /> }, ...categories.items.filter(item => !item.hidden || item.id === draft.categoryId)]}
        value={draft.categoryId} fallback={row?.categoryName ?? "Choose"} set={categoryId => change({ categoryId })} />}
      {categories.error && <Load error={categories.error} retry={categories.refetch} />}
      {canCategorize && recent?.categoryId && recent.categoryId !== draft.categoryId && <Row icon="clock.arrow.circlepath" color={C.tint} title={`Use ${recent.categoryName}, as last time`}
        onPress={() => { haptic.select(); change({ categoryId: recent.categoryId }); }} />}
    </Group>
    <Group plain footer={row?.transferKept && other ? "The other entry keeps its own date, status and notes." : undefined}>
      <Picker title="Account" value={draft.accountId ?? null} choices={accounts.filter(item => !item.closed || item.id === draft.accountId)}
        set={id => {
          if (!id || id === draft.accountId) return;
          const currency = accounts.find(item => item.id === id)?.currency;
          change({ accountId: id, transferId: id === draft.transferId ? null : draft.transferId,
            ...(currency !== account?.currency && { value: "", received: "" }) });
        }} />
      {!row?.startingBalance && <Picker title={draft.incoming ? "Transfer from" : "Transfer to"} value={draft.transferId}
        choices={[{ id: null, name: "None" }, ...accounts.filter(item => item.id !== draft.accountId && (!item.closed || item.id === draft.transferId))]}
        set={transferId => { if (transferId !== draft.transferId) change({ transferId, received: "", categoryId: null }); }} />}
      {fx && <Field label={other.currency} keyboardType="decimal-pad" value={draft.received} placeholder="Amount" onChangeText={received => change({ received })} />}
      {fx && quote.data?.amount != null && <Button title={`Use estimate: ${decimal(quote.data.amount, other.currency)} ${other.currency}`}
        onPress={() => change({ received: decimal(quote.data!.amount!, other.currency) })} />}
      <DateRow title="Date" value={draft.date} set={date => change({ date })} />
      <SwitchRow title="Pending" value={draft.pending} set={pending => change({ pending })} />
    </Group>
    <Group plain title="Notes"><Field label="" accessibilityLabel="Notes" value={draft.notes} placeholder="Add a note" multiline onChangeText={notes => change({ notes })} /></Group>
    {picking && <PayeePicker create onClose={() => show(false)} pick={payee => change({ payee: { id: payee.id, name: payee.name } })} />}
  </Sheet>;
}

export function Entry({ id, close, split }: { id: number; close?: () => void; split?: boolean }) {
  const { go, back, format } = useMoney();
  const [edit, show] = useState(false);
  const accounts = useRead<Account[]>("/accounts");
  const entry = useRead<Transaction>(`/transactions/${id}`);
  const history = useRead<HistoryLine[]>(`/activity/transactions/${id}`);
  const remove = useDeleteEntries();
  const row = entry.data;
  // its own bar, folded or on its own; beside the register unfolded the bar stays the register's
  useBar(split || !row || !accounts.data?.some(item => item.id === row.accountId) ? null : { title: "", items: [
    { key: "delete", label: "Delete Transaction", icon: "trash", onPress: () => remove([row], close ?? back) },
    "space",
    { key: "edit", label: "Edit", icon: "pencil", onPress: () => show(true) },
  ] });
  if (!row || !accounts.data) return <Load error={entry.error ?? accounts.error} retry={() => { void entry.refetch(); void accounts.refetch(); }} />;
  const currency = (key: number) => accounts.data?.find(item => item.id === key)?.currency;
  const unit = currency(row.accountId);
  // the account went away (deleted here or on the computer) while this entry was still cached
  if (!unit) return <Load error={new Error("This transaction’s account no longer exists.")} retry={() => { void entry.refetch(); void accounts.refetch(); }} />;
  const name = transactionTitle(row);
  const label = row.transferId ? row.categoryName ?? "Transfer" : row.categoryName ?? "";
  const uncategorized = !row.transferId && !row.categoryName && takesCategory(accounts.data, row.accountId, row.transferAccountId);
  return <Page bare>
    {split && <View style={styles.split}>
      <TextAction title="Edit" onPress={() => show(true)} />
      <View style={{ flex: 1 }} />
      <TextAction title="Close" onPress={close!} />
    </View>}
    <Hero align="center" style={{ paddingTop: 18, paddingBottom: 24, gap: 4 }}>
      <View style={{ marginBottom: 10 }}><EntryMark size={60} category={label} transfer={!!row.transferId} uncategorized={uncategorized} /></View>
      <Text numberOfLines={2} style={[type.headline, { textAlign: "center" }]}>{name}</Text>
      <Figure text={format(row.amount, unit, true)} currency={unit} size={52} color={row.amount > 0 && !row.transferId ? tone.positive : C.label} />
      <Text style={[type.subhead, { textAlign: "center" }]}>{transactionDay(row.date)}</Text>
      {row.status === "pending" && <View style={styles.pending}>
        <SymbolView name="clock" size={13} weight="semibold" tintColor={tone.warning} accessibilityElementsHidden importantForAccessibility="no" />
        <Text style={[type.footnote, { color: tone.warning, fontWeight: "600" }]}>Pending</Text>
      </View>}
    </Hero>
    <List>
      <Item title="Account" value={row.accountName} valueTone="quiet" onPress={() => go(`/accounts/${row.accountId}`)} />
      {row.transferId && row.transferAccountId && row.transferAmount != null && <Item title={row.transferAccountName ?? "Transfer"} subtitle="Other side of the transfer"
        value={format(row.transferAmount, currency(row.transferAccountId))} onPress={() => go(`/transactions/${row.transferId}`)} />}
      {row.categoryName && <Item title="Category" value={row.categoryName} valueTone="quiet" />}
      {!row.categoryName && !row.transferId && <Item title="Category" value="None" valueTone="quiet" onPress={() => show(true)} />}
      {row.bookedDate && <Item title="Booked" value={transactionDay(row.bookedDate)} valueTone="quiet" />}
      {row.importedPayee && <Item title="Bank description" subtitle={<Text selectable style={type.subhead}>{row.importedPayee}</Text>} lines={1} />}
      {row.notes && <Item title="Notes" subtitle={<Text selectable style={type.subhead}>{row.notes}</Text>} />}
    </List>
    {history.data?.length ? <>
      <SectionTitle title="History" />
      <List>{history.data.map(line => <Item key={line.id} title={line.text} lines={2}
        subtitle={`${sourceName(line.actor)}, ${formatDayTime(line.at)}`} onPress={() => go(`/activity?entry=${line.batch}`)} />)}</List>
    </> : history.error && <Load error={history.error} retry={history.refetch} />}
    {split && <View style={{ paddingTop: 24 }}><TextAction title="Delete Transaction" destructive onPress={() => remove([row], close ?? back)} /></View>}
    {edit && <EntryEditor row={row} accounts={accounts.data} close={() => show(false)} />}
  </Page>;
}

const styles = StyleSheet.create({
  split: { flexDirection: "row", alignItems: "center", paddingTop: 4 },
  pending: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: C.fill },
  name: { color: C.label, fontWeight: "600", fontSize: 20, textAlign: "center" },
  day: { color: C.label, opacity: 0.72, fontSize: 15 },
  lead: { alignItems: "center", gap: 6, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 10 },
});

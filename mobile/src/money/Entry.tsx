import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { C } from "@/components/theme";
import type { HistoryLine } from "../../../money/src/shared/activity";
import type { Account, CategoryGroup, NewTransaction, Page as Result, Payee, Transaction, TransactionPage } from "../../../money/src/shared/types";
import { ChoiceSheet, confirm, DateRow, Picker, SegmentedControl, SwitchRow, useAction, useDebounce } from "./Controls";
import { decimal, minor, search, today } from "./data";
import { transactionDay } from "./format";
import { sourceName } from "./insights/logic";
import { changes, checkEntries, deletion, takesCategory, transactionTitle } from "./ledger";
import { Amount, Button, Field, Group, IconButton, Load, Page, Row, Sheet, useMoney, useRead } from "./native";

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
    header={<>{!exclude && <Button title="No Payee" onPress={() => choose({ id: null, name: "" })} />}
      {create && !!text.trim() && <Button title={`Use “${text.trim()}”`} onPress={() => choose({ id: null, name: text.trim() })} />}</>}
    footer={(query.isFetching || query.error) && <Load error={query.error} retry={query.refetch} />} />;
}

export function useCategories() {
  const query = useRead<CategoryGroup[]>("/categories");
  const items = query.data?.flatMap(group => group.categories.map(item => ({ ...item, detail: group.name }))) ?? [];
  return { ...query, items };
}

export function useDeleteEntries(reload?: () => Promise<Transaction[]>) {
  const { api, notify, owner } = useMoney();
  const { run } = useAction();
  return (rows: Transaction[], done: () => void) => run(async () => {
    const { ids, count, message, undo } = await deletion(api, rows, owner ? "owner" : "ledger");
    confirm(`Delete ${count === 1 ? "Transaction" : `${count} Transactions`}?`, message, "Delete", () => run(async () => {
      checkEntries(rows, rows.length > 1 && reload ? await reload() : [await api<Transaction>(`/transactions/${ids[0]}`)]);
      await api("/transactions", { method: "DELETE", body: { ids } });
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
  return <Sheet title={row ? "Edit Transaction" : "New Transaction"} dirty={JSON.stringify(initial) !== JSON.stringify(draft)}
    onClose={close} onSave={() => save(close)} onNext={next && (() => save(next))}>
    <SegmentedControl values={["Money Out", "Money In"]} selectedIndex={Number(draft.incoming)} onChange={event => change({ incoming: !!event.nativeEvent.selectedSegmentIndex })} />
    <Group>
      <Field label={account?.currency ?? "Amount"} keyboardType="decimal-pad" value={draft.value} placeholder="0" onChangeText={value => change({ value })} style={styles.figure} />
      <Picker title="Account" value={draft.accountId ?? null} choices={accounts.filter(item => !item.closed || item.id === draft.accountId)}
        set={id => {
          if (!id || id === draft.accountId) return;
          const currency = accounts.find(item => item.id === id)?.currency;
          change({ accountId: id, transferId: id === draft.transferId ? null : draft.transferId,
            ...(currency !== account?.currency && { value: "", received: "" }) });
        }} />
      <DateRow title="Date" value={draft.date} set={date => change({ date })} />
      <SwitchRow title="Pending" value={draft.pending} set={pending => change({ pending })} />
    </Group>
    <Group footer={row?.transferKept && other ? "The other entry keeps its own date, status and notes." : undefined}>
      {!row?.startingBalance && <Picker title={draft.incoming ? "Transfer from" : "Transfer to"} value={draft.transferId}
        choices={[{ id: null, name: "None" }, ...accounts.filter(item => item.id !== draft.accountId && (!item.closed || item.id === draft.transferId))]}
        set={transferId => { if (transferId !== draft.transferId) change({ transferId, received: "", categoryId: null }); }} />}
      {fx && <Field label={other.currency} keyboardType="decimal-pad" value={draft.received} placeholder="Amount" onChangeText={received => change({ received })} />}
      {fx && quote.data?.amount != null && <Button title={`Use estimate: ${decimal(quote.data.amount, other.currency)} ${other.currency}`}
        onPress={() => change({ received: decimal(quote.data!.amount!, other.currency) })} />}
      {!other && <Row title="Payee" value={draft.payee.name || "None"} onPress={() => show(true)} />}
      {(canCategorize || draft.categoryId != null) && <Picker title="Category" choices={[{ id: null, name: "None" }, ...categories.items.filter(item => !item.hidden || item.id === draft.categoryId)]}
        value={draft.categoryId} fallback={row?.categoryName ?? "Choose"} set={categoryId => change({ categoryId })} />}
      {categories.error && <Load error={categories.error} retry={categories.refetch} />}
      {canCategorize && recent?.categoryId && <Button title={`Use ${recent.categoryName}`} onPress={() => change({ categoryId: recent.categoryId })} />}
    </Group>
    <Group><Field label="Notes" value={draft.notes} multiline onChangeText={notes => change({ notes })} /></Group>
    {picking && <PayeePicker create onClose={() => show(false)} pick={payee => change({ payee: { id: payee.id, name: payee.name } })} />}
  </Sheet>;
}

export function Entry({ id, close, split }: { id: number; close?: () => void; split?: boolean }) {
  const { go, back } = useMoney();
  const [edit, show] = useState(false);
  const accounts = useRead<Account[]>("/accounts");
  const entry = useRead<Transaction>(`/transactions/${id}`);
  const history = useRead<HistoryLine[]>(`/activity/transactions/${id}`);
  const remove = useDeleteEntries();
  const row = entry.data;
  if (!row || !accounts.data) return <Load error={entry.error ?? accounts.error} retry={() => { void entry.refetch(); void accounts.refetch(); }} />;
  const currency = (key: number) => accounts.data?.find(item => item.id === key)?.currency;
  return <Page title="Transaction" action={<View style={{ flexDirection: "row" }}>
    <IconButton title="Edit" icon="pencil" onPress={() => show(true)} />
    {split && <IconButton title="Close" icon="xmark" onPress={close} />}
  </View>}>
    <View style={{ alignItems: "center", gap: 6, paddingVertical: 16 }}>
      <Text style={styles.name}>{transactionTitle(row)}</Text>
      <Amount amount={row.amount} currency={currency(row.accountId)} signed style={styles.figure} />
      <Text style={styles.day}>{transactionDay(row.date)}</Text>
    </View>
    <Group>
      <Row title="Account" value={row.accountName} onPress={() => go(`/accounts/${row.accountId}`)} />
      {row.transferId && row.transferAccountId && row.transferAmount != null && <Row title={row.transferAccountName ?? "Transfer"}
        onPress={() => go(`/transactions/${row.transferId}`)}><Amount amount={row.transferAmount} currency={currency(row.transferAccountId)} /></Row>}
      {row.categoryName && <Row title="Category" value={row.categoryName} />}
      <Row title="Status" value={row.status === "pending" ? "Pending" : "Cleared"} />
      {row.notes && <Row title="Notes" subtitle={row.notes} />}
      {row.importedPayee && <Row title="Bank description" subtitle={row.importedPayee} />}
      {row.bookedDate && <Row title="Booked" value={transactionDay(row.bookedDate)} />}
    </Group>
    {history.data?.length ? <Group title="History">{history.data.map(line => <Row key={line.id} title={line.text}
      subtitle={`${sourceName(line.actor)}, ${new Date(line.at).toLocaleString()}`} onPress={() => go(`/activity?entry=${line.batch}`)} />)}</Group> :
      history.error && <Load error={history.error} retry={history.refetch} />}
    <Button title="Delete Transaction" destructive onPress={() => remove([row], close ?? back)} />
    {edit && <EntryEditor row={row} accounts={accounts.data} close={() => show(false)} />}
  </Page>;
}

const styles = StyleSheet.create({
  name: { color: C.label, fontWeight: "600", fontSize: 20, textAlign: "center" },
  day: { color: C.label, opacity: 0.72, fontSize: 15 },
  figure: { fontSize: 34, letterSpacing: -0.8, fontWeight: "600", fontVariant: ["tabular-nums"] },
});

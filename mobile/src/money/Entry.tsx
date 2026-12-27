import { SymbolView } from "expo-symbols";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { haptic } from "@/lib/haptics";
import { C } from "@/components/theme";
import type { HistoryLine } from "../../../money/src/shared/activity";
import type { Account, NewTransaction, Page as Result, Payee, Transaction, TransactionPage } from "../../../money/src/shared/types";
import { CategorySheet, useCategories, useCategorize } from "./category";
import { ChoiceSheet, confirm, DateRow, Picker, SwitchRow, useAction, useDebounce } from "./Controls";
import { decimal, minor, search, today } from "./data";
import { transactionDay } from "./format";
import { formatDayTime } from "./insights/format";
import { sourceName } from "./insights/logic";
import { changes, checkEntries, deletion, takesCategory, transactionTitle } from "./ledger";
import { AccountName, AmountField, EntryMark, Figure, InlineAction, Item, List, MARGIN, support, TextAction, tone, type } from "./design";
import { Button, Field, Group, IconButton, Load, Page, Row, Sheet, useBar, useMoney, useRead } from "./native";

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

/**
 * One line of an entry that opens something: its mark where a message has its sender's, what it is, and a quieter line.
 * Category and a transfer's other side are both this.
 */
function Lead({ mark, title, line, warn, value, icon, label, hint, onPress }: {
  mark: ReactNode; title: string; line?: string; warn?: boolean; value?: string; icon: "chevron.right" | "chevron.up.chevron.down"; label: string; hint: string; onPress?(): void;
}) {
  const body = <>
    {mark}
    <View style={{ flex: 1, gap: 1 }}>
      <Text numberOfLines={2} style={[type.headline, warn && { color: tone.warning }]}>{title}</Text>
      {line ? <Text numberOfLines={2} style={type.subhead}>{line}</Text> : null}
    </View>
    {value ? <Text numberOfLines={1} style={type.figure}>{value}</Text> : null}
    {onPress ? <SymbolView name={icon} size={13} weight="semibold" tintColor={C.tertiary} accessibilityElementsHidden importantForAccessibility="no" /> : null}
  </>;
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} onPress={onPress}
    style={({ pressed }) => [styles.leadRow, pressed && { backgroundColor: C.selected }]}>{body}</Pressable> :
    <View accessible accessibilityLabel={label} style={styles.leadRow}>{body}</View>;
}

/** What this payee was put under last time, offered while the entry has no category. */
function useLastCategory(row: Transaction | undefined, wanted: boolean) {
  const { data } = useRead<TransactionPage>(wanted && row?.payeeId ? `/transactions?payeeId=${row.payeeId}&limit=5` : null);
  const last = data?.items.find(item => item.id !== row?.id && item.categoryId != null && item.categoryName);
  return last ? { id: last.categoryId, name: last.categoryName! } : undefined;
}

/**
 * An entry, read as a message is: who, how much, whose account and when, then its category (changed right here), your
 * note, what the bank sent, and its history.
 */
export function Entry({ id, close, split }: { id: number; close?: () => void; split?: boolean }) {
  const { go, back, find, format } = useMoney();
  const [edit, show] = useState(false);
  const [picking, pick] = useState(false);
  const accounts = useRead<Account[]>("/accounts");
  const entry = useRead<Transaction>(`/transactions/${id}`);
  const history = useRead<HistoryLine[]>(`/activity/transactions/${id}`);
  const categories = useCategories();
  const remove = useDeleteEntries();
  const { assign, busy } = useCategorize();
  const row = entry.data;
  const takes = !!row && !!accounts.data && takesCategory(accounts.data, row.accountId, row.transferAccountId);
  const last = useLastCategory(row, takes && row?.categoryId == null && !row?.transferId);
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
  const transfer = !!row.transferId;
  const group = categories.items.find(item => item.id === row.categoryId)?.detail;
  const bank = [["From bank", row.importedPayee], ["Booked", row.bookedDate && transactionDay(row.bookedDate)]].filter((line): line is [string, string] => !!line[1]);
  return <Page bare>
    <View style={styles.head}>
      <View style={styles.title}>
        <Text accessibilityRole="header" style={styles.payee} maxFontSizeMultiplier={1.8}>{name}</Text>
        {split && <View style={styles.close}><IconButton title="Close" icon="xmark" onPress={close!} /></View>}
      </View>
      <View style={styles.amount}>
        <Figure text={format(row.amount, unit, true)} currency={unit} size={28} color={row.amount > 0 && !transfer ? tone.positive : C.label} style={{ flexShrink: 1 }} />
        {row.status === "pending" && <View accessible style={styles.pending}>
          <SymbolView name="clock" size={12} weight="semibold" tintColor={support} accessibilityElementsHidden importantForAccessibility="no" />
          <Text style={[type.footnote, { fontWeight: "600" }]}>Pending</Text>
        </View>}
      </View>
      <View style={styles.where}>
        <Pressable accessibilityRole="button" accessibilityLabel={row.accountName} accessibilityHint="Opens the account" hitSlop={{ top: 12, bottom: 12, left: 8, right: 4 }}
          onPress={() => go(`/accounts/${row.accountId}`)} style={({ pressed }) => [{ flexShrink: 1 }, pressed && { opacity: 0.5 }]}>
          <AccountName id={row.accountId} name={row.accountName} />
        </Pressable>
        <Text style={type.subhead}>{transactionDay(row.date)}</Text>
      </View>
    </View>
    {transfer && <Lead mark={<EntryMark category="" transfer size={40} />} title={row.transferAccountName ?? "Transfer"} line="Other side of the transfer" icon="chevron.right"
      value={row.transferAmount != null ? format(row.transferAmount, currency(row.transferAccountId!)) : undefined}
      label={`Transfer, ${row.transferAccountName ?? "other account"}`} hint="Opens the other side" onPress={() => go(`/transactions/${row.transferId}`)} />}
    {(takes || row.categoryName) && <Lead mark={<EntryMark category={row.categoryName ?? ""} uncategorized={!row.categoryName} size={40} />}
      title={row.categoryName ?? "Uncategorized"} warn={!row.categoryName} line={row.categoryName ? group ?? "Category" : "Choose a category"} icon="chevron.up.chevron.down"
      label={`Category, ${row.categoryName ?? "none"}`} hint="Changes the category" onPress={takes && !busy ? () => pick(true) : undefined} />}
    {last && <View style={styles.suggest}><Pressable accessibilityRole="button" accessibilityLabel={`Use ${last.name}, as last time`} disabled={busy} onPress={() => void assign(row, last)}
      style={({ pressed }) => [styles.suggestion, (pressed || busy) && { opacity: 0.5 }]}>
      <SymbolView name="clock.arrow.circlepath" size={15} tintColor={C.label} accessibilityElementsHidden importantForAccessibility="no" />
      <Text numberOfLines={1} style={styles.suggestText}><Text style={{ fontWeight: "600" }}>{last.name}</Text>, as last time</Text>
    </Pressable></View>}
    <Pressable accessibilityRole="button" accessibilityLabel={row.notes ? `Note, ${row.notes}` : "Add a note"} accessibilityHint={row.notes ? "Edits the note" : undefined} onPress={() => show(true)}
      style={({ pressed }) => [styles.note, pressed && { opacity: 0.5 }]}>
      <Text style={[styles.noteText, !row.notes && { color: C.secondary }]}>{row.notes || "Add a note"}</Text>
    </Pressable>
    {bank.length > 0 && <View style={styles.bank}>
      {bank.map(([label, value]) => <View key={label} style={styles.bankRow}>
        <Text style={styles.bankLabel}>{label}</Text>
        <Text selectable style={styles.bankValue}>{value}</Text>
      </View>)}
    </View>}
    <View style={styles.actions}>
      <InlineAction title="Edit" icon="pencil" onPress={() => show(true)} />
      <InlineAction title="Find Receipt" icon="envelope" onPress={find} />
      <View style={{ flex: 1 }} />
      {split && <View style={{ marginRight: -12 }}><IconButton title="Delete Transaction" icon="trash" onPress={() => remove([row], close ?? back)} /></View>}
    </View>
    {history.data?.length ? <>
      <Text accessibilityRole="header" style={styles.history}>History</Text>
      <List>{history.data.map(line => <Item key={line.id} title={line.text} lines={2} titleStyle={{ fontSize: 16 }}
        subtitle={`${sourceName(line.actor)}, ${formatDayTime(line.at)}`} onPress={() => go(`/activity?entry=${line.batch}`)} />)}</List>
    </> : history.error && <Load error={history.error} retry={history.refetch} />}
    {picking && <CategorySheet row={row} close={() => pick(false)} />}
    {edit && <EntryEditor row={row} accounts={accounts.data} close={() => show(false)} />}
  </Page>;
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: MARGIN, paddingTop: 8, paddingBottom: 10, gap: 4 },
  title: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  close: { marginTop: -7, marginRight: -12 },
  // the reader's subject line
  payee: { flex: 1, fontSize: 26, lineHeight: 31, fontWeight: "700", letterSpacing: -0.5, color: C.label },
  amount: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 10, rowGap: 4 },
  pending: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 12, backgroundColor: C.fill },
  where: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 4, marginTop: 4 },
  leadRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingHorizontal: MARGIN, paddingVertical: 8 },
  suggest: { flexDirection: "row", paddingLeft: MARGIN + 52, paddingRight: MARGIN, paddingBottom: 6 },
  suggestion: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: 36, paddingHorizontal: 13, borderRadius: 18, backgroundColor: C.fill, flexShrink: 1 },
  suggestText: { fontSize: 15, color: C.label, flexShrink: 1 },
  note: { paddingHorizontal: MARGIN, paddingVertical: 12 },
  noteText: { fontSize: 17, lineHeight: 24, color: C.label },
  // the reader's details panel
  bank: { marginHorizontal: MARGIN, marginTop: 2, marginBottom: 6, padding: 12, gap: 6, borderRadius: 12, borderCurve: "continuous", backgroundColor: C.fill },
  bankRow: { flexDirection: "row", flexWrap: "wrap", columnGap: 10 },
  bankLabel: { width: 78, fontSize: 14, lineHeight: 19, color: support },
  bankValue: { flexGrow: 1, flexShrink: 1, flexBasis: 160, fontSize: 14, lineHeight: 19, color: C.label },
  actions: { flexDirection: "row", alignItems: "center", gap: 24, paddingHorizontal: MARGIN },
  history: { fontSize: 17, fontWeight: "600", letterSpacing: -0.4, color: C.label, paddingHorizontal: MARGIN, paddingTop: 20, paddingBottom: 2 },
  name: { color: C.label, fontWeight: "600", fontSize: 20, textAlign: "center" },
  lead: { alignItems: "center", gap: 6, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 10 },
});

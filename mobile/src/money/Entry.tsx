import { SymbolView } from "expo-symbols";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { haptic } from "@/lib/haptics";
import { C } from "@/components/theme";
import type { HistoryLine } from "../../../money/src/shared/activity";
import type { Account, NewTransaction, Page as Result, Payee, Transaction, TransactionPage } from "../../../money/src/shared/types";
import { CategorySheet, useCategories, useCategorize, useLastCategory, useWaitingEdit } from "./category";
import { EntryConflict } from "./Conflict";
import { ChoiceSheet, confirm, DateRow, Picker, SwitchRow, useAction, useDebounce } from "./Controls";
import { decimal, minor, search, today } from "./data";
import { transactionDay } from "./format";
import { formatDayTime } from "./insights/format";
import { sourceName } from "./insights/logic";
import { changes, deletion, entryForm, mergeEntry, sameEntry, takesCategory, transactionTitle } from "./ledger";
import { AccountName, AmountField, EntryMark, Figure, InlineAction, Item, List, MARGIN, support, TextAction, tone, type } from "./design";
import { Button, Field, Form, Group, IconButton, Load, Page, Row, useBar, useMoney, useRead } from "./native";
import { Refused } from "./session";
import { useEntryDraft } from "./useEntryDraft";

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

export function EntryEditor({ id, accounts, close }: { id: number | null; accounts: Account[]; close(): void }) {
  const { settings, notify, api, saveEntry, find, editEntry, suspended } = useMoney();
  const { row, next, initial, draft, change, dirty, saving, save: end, rebase, field, leave, discard } = useEntryDraft(id, (row, accountId) => row ? entryForm(row, accounts) : {
    date: today(settings), accountId: (accounts.find(item => item.id === accountId) ?? accounts.find(item => !item.closed))?.id, incoming: false,
    value: "", notes: "", categoryId: null, pending: false, transferId: null, received: "", payee: { id: null, name: "" },
  });
  const [error, setError] = useState("");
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
  // the entry as it is now, read each time its editor opens and after anything else is saved: an edit may have waited a while
  const client = useQueryClient();
  const live = ["entry-now", id];
  const now = useQuery({ queryKey: live, enabled: id != null && !saving && !suspended, staleTime: 0, gcTime: 0,
    queryFn: ({ signal }) => api<Transaction>(`/transactions/${id}`, undefined, signal) });
  const deleted = now.error instanceof Refused && now.error.status === 404;
  const changed = !saving && row && now.data && !sameEntry(row, now.data) ? now.data : undefined;
  const update = useMemo(() => changed && { row: changed, form: entryForm(changed, accounts), ...mergeEntry(initial, entryForm(changed, accounts), draft, accounts) },
    [changed, initial, draft, accounts]);
  const conflict = update?.conflicts.length ? update : undefined;
  // nothing typed is at stake: the edit just carries on from the entry as it is now
  useEffect(() => { if (update && !conflict) rebase(update.row, update.draft); }, [update, conflict, rebase]);
  const write = async () => {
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
      if (Object.keys(patch).length) await saveEntry(row, patch);
    }
  };
  // a second tap before the first shows as saving would close twice
  const busy = useRef(false);
  const save = async (after: () => void) => {
    if (busy.current) return;
    busy.current = true;
    setError("");
    try {
      await end(write);
      notify(row ? "Changes saved" : "Transaction added");
      after();
    } catch (reason) {
      haptic.error();
      if (reason instanceof Refused && reason.status === 404) return setError("This entry was deleted elsewhere, so there’s nothing to save to.");
      if (!(reason instanceof Refused && reason.current)) return setError(reason instanceof Error ? reason.message : "Couldn’t save. Try again.");
      const { current } = reason;
      client.setQueryData(live, current);
      if (!mergeEntry(initial, entryForm(current, accounts), draft, accounts).conflicts.length) {
        setError("This entry was changed elsewhere, so nothing was saved. Those changes are in here now with yours. Check them, then save.");
      }
    } finally { busy.current = false; }
  };
  // closing keeps an edit only when asked to; swiped down, or left for a receipt, it waits as a draft does
  const cancel = () => dirty ? Alert.alert(row ? "Unsaved Changes" : "Unsaved Transaction", undefined, [
    { text: "Discard Changes", style: "destructive", onPress: () => { discard(); close(); } },
    { text: "Keep for Later", onPress: close },
    { text: "Keep Editing", style: "cancel" },
  ]) : close();
  const canCategorize = account && takesCategory(accounts, account.id, draft.transferId);
  const categoryName = (key: number) => categories.items.find(item => item.id === key)?.name ?? [now.data, row].find(item => item?.categoryId === key)?.categoryName ?? undefined;
  return <Form title={row ? "Edit Transaction" : "New Transaction"} busy={saving} disabled={!!conflict || deleted}
    error={deleted ? "This entry was deleted elsewhere, so there’s nothing to save to." : conflict ? "" : error}
    onFind={() => { leave(); find(draft.payee.name || (row && transactionTitle(row))); }} onClose={cancel} onSave={() => void save(close)} onNext={next?.length ? () => void save(() => editEntry({ row: next[0], next: next.slice(1) })) : undefined}>
    {conflict && <EntryConflict parts={conflict.conflicts} current={conflict.form} draft={draft} accounts={accounts} category={categoryName}
      keep={() => { haptic.select(); rebase(conflict.row, conflict.draft); }}
      give={() => { haptic.select(); rebase(conflict.row, mergeEntry(initial, conflict.form, draft, accounts, true).draft); }} />}
    {/* its first two lines as an event's title and place: who, then how much */}
    <Group>
      {other ? <View accessible style={styles.lead}><Text numberOfLines={2} style={styles.name}>{`${draft.incoming ? "From" : "To"} ${other.name}`}</Text></View> :
        <Pressable accessibilityRole="button" accessibilityLabel={`Payee, ${draft.payee.name || "none"}`} accessibilityHint="Chooses another payee" onPress={() => show(true)}
          style={({ pressed }) => [styles.lead, pressed && { backgroundColor: C.selected }]}>
          <Text numberOfLines={2} style={[styles.name, !draft.payee.name && { color: C.tertiary }]}>{draft.payee.name || "Payee"}</Text>
          <SymbolView name="chevron.right" size={13} weight="semibold" tintColor={C.tertiary} accessibilityElementsHidden importantForAccessibility="no" />
        </Pressable>}
      <View style={styles.lead}><View style={{ flex: 1 }}>
        <AmountField value={draft.value} set={value => change({ value })} currency={account?.currency} incoming={draft.incoming}
          flip={() => change({ incoming: !draft.incoming })} autoFocus={!row && !dirty} input={field("value", draft.value, value => change({ value }))} />
      </View></View>
    </Group>
    {(canCategorize || draft.categoryId != null || categories.error) && <Group>
      {(canCategorize || draft.categoryId != null) && <Picker title="Category" choices={[{ id: null, name: "None", leading: <EntryMark category="" uncategorized size={30} /> }, ...categories.items.filter(item => !item.hidden || item.id === draft.categoryId)]}
        value={draft.categoryId} fallback={draft.categoryId != null && categoryName(draft.categoryId) || "Choose"} set={categoryId => change({ categoryId })} />}
      {categories.error && <Load error={categories.error} retry={categories.refetch} />}
      {canCategorize && recent?.categoryId && recent.categoryId !== draft.categoryId && <Row icon="clock.arrow.circlepath" color={C.tint} title={`Use ${recent.categoryName}, as last time`}
        onPress={() => { haptic.select(); change({ categoryId: recent.categoryId }); }} />}
    </Group>}
    <Group footer={row?.transferKept && other ? "The other entry keeps its own date, status and notes." : undefined}>
      <DateRow title="Date" value={draft.date} set={date => change({ date })} />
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
      {fx && <Field label={other.currency} keyboardType="decimal-pad" placeholder="Amount" {...field("received", draft.received, received => change({ received }))} />}
      {fx && quote.data?.amount != null && <Button title={`Use estimate: ${decimal(quote.data.amount, other.currency)} ${other.currency}`}
        onPress={() => change({ received: decimal(quote.data!.amount!, other.currency) })} />}
      <SwitchRow title="Pending" value={draft.pending} set={pending => change({ pending })} />
    </Group>
    <Group>
      <Field label="" accessibilityLabel="Notes" placeholder="Notes" multiline scrollEnabled={false} {...field("notes", draft.notes, notes => change({ notes }))} />
    </Group>
    {picking && <PayeePicker create onClose={() => show(false)} pick={payee => change({ payee: { id: payee.id, name: payee.name } })} />}
  </Form>;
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

/**
 * An entry, read as a message is: who, how much, whose account and when, then its category (changed right here), your
 * note, what the bank sent, and its history.
 */
export function Entry({ id, close, split }: { id: number; close?: () => void; split?: boolean }) {
  const { go, back, find, format, editEntry } = useMoney();
  const [picking, pick] = useState(false);
  const accounts = useRead<Account[]>("/accounts");
  const entry = useRead<Transaction>(`/transactions/${id}`);
  const history = useRead<HistoryLine[]>(`/activity/transactions/${id}`);
  const categories = useCategories();
  const remove = useDeleteEntries();
  const { assign, busy } = useCategorize();
  const row = entry.data;
  const edit = useWaitingEdit(id);
  const takes = !!row && !!accounts.data && takesCategory(accounts.data, row.accountId, row.transferAccountId);
  const last = useLastCategory(takes && !edit ? row : undefined);
  // its own bar, folded or on its own; beside the register unfolded the bar stays the register's
  useBar(split || !row || !accounts.data?.some(item => item.id === row.accountId) ? null : { title: "", items: [
    { key: "delete", label: "Delete Transaction", icon: "trash", onPress: () => remove([row], close ?? back) },
    "space",
    { key: "edit", label: "Edit", icon: "pencil", onPress: () => row && editEntry({ row }) },
  ] });
  if (!row || !accounts.data) return <Load error={entry.error ?? accounts.error} retry={() => { void entry.refetch(); void accounts.refetch(); }} />;
  const currency = (key: number) => accounts.data?.find(item => item.id === key)?.currency;
  const unit = currency(row.accountId);
  // the account went away (deleted here or on the computer) while this entry was still cached
  if (!unit) return <Load error={new Error("This transaction’s account no longer exists.")} retry={() => { void entry.refetch(); void accounts.refetch(); }} />;
  const name = transactionTitle(row);
  const transfer = !!row.transferId;
  // with an edit of it waiting, a category picked here is part of that edit
  const picked = edit?.form && edit.form.categoryId !== row.categoryId;
  const category = categories.items.find(item => item.id === (picked ? edit.form!.categoryId : row.categoryId));
  const categoryName = picked ? category?.name : row.categoryName;
  const bank = [["From bank", row.importedPayee?.trim().toLowerCase() !== name.trim().toLowerCase() && row.importedPayee], ["Booked", row.bookedDate && transactionDay(row.bookedDate)]].filter((line): line is [string, string] => !!line[1]);
  // Layout B (comparison only): the event editor's shape, every fact a labelled row
  if (process.env.EXPO_PUBLIC_MONEY_LAYOUT === "b") return <Page bare>
    <View style={[styles.head, { flexDirection: "row", alignItems: "flex-start", gap: 12 }]}>
      <EntryMark category={row.categoryName ?? ""} transfer={transfer} uncategorized={!row.categoryName} size={44} />
      <View style={{ flex: 1 }}>
        <Text accessibilityRole="header" style={styles.name} maxFontSizeMultiplier={1.8}>{name}</Text>
        <Figure text={format(row.amount, unit, true)} currency={unit} size={24} color={row.amount > 0 && !transfer ? tone.positive : C.label} />
      </View>
      {split && <View style={styles.close}><IconButton title="Close" icon="xmark" onPress={close!} /></View>}
    </View>
    <Group plain>
      {(takes || row.categoryName) && <Row title="Category" value={row.categoryName ?? "Choose"} onPress={takes && !busy ? () => pick(true) : undefined} />}
      {last && <Row icon="clock.arrow.circlepath" color={C.tint} title={`Use ${last.name}, as last time`} onPress={() => void assign(row, last)} />}
      <Row title="Account" value={row.accountName} onPress={() => go(`/accounts/${row.accountId}`)} />
      {transfer && <Row title={row.amount > 0 ? "Transfer from" : "Transfer to"} value={row.transferAccountName ?? "Other account"} onPress={() => go(`/transactions/${row.transferId}`)} />}
      <Row title="Date" value={transactionDay(row.date)} onPress={() => editEntry({ row })} />
      <Row title="Status" value={row.status === "pending" ? "Pending" : "Cleared"} />
    </Group>
    <Group plain title="Notes"><Row title={row.notes || "Add a note"} onPress={() => editEntry({ row, focus: "notes" })} /></Group>
    {bank.length > 0 && <Group plain title="From the bank">{bank.map(([label, value]) => <Row key={label} title={label} value={value} />)}</Group>}
    <Group plain><Button title="Find Receipt" icon="envelope" onPress={() => find(name)} /></Group>
    {history.data?.length ? <Group plain title="History">{history.data.map(line => <Item key={line.id} title={line.text} lines={2} titleStyle={{ fontSize: 16 }}
      subtitle={`${sourceName(line.actor)}, ${formatDayTime(line.at)}`} onPress={() => go(`/activity?entry=${line.batch}`)} />)}</Group> : null}
    {picking && <CategorySheet row={row} close={() => pick(false)} />}
  </Page>;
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
    {edit && <Pressable accessibilityRole="button" accessibilityLabel={`Unsaved edit${edit.form?.notes ? `, ${edit.form.notes}` : ""}`} accessibilityHint="Opens it to go on" onPress={() => editEntry({ row })}
      style={({ pressed }) => [styles.leadRow, pressed && { backgroundColor: C.selected }]}>
      <View style={styles.draftIcon}><SymbolView name="pencil" size={17} weight="semibold" tintColor={C.red} accessibilityElementsHidden importantForAccessibility="no" /></View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={[type.headline, { color: C.red }]}>Draft</Text>
        <Text numberOfLines={2} style={type.subhead}>{edit.form?.notes && edit.form.notes !== row.notes ? edit.form.notes : "Changes not saved yet"}</Text>
      </View>
      <SymbolView name="chevron.right" size={13} weight="semibold" tintColor={C.tertiary} accessibilityElementsHidden importantForAccessibility="no" />
    </Pressable>}
    {transfer && <Lead mark={<EntryMark category="" transfer size={40} />} title={row.transferAccountName ?? "Transfer"} line="Other side of the transfer" icon="chevron.right"
      value={row.transferAmount != null ? format(row.transferAmount, currency(row.transferAccountId!)) : undefined}
      label={`Transfer, ${row.transferAccountName ?? "other account"}`} hint="Opens the other side" onPress={() => go(`/transactions/${row.transferId}`)} />}
    {(takes || row.categoryName) && <Lead mark={<EntryMark category={categoryName ?? ""} uncategorized={!categoryName} size={40} />}
      title={categoryName ?? "Uncategorized"} warn={!categoryName} line={picked ? "Not saved yet" : categoryName ? category?.detail ?? "Category" : "Choose a category"} icon="chevron.up.chevron.down"
      label={`Category, ${categoryName ?? "none"}${picked ? ", not saved yet" : ""}`} hint="Changes the category" onPress={takes && !busy ? () => pick(true) : undefined} />}
    {last && <View style={styles.suggest}><Pressable accessibilityRole="button" accessibilityLabel={`Use ${last.name}, as last time`} disabled={busy} onPress={() => void assign(row, last)}
      style={({ pressed }) => [styles.suggestion, (pressed || busy) && { opacity: 0.5 }]}>
      <SymbolView name="clock.arrow.circlepath" size={15} tintColor={C.label} accessibilityElementsHidden importantForAccessibility="no" />
      <Text numberOfLines={1} style={styles.suggestText}><Text style={{ fontWeight: "600" }}>{last.name}</Text>, as last time</Text>
    </Pressable></View>}
    <Pressable accessibilityRole="button" accessibilityLabel={row.notes ? `Note, ${row.notes}` : "Add a note"} accessibilityHint={row.notes ? "Edits the note" : undefined} onPress={() => editEntry({ row, focus: "notes" })}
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
      {/* on its own page Edit is in the bar; beside the register the bar is the register's */}
      {split && <InlineAction title="Edit" icon="pencil" onPress={() => editEntry({ row })} />}
      <InlineAction title="Find Receipt" icon="envelope" onPress={() => find(name)} />
      <View style={{ flex: 1 }} />
      {split && <View style={{ marginRight: -12 }}><IconButton title="Delete Transaction" icon="trash" onPress={() => remove([row], close ?? back)} /></View>}
    </View>
    {history.data?.length ? <>
      <Text accessibilityRole="header" style={styles.history}>History</Text>
      <List>{history.data.map(line => <Item key={line.id} title={line.text} lines={2} titleStyle={{ fontSize: 16 }}
        subtitle={`${sourceName(line.actor)}, ${formatDayTime(line.at)}`} onPress={() => go(`/activity?entry=${line.batch}`)} />)}</List>
    </> : history.error && <Load error={history.error} retry={history.refetch} />}
    {picking && <CategorySheet row={row} close={() => pick(false)} />}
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
  // as Mail shows a draft begun in a conversation
  draftIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: C.fill },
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
  // the event editor's title
  name: { flex: 1, color: C.label, fontWeight: "600", fontSize: 20 },
  lead: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 54, paddingHorizontal: 18, paddingVertical: 8 },
});

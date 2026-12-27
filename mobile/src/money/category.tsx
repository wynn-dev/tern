import { haptic } from "@/lib/haptics";
import { useStore } from "zustand";
import type { Account, CategoryGroup, Transaction, TransactionPage } from "../../../money/src/shared/types";
import { ChoiceSheet, useAction } from "./Controls";
import { EntryMark, Item } from "./design";
import { isParked } from "./drafts";
import { transactionTitle } from "./ledger";
import { useMoneyHost } from "./MoneyHost";
import { Load, useMoney, useRead } from "./native";
import { pickCategory } from "./pick";
import { Refused } from "./session";

export type Category = { id: number | null; name: string };

export function useCategories() {
  const query = useRead<CategoryGroup[]>("/categories");
  const items = query.data?.flatMap(group => group.categories.map(item => ({ ...item, detail: group.name, leading: <EntryMark category={item.name} size={30} /> }))) ?? [];
  return { ...query, items };
}

/** The unsaved edit of an entry that waits to be picked up again. */
export function useWaitingEdit(id: number) {
  return useStore(useMoneyHost().drafts.store, state => state.list.find(item => item.id === id && isParked(item)));
}

export function usePickCategory() {
  const { saveEntry, refresh } = useMoney();
  const { drafts } = useMoneyHost();
  const accounts = useRead<Account[]>("/accounts").data ?? [];
  return async (row: Transaction, categoryId: number | null) => {
    try { return await pickCategory({ drafts, accounts, saveEntry }, row, categoryId); }
    catch (reason) {
      // it changed elsewhere: show it as it is now, to pick again
      if (reason instanceof Refused) void refresh();
      throw reason;
    }
  };
}

/** A category picked straight from an entry, with what happened said and an Undo. */
export function useCategorize() {
  const { notify } = useMoney();
  const { busy, run } = useAction();
  const pick = usePickCategory();
  const { drafts } = useMoneyHost();
  const assign = (row: Transaction, category: Category) => (drafts.find(row.id)?.form ?? row).categoryId === category.id ? undefined : run(async () => {
    const { drafted, undo } = await pick(row, category.id);
    if (drafted) haptic.select();
    else haptic.success();
    const name = transactionTitle(row);
    notify(drafted ? `${category.id == null ? "Uncategorized" : category.name} added to your unsaved edit` : category.id == null ? `${name} is uncategorized` : `${name} is now ${category.name}`, undo);
  });
  return { busy, assign };
}

/** What this payee was put under last time, offered while the entry has no category. */
export function useLastCategory(row: Transaction | undefined) {
  const { data } = useRead<TransactionPage>(row?.payeeId && row.categoryId == null && !row.transferId ? `/transactions?payeeId=${row.payeeId}&limit=5` : null);
  const last = data?.items.find(item => item.id !== row?.id && item.categoryId != null && item.categoryName);
  return last ? { id: last.categoryId, name: last.categoryName! } : undefined;
}

/** The picker for one entry's category, from its own page, its row or Home. */
export function CategorySheet({ row, close }: { row: Transaction; close(): void }) {
  const categories = useCategories();
  const last = useLastCategory(row);
  const { assign } = useCategorize();
  const now = (useWaitingEdit(row.id)?.form ?? row).categoryId;
  const choose = (category: Category) => { close(); void assign(row, category); };
  const none = { id: null, name: "Uncategorized", leading: <EntryMark category="" uncategorized size={30} /> };
  const choices = [...(now == null ? [] : [none]), ...categories.items.filter(item => !item.hidden || item.id === now)];
  return <ChoiceSheet title={transactionTitle(row)} choices={categories.data ? choices : []} selected={[now]} onClose={close}
    header={last && <Item leading={<EntryMark category={last.name} size={30} />} title={last.name} subtitle="As last time" chevron={false} onPress={() => choose(last)} />}
    footer={!categories.data && <Load error={categories.error} retry={categories.refetch} />}
    pick={id => choose(choices.find(item => item.id === id) ?? none)} />;
}

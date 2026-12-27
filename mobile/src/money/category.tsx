import { haptic } from "@/lib/haptics";
import type { CategoryGroup, Transaction, TransactionPage } from "../../../money/src/shared/types";
import { ChoiceSheet, useAction } from "./Controls";
import { EntryMark, Item } from "./design";
import { categorize, transactionTitle } from "./ledger";
import { Load, useMoney, useRead } from "./native";

export type Category = { id: number | null; name: string };

export function useCategories() {
  const query = useRead<CategoryGroup[]>("/categories");
  const items = query.data?.flatMap(group => group.categories.map(item => ({ ...item, detail: group.name, leading: <EntryMark category={item.name} size={30} /> }))) ?? [];
  return { ...query, items };
}

/** A category picked straight from an entry is saved at once, on that entry alone, and can be undone. */
export function useCategorize() {
  const { api, notify } = useMoney();
  const { busy, run } = useAction();
  const assign = (row: Transaction, category: Category) => row.categoryId === category.id ? undefined : run(async () => {
    const saved = await categorize(api, row, category.id);
    haptic.success();
    notify(category.id == null ? `${transactionTitle(row)} is uncategorized` : `${transactionTitle(row)} is now ${category.name}`,
      async () => { await categorize(api, saved, row.categoryId); });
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
  const choose = (category: Category) => { close(); void assign(row, category); };
  const none = { id: null, name: "Uncategorized", leading: <EntryMark category="" uncategorized size={30} /> };
  const choices = [...(row.categoryId == null ? [] : [none]), ...categories.items.filter(item => !item.hidden || item.id === row.categoryId)];
  return <ChoiceSheet title={transactionTitle(row)} choices={categories.data ? choices : []} selected={[row.categoryId]} onClose={close}
    header={last && <Item leading={<EntryMark category={last.name} size={30} />} title={last.name} subtitle="As last time" chevron={false} onPress={() => choose(last)} />}
    footer={!categories.data && <Load error={categories.error} retry={categories.refetch} />}
    pick={id => choose(choices.find(item => item.id === id) ?? none)} />;
}

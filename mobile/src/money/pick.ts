import type { Account, Transaction, TransactionPatch } from "../../../money/src/shared/types";
import { isDirty, type createDrafts } from "./drafts";
import { takesCategory } from "./ledger";

type Tools = {
  drafts: Pick<ReturnType<typeof createDrafts>, "find" | "change">;
  accounts: Account[];
  saveEntry(row: Transaction, patch: TransactionPatch): Promise<Transaction>;
};

/**
 * Puts a category on one entry. It's saved at once, on that entry alone; with an unsaved edit of the entry waiting, it goes
 * into that edit instead (`drafted`), to be saved or discarded with the rest of it. `undo` takes back only this.
 */
export async function pickCategory({ drafts, accounts, saveEntry }: Tools, row: Transaction, categoryId: number | null) {
  const edit = drafts.find(row.id);
  if (edit?.saving) throw new Error("Your edit of this entry is still being saved. Try again in a moment.");
  if (edit?.form && isDirty(edit)) {
    const { form } = edit;
    if (categoryId != null && !(form.accountId && takesCategory(accounts, form.accountId, form.transferId))) {
      throw new Error("Your unsaved edit moves this entry where it takes no category. Save or discard that edit first.");
    }
    drafts.change(row.id, { categoryId });
    return { drafted: true, undo: async () => { if (drafts.find(row.id)?.form?.categoryId === categoryId) drafts.change(row.id, { categoryId: form.categoryId }); } };
  }
  const saved = await saveEntry(row, { categoryId });
  return { drafted: false, undo: async () => { await saveEntry(saved, { categoryId: row.categoryId }); } };
}

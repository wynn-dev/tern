import { createStore } from "zustand/vanilla";
import type { Transaction } from "../../../money/src/shared/types";
import { transactionTitle, type EntryForm } from "./ledger";

/**
 * Money edits not saved yet, one per entry and one for a new entry. They live in memory only: an edit survives going
 * anywhere in Tern and ends with Save, Discard, or the access it was made with.
 */
export type EntryDraft = {
  /** The entry's id, or null for a new one. */
  id: number | null;
  row?: Transaction;
  accountId?: number;
  /** As the edit began, and as it stands; set once the editor has the accounts it needs to start one. */
  base?: EntryForm;
  form?: EntryForm;
  /** The rest of the list, for Save and Next. */
  next?: Transaction[];
  /** The editor shows it; otherwise it waits in the bar. */
  open: boolean;
  saving: boolean;
  /** Where the keyboard was. */
  caret?: { field: string; start?: number; end?: number };
};
export type EditTarget = { row: Transaction; next?: Transaction[]; focus?: string } | { accountId?: number };

const same = (a?: EntryForm, b?: EntryForm) => JSON.stringify(a) === JSON.stringify(b);
export const isDirty = (draft?: EntryDraft) => !!draft && !same(draft.base, draft.form);
export const isParked = (draft: EntryDraft) => !draft.open && (draft.saving || isDirty(draft));
export const draftTitle = ({ row, form }: EntryDraft) => form?.payee.name || (row ? transactionTitle(row) : "New Transaction");

export function createDrafts() {
  const store = createStore<{ list: EntryDraft[] }>(() => ({ list: [] }));
  const { getState: get, setState: set } = store;
  const find = (id: number | null) => get().list.find(item => item.id === id);
  const update = (id: number | null, patch: Partial<EntryDraft>) =>
    set({ list: get().list.map(item => item.id === id ? { ...item, ...patch } : item) });
  const remove = (id: number | null) => set({ list: get().list.filter(item => item.id !== id) });
  return {
    store, find, remove,
    /** The edit of an entry (or the new one) to show: the one already begun, if there is one. */
    open(target: EditTarget) {
      const id = "row" in target ? target.row.id : null;
      const { list } = get();
      const begun = list.find(item => item.id === id);
      const next = "row" in target ? target.next : undefined;
      const focus = "row" in target && target.focus ? { field: target.focus } : undefined;
      const draft: EntryDraft = begun ? { ...begun, open: true, next, caret: focus && begun.caret?.field !== focus.field ? focus : begun.caret } :
        { id, open: true, saving: false, next, caret: focus, ...("row" in target ? { row: target.row } : { accountId: target.accountId }) };
      set({ list: [...list.filter(item => item.id !== id), draft] });
      return id;
    },
    begin(id: number | null, form: EntryForm) {
      if (find(id) && !find(id)!.form) update(id, { base: form, form });
    },
    change(id: number | null, patch: Partial<EntryForm>) {
      const { form, saving } = find(id) ?? {};
      // what is being saved is what was there when Save was tapped, and the edit ends with it
      if (form && !saving) update(id, { form: { ...form, ...patch } });
    },
    /** The entry changed under the edit: from here on it's an edit of `row`, exactly as given. */
    rebase(id: number | null, row: Transaction, base: EntryForm, form: EntryForm) { update(id, { row, base, form }); },
    caret(id: number | null, caret: EntryDraft["caret"]) {
      // kept off the store's change path: it moves with every key and nothing draws it
      const draft = find(id);
      if (draft) draft.caret = caret;
    },
    /** The editor has gone: an edit with changes waits, anything else is over. */
    park(id: number | null) {
      const draft = find(id);
      if (!draft) return;
      if (draft.saving || isDirty(draft)) update(id, { open: false });
      else remove(id);
    },
    /** Writes the edit and ends it, wherever its editor went meanwhile. Refused, it's as it was. */
    async save(id: number | null, write: () => Promise<void>) {
      const draft = find(id);
      if (!draft || draft.saving) return;
      update(id, { saving: true });
      try {
        await write();
        remove(id);
      } catch (reason) {
        update(id, { saving: false });
        throw reason;
      }
    },
    clear() { if (get().list.length) set({ list: [] }); },
  };
}

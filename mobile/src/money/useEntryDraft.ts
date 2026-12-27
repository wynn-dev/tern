import { useCallback, useEffect, useMemo, useRef } from "react";
import { useFocusEffect } from "expo-router";
import { Keyboard, type TextInputInstance } from "react-native";
import { useStore } from "zustand";
import type { Transaction } from "../../../money/src/shared/types";
import { isDirty } from "./drafts";
import { useMoneyHost } from "./MoneyHost";
import type { EntryForm } from "./ledger";

/**
 * The unsaved edit of an entry (null: the new one), kept while you're elsewhere in Tern. `start` makes the form an edit
 * begins from, of the entry as given.
 */
export function useEntryDraft(id: number | null, start: (row?: Transaction, accountId?: number) => EntryForm) {
  const { drafts } = useMoneyHost();
  const now = useStore(drafts.store, state => state.list.find(item => item.id === id));
  // saved or discarded, it's shown as it was while the sheet slides away
  const last = useRef(now);
  if (now) last.current = now;
  const record = now ?? last.current;
  const latest = useRef(start);
  latest.current = start;
  const row = record?.row;
  const fresh = useMemo(() => latest.current(row, record?.accountId), [row, record?.accountId]);
  useEffect(() => drafts.begin(id, fresh), [drafts, id, fresh]);
  const draft = record?.form ?? fresh;
  const change = useCallback((patch: Partial<EntryForm>) => { drafts.begin(id, latest.current(drafts.find(id)?.row, drafts.find(id)?.accountId)); drafts.change(id, patch); }, [drafts, id]);
  const rebase = useCallback((next: Transaction, form: EntryForm) => drafts.rebase(id, next, latest.current(next), form), [drafts, id]);
  const save = useCallback((write: () => Promise<void>) => drafts.save(id, write), [drafts, id]);

  // the field the keyboard was in, and where in it: put back once as the editor opens, or is come back to from Find
  const saved = useRef(drafts.find(id)?.caret);
  const typing = useRef(false);
  const inputs = useRef(new Map<string, TextInputInstance>());
  /** Going somewhere over the editor. The keyboard goes first: a sheet opened over it leaves iOS keeping its room in the bars. */
  const leave = useCallback(() => {
    if (typing.current) saved.current = drafts.find(id)?.caret;
    Keyboard.dismiss();
  }, [drafts, id]);
  const asking = useRef(false);
  /** While something needs an answer first, the keyboard doesn't come back over it by itself. */
  const hold = useCallback((on: boolean) => { asking.current = on; }, []);
  useFocusEffect(useCallback(() => {
    if (!saved.current) return;
    // iOS gives the keyboard to nothing under a sheet until it has gone
    const timer = setTimeout(() => {
      if (asking.current) saved.current = undefined;
      else if (saved.current) inputs.current.get(saved.current.field)?.focus();
    }, 500);
    return () => clearTimeout(timer);
  }, []));
  const field = (name: string, value: string, set: (text: string) => void) => ({
    value, onChangeText: set, autoFocus: saved.current?.field === name,
    ref: (node: TextInputInstance | null) => { if (node) inputs.current.set(name, node); else inputs.current.delete(name); },
    onBlur: () => { typing.current = false; },
    onFocus: () => {
      const at = saved.current;
      if (at?.field === name && asking.current) {
        saved.current = undefined;
        return inputs.current.get(name)?.blur();
      }
      typing.current = true;
      if (at?.field === name && at.start != null) inputs.current.get(name)?.setSelection(Math.min(at.start, value.length), Math.min(at.end ?? at.start, value.length));
      saved.current = undefined;
      if (at?.field !== name) drafts.caret(id, { field: name });
    },
    onSelectionChange: (event: { nativeEvent: { selection: { start: number; end: number } } }) => {
      if (!saved.current) drafts.caret(id, { field: name, ...event.nativeEvent.selection });
    },
  });
  return { row, next: record?.next, initial: record?.base ?? fresh, draft, change, dirty: isDirty(record), saving: !!record?.saving, save, rebase, field, leave, hold,
    discard: () => drafts.remove(id) };
}

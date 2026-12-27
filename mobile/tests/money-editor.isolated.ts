import { beforeEach, expect, mock, test } from "bun:test";

// The entry editor's own logic, with its controls as names: what a save sends, and what it does when the entry changed.
const root = `${import.meta.dir}/../src`;
const react = await import(`${import.meta.dir}/../node_modules/react/index.js`);
const { QueryClient, QueryObserver } = await import("@tanstack/react-query");
let state: unknown[] = [];
let slot = 0;
const hooks = {
  useState(initial: unknown) {
    const index = slot++;
    if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
    const values = state;
    return [values[index], (next: unknown) => { values[index] = next; }];
  },
  useEffect(run: () => void, deps: unknown[]) {
    const last = hooks.useRef(undefined) as { current?: unknown[] };
    if (last.current?.every((value, index) => Object.is(value, deps[index]))) return;
    last.current = deps;
    run();
  },
  useRef: (current: unknown): { current: unknown } => hooks.useState({ current })[0] as { current: unknown },
  useMemo: (compute: () => unknown) => compute(),
};
mock.module("react", () => ({ ...react, ...hooks, default: { ...react, ...hooks } }));
mock.module("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles }, Pressable: "Pressable", View: "View", Text: "Text", Alert: { alert() {} },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
mock.module("expo-symbols", () => ({ SymbolView: "SymbolView" }));
let live: { data?: unknown; error?: unknown } = {};
let watching = false;
const reread = mock(async () => {});
const stand = { setQueryData: (_key: unknown, data: unknown) => { live = { data }; }, cancelQueries: async () => {}, invalidateQueries: reread };
// a real client and its check of the entry, for what only they show
let real: { client: InstanceType<typeof QueryClient>; check?: InstanceType<typeof QueryObserver> } | undefined;
mock.module("@tanstack/react-query", () => ({
  useInfiniteQuery: () => ({}), useQuery(options: { enabled: boolean; queryKey: readonly unknown[] }) {
    watching = options.enabled;
    if (!real) return live;
    return (real.check ??= new QueryObserver(real.client, options)).getCurrentResult();
  },
  useQueryClient: () => real?.client ?? stand,
}));
mock.module(`${root}/components/theme.ts`, () => ({ C: {} }));
mock.module(`${root}/lib/haptics.ts`, () => ({ haptic: { select() {}, error() {} } }));
mock.module(`${root}/money/category.tsx`, () => ({ CategorySheet: "CategorySheet", useCategories: () => ({ items: [], data: [] }), useCategorize: () => ({}), useLastCategory() {}, useWaitingEdit() {} }));
mock.module(`${root}/money/Conflict.tsx`, () => ({ EntryConflict: "EntryConflict" }));
let asked: { title: string; message: string; proceed(): void } | undefined;
const problems: string[] = [];
mock.module(`${root}/money/Controls.tsx`, () => ({ ChoiceSheet: "ChoiceSheet", confirm: (title: string, message: string, _action: string, proceed: () => void) => { asked = { title, message, proceed }; }, DateRow: "DateRow", Picker: "Picker", SwitchRow: "SwitchRow", useAction: () => ({ run: (action: () => Promise<void>) => action().catch(error => { problems.push(error.message); }) }), useDebounce: (text: string) => text }));
mock.module(`${root}/money/design.tsx`, () => ({ AccountName: "AccountName", AmountField: "AmountField", EntryMark: "EntryMark", Figure: "Figure", InlineAction: "InlineAction", Item: "Item", List: "List", TextAction: "TextAction", tone: {}, type: {}, MARGIN: 20, support: "" }));
const saveEntry = mock(async (_row: unknown, _patch: unknown): Promise<unknown> => ({}));
const api = mock(async (_path: string, _init?: unknown): Promise<unknown> => undefined);
const refresh = mock(async () => { if (real) await refreshMoney(real.client); });
const checkedDelete = true;
const notes: string[] = [];
mock.module(`${root}/money/native.tsx`, () => ({
  useMoney: () => ({ settings: { currency: "GBP" }, notify: (text: string) => notes.push(text), saveEntry, api, refresh, owner: false, checkedDelete, find() {}, editEntry() {}, suspended: false }),
  useRead: () => ({}), useBar() {}, Button: "Button", Field: "Field", Form: "Form", Group: "Group", IconButton: "IconButton", Load: "Load", Page: "Page", Row: "Row",
}));
const { createDrafts, isDirty } = await import(`${root}/money/drafts.ts`);
const drafts = createDrafts();
const hold = mock((_on: boolean) => {});
mock.module(`${root}/money/useEntryDraft.ts`, () => ({ useEntryDraft: (id: number, start: (row: unknown) => unknown) => {
  drafts.begin(id, start(drafts.find(id).row));
  const now = drafts.find(id);
  return { row: now.row, initial: now.base, draft: now.form, dirty: isDirty(now), saving: now.saving, change: (patch: object) => drafts.change(id, patch),
    save: (write: () => Promise<void>) => drafts.save(id, write), rebase: (row: unknown, form: unknown) => drafts.rebase(id, row, start(row), form),
    field: (_name: string, value: string, set: (text: string) => void) => ({ value, onChangeText: set }), hold, discard: () => drafts.remove(id) };
} }));
const { Refused, refreshMoney } = await import(`${root}/money/session.ts`);
const { EntryEditor, useDeleteEntries } = await import(`${root}/money/Entry.tsx`);

const accounts = [{ id: 1, currency: "GBP", name: "Current", onBudget: true }];
const row = { id: 9, accountId: 1, accountName: "Current", date: "2026-12-01", amount: -1250, notes: "", status: "cleared", categoryId: 3, categoryName: "Travel", payeeId: 4,
  payeeName: "Trainline", transferId: null, transferAccountId: null, transferAmount: null };
type Element = { type: string; props: Record<string, any> };
const nodes = (tree: unknown): Element[] => Array.isArray(tree) ? tree.flatMap(nodes) : react.isValidElement(tree) ? [tree as Element, ...nodes((tree as Element).props.children)] : [];
const close = mock(() => {});
function editor() {
  slot = 0;
  const form = EntryEditor({ id: 9, accounts, close }) as Element;
  return { form: form.props, conflict: nodes(form).find(node => node.type === "EntryConflict")?.props };
}
const settle = () => new Promise(resolve => setTimeout(resolve));

beforeEach(() => {
  state = []; live = { data: row }; real = undefined; reread.mockClear(); notes.length = 0; close.mockClear(); saveEntry.mockClear(); refresh.mockClear(); hold.mockClear(); drafts.clear();
  drafts.open({ row });
  editor();
  drafts.change(9, { notes: "Train to Leeds" });
});

test("a save sends what was typed and nothing else, once, and closes", async () => {
  editor().form.onSave();
  editor().form.onSave();
  expect(watching).toBe(false);
  await settle();
  expect(saveEntry.mock.calls).toEqual([[row, { notes: "Train to Leeds" }]]);
  expect(notes).toEqual(["Changes saved"]);
  expect(close).toHaveBeenCalledTimes(1);
});

test("refused over the same field, it writes nothing more until one is chosen, then saves against the entry as it is", async () => {
  const current = { ...row, notes: "Refunded", categoryId: 8 };
  saveEntry.mockImplementationOnce(async () => { throw new Refused("This entry changed since you opened it.", 409, current); });
  editor().form.onSave();
  await settle();
  const { form, conflict } = editor();
  expect(form.disabled).toBe(true);
  expect(conflict!.parts).toEqual(["notes"]);
  expect(conflict!.draft.notes).toBe("Train to Leeds");
  expect(close).not.toHaveBeenCalled();
  conflict!.keep();
  const kept = editor();
  expect(kept.conflict).toBeUndefined();
  expect(kept.form.disabled).toBe(false);
  expect(saveEntry).toHaveBeenCalledTimes(1);
  // the category changed elsewhere isn't put back
  expect(drafts.find(9).form).toMatchObject({ notes: "Train to Leeds", categoryId: 8 });
  kept.form.onSave();
  await settle();
  expect(saveEntry.mock.calls[1]).toEqual([current, { notes: "Train to Leeds" }]);
});

test("Use Current takes the entry's side and leaves nothing to save", async () => {
  live = { data: { ...row, notes: "Refunded" } };
  editor().conflict!.give();
  expect(editor().conflict).toBeUndefined();
  expect(drafts.find(9).form.notes).toBe("Refunded");
  expect(isDirty(drafts.find(9))).toBe(false);
  expect(saveEntry).not.toHaveBeenCalled();
});

test("resumed over the same field, the keyboard stays away from the question and the pages under it are read again", async () => {
  editor();
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(reread).not.toHaveBeenCalled();
  live = { data: { ...row, notes: "Refunded" } };
  expect(editor().form.stopped).toBe(true);
  expect(hold).toHaveBeenLastCalledWith(true);
  await settle();
  expect(reread).toHaveBeenCalled();
  expect(drafts.find(9).form.notes).toBe("Train to Leeds");
});

test("resumed after the entry was deleted elsewhere, it and the pages under it are read once more and Save stays off", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 15_000 } } });
  let lists = 0;
  const list = new QueryObserver(client, { queryKey: ["/transactions"], queryFn: async () => ++lists });
  const leave = [list.subscribe(() => {})];
  await settle();
  api.mockClear();
  api.mockImplementation(async () => { await settle(); throw new Refused("Not found", 404); });
  state = [];
  real = { client };
  const off: boolean[] = [];
  editor();
  leave.push(real.check!.subscribe(() => off.push(editor().form.disabled)));
  await new Promise(resolve => setTimeout(resolve, 100));
  for (const stop of leave) stop();
  api.mockImplementation(async () => undefined);
  client.clear();
  expect(api.mock.calls.map(([path]) => path)).toEqual(["/transactions/9"]);
  expect(lists).toBe(2);
  expect(off.slice(off.indexOf(true))).toEqual([true]);
});

test("resumed over changes elsewhere in the entry, the edit follows them without asking", async () => {
  const current = { ...row, date: "2026-12-04", amount: -1300 };
  live = { data: current };
  editor();
  const { form, conflict } = editor();
  expect(conflict).toBeUndefined();
  expect(drafts.find(9).form).toMatchObject({ notes: "Train to Leeds", date: "2026-12-04", value: "13.00" });
  form.onSave();
  await settle();
  expect(saveEntry.mock.calls).toEqual([[current, { notes: "Train to Leeds" }]]);
});

test("refused over another field, it says so and waits for Save again", async () => {
  saveEntry.mockImplementationOnce(async () => { throw new Refused("This entry changed since you opened it.", 409, { ...row, categoryId: 8 }); });
  editor().form.onSave();
  await settle();
  editor();
  const { form, conflict } = editor();
  expect(conflict).toBeUndefined();
  expect(form.error).toContain("nothing was saved");
  expect(form.disabled).toBe(false);
  expect(saveEntry).toHaveBeenCalledTimes(1);
});

test("an unanswered save keeps the edit, and a deleted entry can't be saved to", async () => {
  saveEntry.mockImplementationOnce(async () => { throw new Error("Couldn’t confirm the change."); });
  editor().form.onSave();
  await settle();
  expect(editor().form.error).toBe("Couldn’t confirm the change.");
  expect(drafts.find(9).form.notes).toBe("Train to Leeds");
  live = { error: new Refused("Not found", 404) };
  expect(editor().form).toMatchObject({ disabled: true });
  expect(editor().form.error).toContain("deleted");
});

test("a confirmed delete is sent once; refused, it says nothing was deleted and shows the entries as they are", async () => {
  const check = expect.stringMatching(/^[0-9a-f]{14}$/);
  const refused = "An entry changed, so nothing was deleted. Check the latest details before trying again.";
  const lost = "Couldn’t confirm the change. Check the entry before trying again.";
  for (const [answer, said, reads] of [
    [undefined, [], 0], [new Refused("Check the details and try again.", 409), [refused], 1], [new Refused("Not found", 404), [refused], 1],
    // it may have been deleted: nobody can say it wasn't, and it's never sent again
    [new Error(lost), [lost], 0],
  ] as const) {
    api.mockClear(); refresh.mockClear(); close.mockClear(); problems.length = notes.length = 0; asked = undefined;
    if (answer) api.mockImplementationOnce(async () => { throw answer; });
    await useDeleteEntries()([row] as never, close);
    expect(asked).toMatchObject({ title: "Delete Transaction?" });
    expect(api).not.toHaveBeenCalled();
    asked!.proceed();
    await settle();
    expect(api.mock.calls).toEqual([["/transactions", { method: "DELETE", body: { ids: [9], expected: check } }]] as never);
    expect(problems).toEqual([...said]);
    expect(refresh).toHaveBeenCalledTimes(reads);
    expect(close).toHaveBeenCalledTimes(answer ? 0 : 1);
    expect(notes).toEqual(answer ? [] : ["Transaction deleted"]);
  }
});

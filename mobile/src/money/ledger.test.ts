import { expect, test } from "bun:test";
import type { Account, Transaction } from "../../../money/src/shared/types";
import { deletionCheck } from "../../../money/src/shared/deletion";
import { wordSize } from "./format";
import { decimal, minor, type Api, type RequestOptions } from "./data";
import { accountGroups, categorySides, changes, checkEntries, dayTotals, deletion, entryForm, filterPeriod, filters, grouping, holdingSummary, mergeEntry, subtotal, timeAxis, undoImport, type EntryForm } from "./ledger";

test("the account chart spaces irregular valuations by date, not by sample count", () => {
  const history = ["2026-03-01", "2026-03-03", "2026-03-31"].map(date => ({ date, value: 100 }));
  expect(timeAxis(history)).toEqual([0, 2 / 30, 1]);
  expect(timeAxis(history.slice(0, 1))).toEqual([0]);
});

test("account subtotals never sum mixed currencies or value missing rates at zero", () => {
  const accounts = [{ balance: 450, budgetBalance: 300 }, { balance: -210, budgetBalance: null }] as Account[];
  expect(subtotal(accounts, true)).toEqual({ amount: 240, missing: 0 });
  expect(subtotal(accounts, false)).toEqual({ amount: 300, missing: 1 });
  expect(subtotal(accounts.slice(1), false)).toEqual({ amount: null, missing: 1 });
});

test("account groups always separate closed accounts and show each account once", () => {
  const accounts = [{ type: "savings", currency: "EUR", onBudget: true }, { type: "investment", currency: "GBP", onBudget: false },
    { type: "checking", currency: "EUR", onBudget: true, closed: true }] as Account[];
  for (const by of grouping) {
    const groups = accountGroups(accounts, by);
    expect(groups.at(-1)).toEqual({ title: "Closed", items: [accounts[2]] });
    expect(groups.flatMap(group => group.items)).toEqual(accounts);
  }
});

test("holdings never mix valuations from different days", () => {
  const pair = [{ asOf: "2026-03-01", value: 250 }, { asOf: "2026-03-01", value: -50 }];
  expect(holdingSummary(pair, { date: "2026-03-01", value: 300 })).toMatchObject({ total: 200, difference: 100 });
  expect(holdingSummary(pair, { date: "2026-03-02", value: 300 })?.difference).toBeNull();
  pair[1].asOf = "2026-03-02";
  expect(holdingSummary(pair)).toBeNull();
});

const row: Transaction = {
  id: 8, date: "2026-04-04", accountId: 1, accountName: "Card", amount: -300, payeeName: "Shop", payeeId: 3,
  categoryId: null, categoryName: null, notes: " delivery ", status: "pending", transferId: null, transferAmount: null,
  transferAccountId: null, transferAccountName: null, transferKept: false, startingBalance: false,
  importedId: null, importedPayee: null, bookedDate: null,
};
const first = { ...row, payeeName: null, payeeId: null, transferId: 9, transferAccountId: 2, transferAmount: 289 };
const second = { ...first, id: 9, transferId: 8, accountId: 2, transferAccountId: 1, amount: 289, transferAmount: -300, categoryId: 7 };
function fixture(...responses: unknown[]) {
  const calls: [string, RequestOptions | undefined][] = [];
  const api: Api = async <Result>(path: string, init?: RequestOptions) => {
    calls.push([path, init]);
    return responses.shift() as Result;
  };
  return { calls, api };
}

test("Undo sends only editable fields and keeps pending amounts and explicit null categories", async () => {
  const { calls, api } = fixture();
  const plan = await deletion(api, [row], "ledger", false);
  await plan.undo?.();
  expect(calls).toEqual([["/transactions", { method: "POST", body: [{ accountId: 1, amount: -300, categoryId: null,
    payeeId: 3, date: row.date, notes: row.notes, status: "pending" }] }]]);
});

test("one imported, linked or opening row makes the entire selection irreversible", async () => {
  const { calls, api } = fixture();
  for (const data of [{ importedId: "er:20" }, { importedId: "h:1" }, { importedId: "pend:3" }, { importedId: "csv:3" },
    { importedPayee: "Market" }, { bookedDate: row.date }, { startingBalance: true }, { ...first, transferKept: true }]) {
    const plan = await deletion(api, [row, { ...row, ...data, id: 4 }], "owner", false);
    expect(plan.undo).toBeUndefined();
    expect(plan.message).toContain("can’t be undone");
    if (data.importedId && !data.importedId.startsWith("csv")) expect(plan.message).toContain("won’t return on sync");
  }
  expect(calls).toHaveLength(0);
});

test("confirmation requires the exact rows again, not a match by payee or amount, after external changes", () => {
  const another = { ...row, id: 21 };
  expect(() => checkEntries([row], [another])).toThrow("entry changed");
  expect(() => checkEntries([row, another], [row])).toThrow("entry changed");
  for (const change of [{ transferKept: true }, { transferId: 99 }, { transferAmount: 0 }, { notes: "New" }, { status: "cleared" as const }]) {
    expect(() => checkEntries([first, second], [second, { ...first, ...change }])).toThrow("entry changed");
  }
  expect(() => checkEntries([{ ...row, balance: 100, createdInChange: true }, another], [another, row])).not.toThrow();
});

test("generated transfer Undo restores the categorized leg and FX amount only once, even from its opposite side", async () => {
  for (const rows of [[first], [first, second], [second, first]]) {
    const { api, calls } = fixture(second);
    const plan = await deletion(api, rows, "owner", false);
    expect(plan.count).toBe(2);
    expect(plan.message.includes("Also deletes")).toBe(rows.length === 1);
    if (rows.length === 1) expect(calls[0][0]).toBe("/transactions/9");
    await plan.undo?.();
    expect(calls.filter(([, options]) => options)).toEqual([["/transactions", { method: "POST", body: [{ accountId: 2,
      amount: 289, transferAccountId: 1, transferAmount: -300, categoryId: 7, status: "pending", date: row.date, notes: row.notes }] }]]);
  }
});

test("an edit to the unselected transfer leg during confirmation stops the entire deletion", async () => {
  const { api, calls } = fixture(second, first, { ...second, categoryId: 6 });
  const plan = await deletion(api, [first], "ledger", false);
  await expect(plan.commit()).rejects.toThrow("entry changed");
  expect(calls.every(([, options]) => !options)).toBe(true);
});

test("a transfer's other side that can't be read stops the delete before it's asked about", async () => {
  const calls: string[] = [];
  const api = (async (path: string) => { calls.push(path); throw new Error("Couldn’t reach Tern"); }) as never;
  await expect(deletion(api, [first], "owner", true)).rejects.toThrow("reach Tern");
  expect(calls).toEqual(["/transactions/9"]);
});

test("linked entries stay unlinked unless selected, and a changed leg cannot be guessed from fields", async () => {
  const { api } = fixture({ ...second, id: 90 });
  const linked = { ...first, transferKept: true };
  const plan = await deletion(api, [linked], "owner", false);
  expect(plan.count).toBe(1);
  expect(plan.message).toContain("stay, unlinked");
  expect(plan.undo).toBeUndefined();
  const both = await deletion(api, [linked, { ...second, transferKept: true }], "owner", false);
  expect(both.message).not.toContain("stay, unlinked");
  expect(both.undo).toBeUndefined();
  await expect(deletion(api, [first], "ledger", false)).rejects.toThrow("transfer changed");
});

test("a Tern that checks a delete gets what was confirmed, once, with nothing read again", async () => {
  const other = { ...row, id: 21 };
  for (const [rows, ids, taken] of [
    [[row], [8], [row]], [[row, other], [8, 21], [row, other]],
    [[first], [8], [first, second]], [[first, second], [8, 9], [first, second]],
    // the other side was recorded on its own, so it stays
    [[{ ...first, transferKept: true }], [8], [{ ...first, transferKept: true }]],
  ] as [Transaction[], number[], Transaction[]][]) {
    const { api, calls } = fixture(...(taken.length > rows.length ? [second] : []));
    const plan = await deletion(api, rows, "ledger", true);
    const before = calls.length;
    await plan.commit(async () => { throw new Error("read again"); });
    expect(calls.slice(before)).toEqual([["/transactions", { method: "DELETE", body: { ids, expected: deletionCheck(taken) } }]]);
  }
});

test("a Tern that can't check a delete is never sent the check, which it would ignore", async () => {
  const { api, calls } = fixture(second, first, second);
  await (await deletion(api, [first], "ledger", false)).commit();
  expect(calls.map(([path, init]) => [path, init?.body])).toEqual([["/transactions/9", undefined], ["/transactions/8", undefined],
    ["/transactions/9", undefined], ["/transactions", { ids: [8] }]]);
});

test("whole-import Undo reads all pages before deleting only exact created ids in one operation", async () => {
  const { api, calls } = fixture({ total: 3, items: [{ ...row, createdInChange: true }, { ...row, id: 3, createdInChange: false }] },
    { total: 3, items: [{ ...row, id: 12, createdInChange: true }] });
  await undoImport(api, 4);
  expect(calls).toEqual([["/transactions?change=4&limit=200&offset=0", undefined], ["/transactions?change=4&limit=200&offset=2", undefined],
    ["/transactions", { method: "DELETE", body: { ids: [8, 12] } }]]);
});

test("a notes edit never rewrites dates, pending status, FX or import metadata", () => {
  const imported = { ...first, importedId: "h:3", bookedDate: row.date };
  expect(changes(imported, { ...imported, transferAccountId: 2, transferAmount: 289, notes: "new" })).toEqual({ notes: "new" });
  expect(filters("/transactions?scope=goal&from=2026-03-02&to=2026-05-01&accountIds=1,2&categoryIds=7,9&change=88"))
    .toMatchObject({ scope: "goal", from: "2026-03-02", to: "2026-05-01", accountIds: [1, 2], categoryIds: [7, 9], change: 88 });
  for (const currency of ["JPY", "EUR", "KWD"]) expect(minor(decimal(-789, currency), currency)).toBe(-789);
  expect(minor("1.234", "EUR")).toBeNull();
});

test("the amount keypad's comma is a decimal point: 42,80 is exactly 42.80", () => {
  expect(minor("42,80", "EUR")).toBe(4280);
  expect(minor("42,80", "EUR")).toBe(minor("42.80", "EUR"));
  expect(minor("42,8", "EUR")).toBe(4280);
  expect(minor(",5", "EUR")).toBe(50);
  expect(minor("1234567,89", "EUR")).toBe(123456789);
  expect(minor("42,801", "EUR")).toBeNull();
  expect(minor("1,234.50", "EUR")).toBeNull();
});

test("a day's total shows only when it is the whole day's plain sum: no transfers, one currency, nothing left to load", () => {
  const accounts = [{ id: 1, currency: "GBP" }, { id: 2, currency: "GBP" }, { id: 3, currency: "EUR" }];
  const entry = (id: number, date: string, amount: number, extra: Partial<Transaction> = {}) =>
    ({ id, date, amount, accountId: 1, transferId: null, startingBalance: false, ...extra }) as Transaction;
  const rows = [
    // a £10 purchase beside a £100 transfer from checking to a credit card: a cash flow drill counts the transfer, so no total
    entry(1, "2026-12-20", -1000), entry(2, "2026-12-20", -10000, { transferId: 3 }), entry(3, "2026-12-20", 10000, { accountId: 2, transferId: 2 }),
    entry(4, "2026-12-19", -500), entry(5, "2026-12-19", -250),
    entry(6, "2026-12-18", -100), entry(7, "2026-12-18", -100, { accountId: 3 }),
    entry(8, "2026-12-17", -100, { startingBalance: true }),
    entry(9, "2026-12-16", -100),
  ];
  const all = dayTotals(rows, accounts, false);
  expect(all.get("2026-12-20")).toBeUndefined();
  expect(all.get("2026-12-19")).toEqual({ currency: "GBP", amount: -750, mixed: false } as never);
  expect(all.get("2026-12-18")).toBeUndefined();
  expect(all.get("2026-12-17")).toBeUndefined();
  expect(all.get("2026-12-16")?.amount).toBe(-100);
  // with another page still to load, the last loaded day may go on into it (81 same-day charges, 80 to a page)
  const partial = Array.from({ length: 80 }, (_, i) => entry(100 + i, "2026-12-01", -100));
  expect(dayTotals(partial, accounts, true).get("2026-12-01")).toBeUndefined();
  expect(dayTotals(partial, accounts, false).get("2026-12-01")?.amount).toBe(-8000);
  expect(dayTotals([...rows, ...partial], accounts, true).get("2026-12-19")?.amount).toBe(-750);
});

test("Custom Dates stays chosen on a range that matches a preset, so From and Through can show", () => {
  const spans = { month: ["2026-12-01", "2026-12-31"], last: ["2026-11-01", "2026-11-30"] };
  const drilled = { from: "2026-11-01", to: "2026-11-30" };
  expect(filterPeriod(drilled, spans, false)).toBe("last");
  expect(filterPeriod(drilled, spans, true)).toBe("custom");
  expect(filterPeriod({}, spans, false)).toBe("any");
  expect(filterPeriod({ from: "2026-11-03" }, spans, false)).toBe("custom");
});

test("an edit resumed over a changed entry keeps what was typed, follows the rest, and names only real conflicts", () => {
  const accounts = [{ id: 1, currency: "GBP", onBudget: true }, { id: 2, currency: "EUR", onBudget: true }] as Account[];
  const entry = { ...row, accountId: 1, transferAccountId: null, transferAmount: null, transferId: null, amount: -1250, notes: "", categoryId: 3 };
  const base = entryForm(entry, accounts);
  expect(base).toMatchObject({ incoming: false, value: "12.50", received: "" });
  const typed = { ...base, notes: "Train to Lee" };
  // someone else's category survives, and isn't put back by this save
  const other = mergeEntry(base, entryForm({ ...entry, categoryId: 8 }, accounts), typed, accounts);
  expect(other).toEqual({ draft: { ...typed, categoryId: 8 }, conflicts: [] });
  // the same field, changed to two things
  const now = entryForm({ ...entry, notes: "Refunded", date: "2026-01-02" }, accounts);
  expect(mergeEntry(base, now, typed, accounts)).toEqual({ draft: { ...now, notes: "Train to Lee" }, conflicts: ["notes"] });
  expect(mergeEntry(base, now, typed, accounts, true).draft).toEqual(now);
  // the same thing typed in both places is no conflict
  expect(mergeEntry(base, entryForm({ ...entry, notes: "Train to Lee" }, accounts), typed, accounts).conflicts).toEqual([]);
});

test("a typed amount never lands on another account's currency, nor a picked category on a transfer", () => {
  const accounts = [{ id: 1, currency: "GBP", onBudget: true }, { id: 2, currency: "EUR", onBudget: true }] as Account[];
  const entry = { ...row, accountId: 1, transferAccountId: null, transferAmount: null, transferId: null, amount: -1250, categoryId: null };
  const base = entryForm(entry, accounts);
  const moved = entryForm({ ...entry, accountId: 2 }, accounts);
  const amount = mergeEntry(base, moved, { ...base, value: "13" }, accounts);
  expect(amount.conflicts).toEqual(["money"]);
  expect(amount.draft).toMatchObject({ accountId: 1, value: "13" });
  expect(mergeEntry(base, moved, { ...base, value: "13" }, accounts, true).draft).toMatchObject({ accountId: 2, value: "12.50" });
  const transfer = entryForm({ ...entry, transferAccountId: 2, transferAmount: 1400, transferId: 77 }, accounts);
  const picked = mergeEntry(base, transfer, { ...base, categoryId: 5 }, accounts);
  expect(picked.conflicts).toEqual(["category"]);
  expect(picked.draft).toEqual(transfer);
});

test("making an entry a transfer asks before it clears a payee or category changed elsewhere", () => {
  const accounts = [{ id: 1, currency: "GBP", onBudget: true }, { id: 2, currency: "GBP", onBudget: true }, { id: 3, currency: "GBP", onBudget: false }] as Account[];
  const entry = { ...row, accountId: 1, transferAccountId: null, transferAmount: null, transferId: null, amount: -1250, categoryId: 3, payeeId: 4, payeeName: "Old" };
  const base = entryForm(entry, accounts);
  const typed = { ...base, transferId: 2, categoryId: null };
  const corrected = entryForm({ ...entry, payeeId: 5, payeeName: "Corrected" }, accounts);
  const asked = mergeEntry(base, corrected, typed, accounts);
  expect(asked.conflicts).toEqual(["payee"]);
  // kept, it's still the transfer; given up, the entry is as it is now, its category too
  expect(asked.draft).toEqual({ ...typed, payee: corrected.payee });
  expect(mergeEntry(corrected, corrected, asked.draft, accounts).conflicts).toEqual([]);
  expect(mergeEntry(base, corrected, { ...typed, notes: "Rent" }, accounts, true).draft).toEqual({ ...corrected, notes: "Rent" });
  // a category put on it elsewhere, where it had none
  const bare = entryForm({ ...entry, categoryId: null }, accounts);
  const sorted = mergeEntry(bare, base, { ...bare, transferId: 2 }, accounts);
  expect(sorted.conflicts).toEqual(["category"]);
  expect(sorted.draft).toMatchObject({ transferId: 2, categoryId: null });
  expect(mergeEntry(bare, base, { ...bare, transferId: 2 }, accounts, true).draft).toEqual(base);
  // to an account off the budget too: it may have joined the budget since the accounts were read
  const tracked = mergeEntry(bare, base, { ...bare, transferId: 3 }, accounts);
  expect(tracked).toEqual({ draft: { ...bare, transferId: 3 }, conflicts: ["category"] });
  expect(mergeEntry(base, base, tracked.draft, accounts).conflicts).toEqual([]);
  expect(mergeEntry(bare, base, { ...bare, transferId: 3 }, accounts, true).draft).toEqual(base);
  expect(mergeEntry(base, corrected, { ...base, value: "13" }, accounts).conflicts).toEqual([]);
  // the amount given back takes the transfer with it, and so what the transfer cleared
  const amount = entryForm({ ...entry, amount: -1300 }, accounts);
  expect(mergeEntry(base, amount, typed, accounts)).toMatchObject({ conflicts: ["money"] });
  expect(mergeEntry(base, amount, typed, accounts, true).draft).toEqual(amount);
});

test("what a transfer would clear is asked about even when the edit holds the same payee or category", () => {
  const accounts = [{ id: 1, currency: "GBP", onBudget: true }, { id: 2, currency: "GBP", onBudget: true }, { id: 3, currency: "GBP", onBudget: false }, { id: 4, currency: "GBP", onBudget: false }] as Account[];
  const entry = { ...row, accountId: 1, transferAccountId: null, transferAmount: null, transferId: null, amount: -1250, categoryId: null, payeeId: 4, payeeName: "Old" };
  const base = entryForm(entry, accounts);
  const corrected = entryForm({ ...entry, payeeId: 5, payeeName: "Corrected" }, accounts);
  const typed = { ...base, payee: corrected.payee, transferId: 2 };
  expect(mergeEntry(base, corrected, typed, accounts)).toEqual({ draft: typed, conflicts: ["payee"] });
  expect(mergeEntry(base, corrected, typed, accounts, true).draft).toEqual(corrected);
  // not a transfer, nothing is cleared, and the same payee in both places is no conflict
  expect(mergeEntry(base, corrected, { ...typed, transferId: null }, accounts).conflicts).toEqual([]);
  // already the same transfer there: saving clears nothing
  const linked = entryForm({ ...entry, payeeId: 5, payeeName: "Corrected", transferAccountId: 2, transferAmount: 1250, transferId: 77 }, accounts);
  expect(mergeEntry(base, linked, { ...linked, notes: "Rent" }, accounts).conflicts).toEqual([]);
  // a category picked for a transfer off the budget, then the entry moved off the budget as well
  const sorted = entryForm({ ...entry, categoryId: 3 }, accounts);
  const away = { ...base, categoryId: 3, transferId: 3, accountId: 4 };
  expect(mergeEntry(base, sorted, away, accounts).conflicts).toEqual(["category"]);
  expect(mergeEntry(base, sorted, away, accounts, true).draft).toEqual(sorted);
  expect(mergeEntry(base, sorted, { ...away, accountId: 1 }, accounts).conflicts).toEqual(["category"]);
  // moved there to the same account: saving moves nothing, so the category stays
  const same = entryForm({ ...entry, categoryId: 3, transferAccountId: 3, transferAmount: 1250, transferId: 77, payeeId: null, payeeName: null }, accounts);
  expect(mergeEntry(base, same, { ...base, transferId: 3, received: "12.50", notes: "Rent" }, accounts)).toEqual({ draft: { ...same, notes: "Rent" }, conflicts: [] });
});

test("the category a transfer's picker emptied never clears the entry's own once that transfer is there, or is given up", () => {
  const accounts = [{ id: 1, currency: "GBP", onBudget: true }, { id: 2, currency: "GBP", onBudget: false }, { id: 3, currency: "GBP", onBudget: false }] as Account[];
  const spent = { ...row, accountId: 1, transferAccountId: null, transferAmount: null, transferId: null, amount: -1200, categoryId: 3 };
  const lent = { ...spent, payeeId: null, payeeName: null, transferAccountId: 2, transferAmount: 1200, transferId: 77 };
  const moved = { ...lent, transferAccountId: 3 };
  const form = (entry: typeof lent | typeof spent) => entryForm(entry as Transaction, accounts);
  // both made it the same transfer, moved it to the same account, or took the transfer off
  for (const [was, is] of [[spent, lent], [lent, moved], [lent, spent]] as const) {
    const picked = { ...form(was), transferId: is.transferAccountId, received: "", categoryId: null, notes: "Memo" };
    for (const give of [false, true]) expect(mergeEntry(form(was), form(is), picked, accounts, give).draft.categoryId).toBe(3);
    // with nothing to ask about either: it's followed, and so is one corrected there
    const quiet = { ...picked, received: form(is).received };
    expect(mergeEntry(form(was), form({ ...is, categoryId: 8 }), quiet, accounts)).toEqual({ draft: { ...form({ ...is, categoryId: 8 }), notes: "Memo" }, conflicts: [] });
    // a category picked after it is a choice
    expect(mergeEntry(form(was), form(is), { ...quiet, categoryId: 5 }, accounts).draft.categoryId).toBe(5);
    expect(mergeEntry(form(was), form({ ...is, categoryId: 8 }), { ...quiet, categoryId: 5 }, accounts).conflicts).toEqual(["category"]);
  }
  // taking the transfer off, given up for an amount changed there
  const unlinked = { ...form(lent), transferId: null, received: "", categoryId: null };
  const amount = form({ ...lent, amount: -1300, transferAmount: 1300 });
  expect(mergeEntry(form(lent), amount, unlinked, accounts)).toMatchObject({ conflicts: ["money"], draft: { transferId: null, categoryId: null } });
  expect(mergeEntry(form(lent), amount, unlinked, accounts, true).draft).toEqual(amount);
  // taken off there and sorted, while an amount was typed here: keeping that makes the transfer again, so all it clears is asked about
  const sorted = form({ ...spent, categoryId: 8, payeeId: 5, payeeName: "Corrected" });
  const typed = { ...form(lent), value: "13" };
  expect(mergeEntry(form(lent), sorted, typed, accounts).conflicts).toEqual(["money", "payee", "category"]);
  expect(mergeEntry(form(lent), sorted, typed, accounts, true).draft).toEqual(sorted);
  // None picked by itself stays the edit's own
  expect(mergeEntry(form(spent), form({ ...spent, notes: "Theirs" }), { ...form(spent), categoryId: null }, accounts)).toMatchObject({ conflicts: [], draft: { categoryId: null } });
});

test("a transfer given up for a payee or category changed elsewhere leaves the amount typed with it", () => {
  const accounts = [{ id: 1, currency: "GBP", onBudget: true }, { id: 2, currency: "GBP", onBudget: true }, { id: 3, currency: "GBP", onBudget: false }, { id: 4, currency: "EUR", onBudget: true }] as Account[];
  const spent = { ...row, accountId: 1, transferAccountId: null, transferAmount: null, transferId: null, amount: -1200, categoryId: 3, payeeId: 4, payeeName: "Old" };
  const lent = { ...spent, payeeId: null, payeeName: null, transferAccountId: 3, transferAmount: 1200, transferId: 77 };
  const form = (entry: typeof lent | typeof spent) => entryForm(entry as Transaction, accounts);
  for (const [was, is, part] of [[lent, { ...lent, categoryId: 8 }, "category"], [spent, { ...spent, payeeId: 5, payeeName: "Corrected" }, "payee"]] as const) {
    const typed = { ...form(was), transferId: 2, received: "", categoryId: null, value: "17", incoming: true };
    expect(mergeEntry(form(was), form(is), typed, accounts).conflicts).toEqual([part]);
    expect(mergeEntry(form(was), form(is), typed, accounts, true).draft).toEqual({ ...form(is), value: "17", incoming: true });
    // typed in another account's currency, it goes with that account
    expect(mergeEntry(form(was), form(is), { ...typed, accountId: 4 }, accounts, true).draft).toEqual(form(is));
    // an amount changed there as well is what was asked about
    const amount = { ...is, amount: -1300 };
    expect(mergeEntry(form(was), form(amount), typed, accounts, true).draft).toEqual(form(amount));
  }
});

test("a category conflict says what the entry has now and what keeping the edit leaves it with", () => {
  const accounts = [{ id: 1, currency: "GBP", onBudget: true }, { id: 2, currency: "GBP", onBudget: true }, { id: 3, currency: "GBP", onBudget: true }, { id: 4, currency: "GBP", onBudget: false }] as Account[];
  const names: Record<number, string> = { 5: "Food", 8: "Rent" };
  const sides = (base: EntryForm, current: EntryForm, draft: EntryForm) => {
    const { conflicts, draft: kept } = mergeEntry(base, current, draft, accounts);
    expect(conflicts).toContain("category");
    return categorySides(current, draft, kept, accounts, id => names[id]);
  };
  const plain = entryForm({ ...row, accountId: 1, transferAccountId: null, transferAmount: null, transferId: null, amount: -1200, categoryId: null }, accounts);
  const linked = { ...plain, payee: { id: null, name: "" }, transferId: 2, received: "12.00" };
  // Rent stored on a transfer within the budget, where a new one would have none: moving it clears that
  expect(sides(linked, { ...linked, categoryId: 8 }, { ...linked, transferId: 3 })).toEqual({ now: "Rent", own: "None" });
  expect(sides(linked, { ...linked, categoryId: 8 }, { ...linked, transferId: 3, categoryId: 8 })).toEqual({ now: "Rent", own: "None" });
  // to an account read as off the budget it may stay
  expect(sides(linked, { ...linked, categoryId: 8 }, { ...linked, transferId: 4, categoryId: 8 })).toEqual({ now: "Rent", own: "Rent, if this transfer takes one" });
  expect(sides(linked, { ...linked, categoryId: 8 }, { ...linked, transferId: 4, categoryId: 5 })).toEqual({ now: "Rent", own: "Food" });
  // picked for an entry that became a transfer meanwhile: keeping the edit can't put it there
  expect(sides(plain, linked, { ...plain, categoryId: 5 })).toEqual({ now: "None", own: "Food, but this transfer can’t take it" });
  expect(sides(plain, { ...linked, categoryId: 8 }, { ...plain, categoryId: 5 })).toEqual({ now: "Rent", own: "Food, but this transfer can’t take it" });
  expect(sides(plain, { ...plain, categoryId: 8 }, { ...plain, categoryId: 5 })).toEqual({ now: "Rent", own: "Food" });
});

test("an entry's name shrinks only as far as its longest word needs, at larger text too", () => {
  expect(wordSize("Ticketmaster", 26, undefined, 1)).toBe(26);
  expect(wordSize("Ticketmaster", 26, 240, 1)).toBe(26);
  // many short words wrap at full size
  expect(wordSize("Bakers and Roasters by the Sarphatipark", 26, 240, 1)).toBe(26);
  for (const [name, scale] of [["Bezorgrestaurant Amsterdam", 1], ["Ticketmaster", 1.8], ["Arbeitsunfähigkeitsversicherung", 1]] as const) {
    const size = wordSize(name, 26, 240, scale);
    expect(size).toBeLessThan(26);
    expect(size).toBeGreaterThanOrEqual(14);
  }
  // a word no size would fit still stays readable
  expect(wordSize("x".repeat(80), 26, 240, 1.8)).toBe(14);
});

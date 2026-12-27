import type { Account, AccountValue, Holding, NewTransaction, Transaction, TransactionFilter, TransactionPage, TransactionPatch } from "../../../money/src/shared/types";
import { decimal, type Api } from "./data";
import { deletionCheck } from "./deletion";
import { operation, type Role } from "./operation";

export const grouping = ["Type", "Budget", "Currency"] as const;

export function timeAxis(points: AccountValue[]) {
  const dates = points.map(item => Date.parse(item.date));
  const days = dates[dates.length - 1] - dates[0];
  return dates.map(date => days ? (date - dates[0]) / days : 0);
}

export function subtotal(accounts: Account[], native: boolean) {
  const balances = accounts.map(account => native ? account.balance : account.budgetBalance).filter(amount => amount != null);
  return { amount: balances.length ? balances.reduce((sum, amount) => sum + amount, 0) : null, missing: accounts.length - balances.length };
}

export function accountGroups(accounts: Account[], group: typeof grouping[number]) {
  const active = accounts.filter(account => !account.closed);
  const result = group === "Budget" ? [true, false].map(budget => ({
    title: budget ? "On budget" : "Tracking only", items: active.filter(item => item.onBudget === budget),
  })) : group === "Currency" ? [...new Set(active.map(item => item.currency))].sort().map(currency => ({
    title: currency, items: active.filter(item => item.currency === currency),
  })) : [
    { title: "Cash", items: active.filter(item => ["checking", "savings", "cash"].includes(item.type)) },
    { title: "Liabilities", items: active.filter(item => ["credit", "loan"].includes(item.type)) },
    { title: "Investments", items: active.filter(item => item.type === "investment") },
  ];
  result.push({ title: "Closed", items: accounts.filter(item => item.closed) });
  return result.filter(group => group.items.length);
}

export function holdingSummary(holdings: Pick<Holding, "asOf" | "value">[], valuation?: AccountValue) {
  const date = holdings[0]?.asOf;
  if (!date || holdings.some(item => item.asOf !== date)) return null;
  const total = holdings.reduce((sum, item) => sum + item.value, 0);
  return { total, date, difference: valuation?.date === date ? valuation.value - total : null };
}

export function transactionTitle(row: Transaction) {
  if (row.transferAccountName) return `${row.amount <= 0 ? "To" : "From"} ${row.transferAccountName}`;
  return row.payeeName || row.importedPayee || (row.startingBalance ? "Starting balance" : "Transaction");
}

export function filters(path: string): TransactionFilter {
  const params = new URLSearchParams(path.split("?")[1]);
  const ids = (key: string) => params.get(key)?.split(",").map(Number).filter(value => Number.isSafeInteger(value) && value > 0);
  const scope = params.get("scope");
  const status = params.get("status");
  return {
    accountId: ids("accountId")?.[0], accountIds: ids("accountIds"), categoryIds: ids("categoryIds") ?? ids("categoryId"),
    change: ids("change")?.[0], payeeId: ids("payeeId")?.[0], search: params.get("search") ?? undefined,
    from: params.get("from") || undefined, to: params.get("to") || undefined, uncategorized: params.get("uncategorized") === "true",
    status: status === "pending" || status === "cleared" ? status : undefined,
    scope: scope === "cash" || scope === "goal" || scope === "budget" || scope === "income" || scope === "spending" ? scope : undefined,
  };
}

export function takesCategory(accounts: Account[], source: number, target?: number | null) {
  return !!accounts.find(account => account.id === source)?.onBudget && (!target || accounts.find(account => account.id === target)?.onBudget === false);
}

/** Whether an entry still says what it did, whichever list it was read in. */
export function sameEntry(original: Transaction, now: Transaction) {
  return (Object.keys(original) as (keyof Transaction)[]).every(field => field === "balance" || field === "createdInChange" || now[field] === original[field]);
}

export function checkEntries(originals: Transaction[], current: Transaction[]) {
  const entries = new Map(current.map(entry => [entry.id, entry]));
  for (const original of originals) {
    const entry = entries.get(original.id);
    if (!entry || !sameEntry(original, entry)) {
      throw new Error("An entry changed. Check the latest details before trying again.");
    }
  }
}

export function changes(row: Transaction, input: NewTransaction): TransactionPatch {
  const patch: TransactionPatch = {};
  if (input.accountId !== row.accountId) patch.accountId = input.accountId;
  if (input.date !== row.date) patch.date = input.date;
  if (input.amount !== row.amount) patch.amount = input.amount;
  if (input.notes !== row.notes) patch.notes = input.notes;
  if (input.status !== row.status) patch.status = input.status;
  if (input.categoryId !== row.categoryId) patch.categoryId = input.categoryId;
  if (!input.transferAccountId && input.payeeName) patch.payeeName = input.payeeName;
  else if (!input.transferAccountId && input.payeeId !== row.payeeId) patch.payeeId = input.payeeId;
  if ((input.transferAccountId ?? null) !== row.transferAccountId) patch.transferAccountId = input.transferAccountId ?? null;
  if (input.transferAmount != null && (input.transferAmount !== row.transferAmount || patch.transferAccountId || patch.accountId)) patch.transferAmount = input.transferAmount;
  return patch;
}

/** An entry as its editor holds it: money as typed text, a sign, and what is picked. */
export type EntryForm = {
  date: string; accountId?: number; incoming: boolean; value: string; notes: string; categoryId: number | null;
  pending: boolean; transferId: number | null; received: string; payee: { id: number | null; name: string };
};

export function entryForm(row: Transaction, accounts: Pick<Account, "id" | "currency">[]): EntryForm {
  const text = (amount: number | null, id: number | null) => {
    const currency = accounts.find(account => account.id === id)?.currency;
    return amount == null || !currency ? "" : decimal(Math.abs(amount), currency);
  };
  return { date: row.date, accountId: row.accountId, incoming: row.amount > 0, value: text(row.amount, row.accountId), notes: row.notes,
    categoryId: row.categoryId, pending: row.status === "pending", transferId: row.transferAccountId,
    received: text(row.transferAmount, row.transferAccountId), payee: { id: row.payeeId, name: row.payeeName ?? "" } };
}

/** What an edit changes together. An amount only means something in its account's currency, and a transfer's other side follows it. */
const entryParts = {
  money: ["accountId", "incoming", "value", "transferId", "received"], payee: ["payee"], category: ["categoryId"],
  date: ["date"], status: ["pending"], notes: ["notes"],
} as const satisfies Record<string, readonly (keyof EntryForm)[]>;
export type EntryPart = keyof typeof entryParts;

/**
 * An unsaved edit brought up to date with an entry that changed under it: what wasn't touched follows the entry, so saving
 * never puts an old value back, and what was typed stays. `conflicts` are the parts changed both here and there, to two
 * different things, or changed there and cleared by saving this, whatever the edit itself holds for them. With `give`, those take the entry's value as well.
 */
export function mergeEntry(base: EntryForm, current: EntryForm, draft: EntryForm, accounts: Account[], give = false) {
  const differs = (one: EntryForm, other: EntryForm, part: EntryPart) =>
    entryParts[part].some(key => JSON.stringify(one[key]) !== JSON.stringify(other[key]));
  const parts = Object.keys(entryParts) as EntryPart[];
  // as the server saves it: a new transfer has no payee, and one within the budget no category. An account may have joined
  // the budget since `accounts` were read, so any moved transfer counts as clearing its category. An amount typed on a transfer that was taken off there makes it again
  const moved = draft.transferId != null && differs(draft, base, "money") && (draft.transferId !== current.transferId || draft.accountId !== current.accountId);
  const clears = (part: EntryPart) => moved && (part === "payee" ? current.transferId == null && !!current.payee.name :
    part === "category" && current.categoryId != null);
  // picking another transfer, or none, empties the category by itself. That None is no choice of one: it goes with the
  // pick, and says nothing about an entry that already has that transfer
  const emptied = draft.categoryId == null && draft.transferId !== base.transferId;
  const typed = parts.filter(part => part === "category" ? clears(part) || (differs(draft, base, part) && !(emptied && draft.transferId === current.transferId)) :
    differs(draft, base, part));
  const conflicts = parts.filter(part => differs(current, base, part) && (clears(part) || (typed.includes(part) && differs(draft, current, part))));
  // given up, a transfer goes whole, with the category it emptied
  const back = give && conflicts.some(part => part === "money" || clears(part));
  const kept = typed.filter(part => !(give && conflicts.includes(part)) && !(back && (part === "money" || (part === "category" && emptied))));
  const merged: EntryForm = { ...current, ...Object.fromEntries(kept.flatMap(part => entryParts[part].map(key => [key, draft[key]]))) };
  // the amount typed with it wasn't asked about, so it stays, unless it was in another account's currency
  const unit = (id?: number) => accounts.find(account => account.id === id)?.currency;
  if (back && !conflicts.includes("money") && unit(draft.accountId) === unit(current.accountId)) Object.assign(merged, { value: draft.value, incoming: draft.incoming });
  // the entry became a transfer, or moved to an account that takes no category, while one was being picked for it
  if (merged.categoryId != null && merged.categoryId !== current.categoryId && !takesCategory(accounts, merged.accountId!, merged.transferId)) {
    merged.categoryId = current.categoryId;
    if (!conflicts.includes("category")) conflicts.push("category");
  }
  return { draft: merged, conflicts };
}

/**
 * The two sides of a category conflict: the one the entry has now, and what it's left with if the edit is kept. `kept` is
 * the edit as `mergeEntry` brought it up to date.
 */
export function categorySides(current: EntryForm, draft: EntryForm, kept: EntryForm, accounts: Account[], name: (id: number) => string | undefined) {
  const say = (id: number | null) => id == null ? "None" : name(id) ?? "Another category";
  const now = say(current.categoryId);
  const takes = takesCategory(accounts, kept.accountId!, kept.transferId);
  if (kept.transferId != null && (kept.transferId !== current.transferId || kept.accountId !== current.accountId)) {
    // as far as `accounts` know: one of them may have joined the budget since
    const own = takes ? say(kept.categoryId) : "None";
    return { now, own: own === now && own !== "None" ? `${own}, if this transfer takes one` : own };
  }
  // what was picked can't go on the entry any more, so keeping the edit leaves the category as it is
  if (!takes && draft.categoryId != null && draft.categoryId !== kept.categoryId) return { now, own: `${say(draft.categoryId)}, but this ${kept.transferId ? "transfer" : "account"} can’t take it` };
  return { now, own: say(kept.categoryId) };
}

function manual(row: Transaction) {
  return !row.startingBalance && !row.transferKept && row.importedId == null && row.importedPayee == null && row.bookedDate == null;
}

/**
 * What deleting `rows` takes with it, whether it can be undone, and the delete itself, sent once. Tern compares what was
 * confirmed as it deletes when it can (`checked`); for an older one it's read again just before.
 */
export async function deletion(api: Api, rows: Transaction[], role: Role, checked: boolean) {
  const selected = new Map(rows.map(row => [row.id, row]));
  if (!rows.length || selected.size !== rows.length) throw new Error("The selection changed. Refresh and try again.");
  const outside = rows.filter(row => row.transferId && !selected.has(row.transferId));
  const mirrors = new Map<number, Transaction>();
  const read = (id: number) => api<Transaction>(`/transactions/${id}`);
  for (const entry of outside) {
    if (entry.transferKept) continue;
    const other = await read(entry.transferId!);
    if (other.id !== entry.transferId || other.transferId !== entry.id) throw new Error("This transfer changed. Refresh and try again.");
    mirrors.set(other.id, other);
  }
  const extra = mirrors.size;
  const count = selected.size + extra;
  const seen = new Set<number>();
  const body: NewTransaction[] = [];
  let restorable = rows.every(manual);
  for (const entry of rows) {
    if (!restorable || seen.has(entry.id)) continue;
    let row = entry;
    if (entry.transferId) {
      const other = selected.get(entry.transferId) ?? mirrors.get(entry.transferId)!;
      if (other.id !== entry.transferId || other.transferId !== entry.id) throw new Error("This transfer changed. Refresh and try again.");
      seen.add(other.id);
      restorable = manual(other) && other.date === entry.date && other.status === entry.status && other.notes === entry.notes &&
        other.accountId === entry.transferAccountId && other.amount === entry.transferAmount && other.transferAmount === entry.amount;
      if (other.categoryId != null) row = other;
    }
    body.push({ accountId: row.accountId, date: row.date, amount: row.amount, categoryId: row.categoryId, notes: row.notes, status: row.status,
      ...(row.transferId ? { transferAccountId: row.transferAccountId!, transferAmount: row.transferAmount! } : { payeeId: row.payeeId }) });
  }
  const undo = restorable && operation({ path: "/transactions", method: "POST", body }, role) ?
    async () => { await api("/transactions", { method: "POST", body }); } : undefined;
  const message = [rows.length === 1 ? `${transactionTitle(rows[0])} in ${rows[0].accountName}` : `${rows.length} selected`,
    extra ? `Also deletes ${extra} matching transfer ${extra === 1 ? "entry" : "entries"}.` : "",
    outside.length > extra ? "Separately recorded entries stay, unlinked." : "",
    rows.some(row => /^(er|h|pend):/.test(row.importedId ?? "")) ? "Deleted bank entries won’t return on sync." : "",
    !undo ? "This can’t be undone." : ""].filter(Boolean).join("\n");
  const ids = [...selected.keys()];
  const expected = checked ? deletionCheck([...rows, ...mirrors.values()]) : undefined;
  const commit = async (reload?: () => Promise<Transaction[]>) => {
    if (expected) return void await api("/transactions", { method: "DELETE", body: { ids, expected } });
    const current = rows.length > 1 && reload ? await reload() : await Promise.all(rows.map(row => read(row.id)));
    checkEntries(rows, current);
    for (const other of mirrors.values()) checkEntries([other], [await read(other.id)]);
    await api("/transactions", { method: "DELETE", body: { ids } });
  };
  return { commit, count, undo, message };
}

export async function undoImport(api: Api, change: number) {
  const ids = new Set<number>();
  for (let offset = 0, total = Infinity; offset < total;) {
    const page = await api<TransactionPage>(`/transactions?change=${change}&limit=200&offset=${offset}`);
    if (!page.items.length && page.total > offset) throw new Error("Couldn’t read this import. Try again.");
    for (const row of page.items) if (row.createdInChange === true) ids.add(row.id);
    offset += page.items.length;
    total = page.total;
  }
  if (ids.size) await api("/transactions", { method: "DELETE", body: { ids: [...ids] } });
}

/** Each day's net beside its heading, only where it is plainly the sum of the rows under it: every entry of the day is
 * loaded (with more to load, the last loaded day may go on into the next page), they share one currency, and none is a
 * transfer or an opening balance (whether those count depends on what the list is scoped to, so a total wouldn't
 * reconcile with a cash flow or budget drill). Days that can't have one are left out. */
export function dayTotals(rows: Transaction[], accounts: Pick<Account, "id" | "currency">[], more: boolean) {
  const net = new Map<string, { currency?: string; amount: number; mixed: boolean }>();
  for (const row of rows) {
    const unit = accounts.find(item => item.id === row.accountId)?.currency;
    const day = net.get(row.date) ?? { currency: unit, amount: 0, mixed: false };
    net.set(row.date, { currency: day.currency, amount: day.amount + row.amount,
      mixed: day.mixed || day.currency !== unit || !!row.transferId || !!row.startingBalance });
  }
  if (more && rows.length) net.delete(rows[rows.length - 1].date);
  for (const [date, day] of net) if (day.mixed) net.delete(date);
  return net as Map<string, { currency?: string; amount: number }>;
}

/** Which Period the filter's dates read as. Custom Dates, once chosen, stays chosen even while its dates still match a
 * preset (a drill into a month starts on one), so From and Through show to change them. */
export function filterPeriod(dates: { from?: string; to?: string }, spans: Record<string, string[]>, custom: boolean) {
  if (custom) return "custom";
  if (!dates.from && !dates.to) return "any";
  return Object.keys(spans).find(key => spans[key][0] === dates.from && spans[key][1] === dates.to) ?? "custom";
}

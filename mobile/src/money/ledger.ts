import type { Account, NewTransaction, Transaction, TransactionFilter, TransactionPatch } from "../../../money/src/shared/types";
import type { Api } from "./data";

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

export async function restore(api: Api, rows: Transaction[]) {
  const seen = new Set<number>();
  const unique = rows.filter(row => {
    if (seen.has(row.id)) return false;
    if (row.transferId && !row.transferKept) seen.add(row.transferId);
    return true;
  });
  const body: NewTransaction[] = unique.map(row => ({
    accountId: row.accountId, date: row.date, amount: row.amount, payeeId: row.transferId ? undefined : row.payeeId,
    categoryId: row.categoryId, notes: row.notes, status: row.status,
    transferAccountId: row.transferKept ? undefined : row.transferAccountId ?? undefined,
    transferAmount: row.transferKept ? undefined : row.transferAmount ?? undefined,
    importedId: row.importedId, importedPayee: row.importedPayee, bookedDate: row.bookedDate,
  }));
  const created = await api<Transaction[]>("/transactions", { method: "POST", body });
  const ids = new Map(unique.map((row, index) => [row.id, created[index].id]));
  const pairs: number[][] = [];
  for (const row of unique) {
    if (!row.transferId || !row.transferKept || seen.has(row.id)) continue;
    seen.add(row.transferId);
    pairs.push([ids.get(row.id)!, ids.get(row.transferId) ?? row.transferId]);
  }
  if (pairs.length) await api("/transactions/link", { method: "POST", body: { pairs } });
}

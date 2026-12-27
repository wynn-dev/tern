// The ledger operations any linked client may run, each a local data call.
// Owner operations live in Tern's money-owner.ts.
import * as data from "../data"
import { db } from "../db"
import {
  checkDate,
  checkObject,
  InvalidInput,
  NotFound,
} from "../data/validate"
import { id, optionalInt } from "../http"
import { DELETION_CHECK } from "@/shared/deletion"
import type { ActivityKind } from "@/shared/activity"
import type {
  ExpectedTransaction,
  NewTransaction,
  TransactionPatch,
  TransactionStatus,
} from "@/shared/types"
import type { LedgerKey, LedgerOperation } from "./operations"

type Query = LedgerOperation["query"]

function ids(values: unknown): number[] {
  if (
    !Array.isArray(values) ||
    !values.every((n) => Number.isSafeInteger(n) && n > 0)
  )
    throw new InvalidInput("Expected a list of IDs")
  return values as number[]
}

function transactions(q: Query) {
  const filter = {
    transactionId: optionalInt(q.transactionId),
    accountIds: q.accountIds?.split(",").map(id),
    scope: q.scope as
      "income" | "spending" | "goal" | "budget" | "cash" | undefined,
    accountId: optionalInt(q.accountId),
    categoryId: optionalInt(q.categoryId),
    categoryIds: q.categoryIds?.split(",").map(id),
    change: optionalInt(q.change),
    payeeId: optionalInt(q.payeeId),
    uncategorized: q.uncategorized === "1" || q.uncategorized === "true",
    status: q.status as TransactionStatus | undefined,
    from: q.from,
    to: q.to,
    search: q.search,
    limit: optionalInt(q.limit),
    offset: optionalInt(q.offset),
  }
  return data.listTransactions(filter)
}

const actor = "person"
const body = <T>(op: LedgerOperation) => checkObject(op.body, "body") as T

/** What a checked delete was confirmed on; a malformed one is refused, never taken as unchecked. */
function deletionExpected(op: LedgerOperation) {
  const expected = (op.body as { expected?: unknown } | undefined)?.expected
  if (expected === undefined) return undefined
  if (typeof expected !== "string" || !DELETION_CHECK.test(expected))
    throw new InvalidInput("Expected a deletion check")
  return expected
}

// Body fields are validated by the same data functions the MCP tools use.
const handlers: Record<LedgerKey, (op: LedgerOperation) => unknown> = {
  "GET /settings": () => {
    const { currency, locale } = data.getSettings()
    return { currency, locale, timeZone: data.effectiveTimeZone() }
  },
  "GET /attention": () => data.needsAttention(),
  "GET /accounts": () => data.listAccounts(),
  "POST /accounts": (op) => data.createAccount(actor, body(op)),
  "GET /accounts/:id": ({ id }) => data.getAccount(id),
  "PATCH /accounts/:id": (op) => data.updateAccount(actor, op.id, body(op)),
  "DELETE /accounts/:id": ({ id }) => data.deleteAccount(actor, id),
  "GET /accounts/:id/balances": ({ id, query }) =>
    data.listAccountBalances(id, optionalInt(query.months)),
  "GET /accounts/:id/holdings": ({ id }) => data.listHoldings(id),
  "GET /accounts/:id/values": ({ id }) => data.listAccountValues(id),
  "PUT /accounts/:id/values": (op) => {
    const { date, value } = body<{ date: string; value: number }>(op)
    data.setAccountValue(actor, op.id, date, value)
    return data.listAccountValues(op.id)
  },
  "GET /activity": ({ query }) =>
    data.listActivityEntries({
      source: query.source,
      kind: query.kind as ActivityKind | undefined,
      from: query.from,
      to: query.to,
      before: optionalInt(query.before),
      entry: optionalInt(query.entry),
      limit: optionalInt(query.limit),
    }),
  "GET /activity/:id": ({ id }) => data.getActivityEntry(id),
  "GET /activity/sources": () => data.listActivitySources(),
  "GET /activity/transactions/:id": ({ id }) => data.transactionHistory(id),
  "GET /transactions": ({ query }) => transactions(query),
  "POST /transactions": (op) =>
    Array.isArray(op.body)
      ? data.createTransactions(actor, op.body as NewTransaction[])
      : data.createTransaction(actor, body(op)),
  "PATCH /transactions": (op) => {
    const { ids: list, patch } = body<{
      ids: unknown
      patch: Parameters<typeof data.updateTransactions>[2]
    }>(op)
    return data.updateTransactions(actor, ids(list), patch)
  },
  "DELETE /transactions": (op) =>
    data.deleteTransactions(
      actor,
      ids(body<{ ids: unknown }>(op).ids),
      deletionExpected(op)
    ),
  "GET /transactions/:id": ({ id }) => data.getTransaction(id),
  "PATCH /transactions/:id": (op) => {
    const { expected, ...patch } = body<
      TransactionPatch & { expected?: ExpectedTransaction }
    >(op)
    return data.updateTransaction(actor, op.id, patch, expected)
  },
  "DELETE /transactions/:id": (op) =>
    data.deleteTransaction(actor, op.id, deletionExpected(op)),
  "POST /transactions/link": (op) =>
    data.linkTransfers(actor, body<{ pairs: [number, number][] }>(op).pairs),
  "GET /budget/:month": ({ month }) => data.getBudgetMonth(month),
  "PUT /budget/:month": (op) =>
    data.setBudgetAmounts(
      actor,
      op.month,
      body<{ amounts: Parameters<typeof data.setBudgetAmounts>[2] }>(op).amounts
    ),
  "GET /budget/:month/:id": ({ month, id }) =>
    data.getBudgetCategoryDetail(month, id),
  "PUT /budget/:month/:id": (op) =>
    data.setBudgetAmount(
      actor,
      op.month,
      op.id,
      body<{ amount: number }>(op).amount
    ),
  "POST /budget/:month/move": (op) =>
    data.moveBudgetAmounts(
      actor,
      op.month,
      body<{ moves: data.BudgetMove[] }>(op).moves
    ),
  "POST /budget/:month/cover": ({ month }) =>
    data.coverOverspending(actor, month),
  "PUT /budget/goal": (op) => ({
    amount: data.setMonthlyGoal(
      actor,
      body<{ amount: number | null }>(op).amount
    ),
  }),
  "GET /categories": () => data.listCategoryGroups(),
  "POST /categories": (op) => data.createCategory(actor, body(op)),
  "PATCH /categories/:id": (op) => data.updateCategory(actor, op.id, body(op)),
  "DELETE /categories/:id": ({ id, query }) =>
    data.deleteCategory(actor, id, optionalInt(query.transferTo)),
  "POST /category-groups": (op) => data.createCategoryGroup(actor, body(op)),
  "PATCH /category-groups/:id": (op) =>
    data.renameCategoryGroup(actor, op.id, body<{ name: string }>(op).name),
  "DELETE /category-groups/:id": ({ id, query }) =>
    data.deleteCategoryGroup(actor, id, optionalInt(query.transferTo)),
  "GET /payees": ({ query }) =>
    data.listPayees({
      search: query.search,
      limit: optionalInt(query.limit),
      offset: optionalInt(query.offset),
    }),
  "POST /payees": (op) =>
    data.createPayee(actor, body<{ name: string }>(op).name),
  "PATCH /payees/:id": (op) => {
    const { name, defaultCategoryId } = body<{
      name?: string
      defaultCategoryId?: number | null
    }>(op)
    if (name !== undefined) data.renamePayee(actor, op.id, name)
    return defaultCategoryId === undefined
      ? data.getPayee(op.id)
      : data.setPayeeCategory(actor, op.id, defaultCategoryId)
  },
  "DELETE /payees/:id": ({ id }) => data.deletePayee(actor, id),
  "POST /payees/:id/merge": (op) =>
    data.mergePayees(actor, op.id, ids(body<{ ids: unknown }>(op).ids)),
  "GET /rules": () => data.listRules(),
  "GET /subscriptions": () => data.getSubscriptions(),
  "POST /subscriptions": (op) => data.createSubscription(actor, body(op)),
  "PATCH /subscriptions/:id": (op) =>
    data.updateSubscription(actor, op.id, body(op)),
  "POST /subscriptions/dismiss": (op) => {
    const { key, dismissed } = body<{ key: string; dismissed?: boolean }>(op)
    return data.dismissSubscription(actor, key, dismissed)
  },
  "GET /reports/net-worth": ({ query }) =>
    data.netWorthReport(data.reportQuery(query)),
  "GET /reports/spending": ({ query }) =>
    data.spendingReport(data.reportQuery(query)),
  "GET /reports/income-expenses": ({ query }) =>
    data.incomeExpenseReport(data.reportQuery(query)),
  "GET /reports/cash-flow": ({ query }) =>
    data.cashFlowReport(data.reportQuery(query)),
  "GET /reports/spending-by-day": ({ query }) => data.spendingByDay(query.month),
  "GET /fx/convert": ({ query }) => {
    const amount = optionalInt(query.amount)
    if (amount === undefined) throw new InvalidInput("Amount required")
    return {
      amount: data.convert(
        amount,
        data.checkCurrency(query.from),
        data.checkCurrency(query.to),
        checkDate(query.date)
      ),
    }
  },
}

/** Runs one operation in its own transaction, so a refused one leaves nothing behind. */
export function runLedger(op: LedgerOperation) {
  try {
    const result = db().transaction(() => handlers[op.key](op))
    return { status: result === undefined ? 204 : 200, data: result ?? null }
  } catch (error) {
    // Never log a ledger request, SQLite error (can include parameters), or query.
    if (error instanceof InvalidInput)
      return { status: 400, data: { error: error.message } }
    if (error instanceof data.EntryChanged)
      return {
        status: 409,
        data: { error: error.message, current: error.current },
      }
    if (error instanceof NotFound)
      return { status: 404, data: { error: "Not found" } }
    return { status: 500, data: { error: "Money operation failed" } }
  }
}

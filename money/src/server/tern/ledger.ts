// The embedded UI uses Florin's API vocabulary, but not a Florin session.
// This is an exhaustive list of local data calls, never a URL to fetch. Keep
// provider operations, imports, exports, admin and automation out of this list.
import * as data from "../data"
import { db } from "../db"
import {
  checkDate,
  checkObject,
  InvalidInput,
  NotFound,
} from "../data/validate"
import { id, optionalInt } from "../http"
import type { ActivityKind } from "@/shared/activity"
import type { NewTransaction, TransactionStatus } from "@/shared/types"

type Query = Record<string, string | undefined>

const reportFields = ["from", "to", "accounts", "all", "step"]
const fields: Record<string, string[]> = {
  "GET /api/transactions": [
    "transactionId",
    "accountId",
    "accountIds",
    "categoryId",
    "categoryIds",
    "change",
    "payeeId",
    "scope",
    "uncategorized",
    "status",
    "from",
    "to",
    "search",
    "limit",
    "offset",
  ],
  "GET /api/activity": [
    "source",
    "kind",
    "from",
    "to",
    "before",
    "entry",
    "limit",
  ],
  "GET /api/payees": ["search", "limit", "offset"],
  "GET /api/accounts/:id/balances": ["months"],
  "GET /api/reports/spending-by-day": ["month"],
  "GET /api/reports/net-worth": reportFields,
  "GET /api/reports/income-expenses": reportFields,
  "GET /api/reports/spending": reportFields,
  "GET /api/reports/cash-flow": reportFields,
  "GET /api/fx/convert": ["amount", "from", "to", "date"],
  "DELETE /api/categories/:id": ["transferTo"],
  "DELETE /api/category-groups/:id": ["transferTo"],
}

function query(operation: string, search: string | undefined) {
  const q: Query = {}
  for (const [name, value] of new URLSearchParams(search)) {
    if (
      !fields[operation]?.includes(name) ||
      Object.hasOwn(q, name) ||
      !value ||
      value.includes("\0")
    )
      throw new InvalidInput("Invalid query parameter")
    q[name] = value
  }
  return q
}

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

// Keep both the grant check and the write in the same synchronous turn. Body
// fields are validated by the same data functions as Florin's dashboard.
function dispatch(method: string, path: string, input: unknown): unknown {
  const [route, search] = path.split(/\?(.*)/s)
  const body = <T>() => checkObject(input, "body") as T
  const actor = "person"
  const match =
    /^\/api\/(accounts|activity|activity\/transactions|categories|category-groups|payees|subscriptions|transactions)\/([1-9]\d*)(\/(?:balances|values|holdings|merge))?$/.exec(
      route
    )
  const monthMatch =
    /^\/api\/budget\/(20\d\d-\d\d)(?:\/([1-9]\d*|move|cover))?$/.exec(route)
  const month = monthMatch?.[1] ?? ""
  let key = route
  let row = 0
  if (match) {
    row = id(match[2])
    key = `/api/${match[1]}/:id${match[3] ?? ""}`
  } else if (monthMatch) {
    key = "/api/budget/:month"
    const part = monthMatch[2]
    if (part === "move" || part === "cover") key += `/${part}`
    else if (part) {
      key += "/:id"
      row = id(part)
    }
  } else if (!/^\/api\/[a-z-]+(?:\/[a-z-]+)?$/.test(route))
    throw new NotFound("Unavailable")

  const operation = `${method} ${key}`
  const q = query(operation, search)
  if (input !== undefined) {
    if (method === "GET") throw new InvalidInput("Unexpected body")
    if (operation !== "POST /api/transactions" || !Array.isArray(input))
      checkObject(input, "body")
  }
  switch (operation) {
    case "GET /api/settings": {
      const { currency, locale } = data.getSettings()
      return { currency, locale, timeZone: data.effectiveTimeZone() }
    }
    case "GET /api/attention":
      return data.needsAttention()
    case "GET /api/accounts":
      return data.listAccounts()
    case "POST /api/accounts":
      return data.createAccount(actor, body())
    case "GET /api/accounts/:id":
      return data.getAccount(row)
    case "PATCH /api/accounts/:id":
      return data.updateAccount(actor, row, body())
    case "DELETE /api/accounts/:id":
      return data.deleteAccount(actor, row)
    case "GET /api/accounts/:id/balances":
      return data.listAccountBalances(row, optionalInt(q.months))
    case "GET /api/accounts/:id/holdings":
      return data.listHoldings(row)
    case "GET /api/accounts/:id/values":
      return data.listAccountValues(row)
    case "PUT /api/accounts/:id/values": {
      const { date, value } = body<{ date: string; value: number }>()
      data.setAccountValue(actor, row, date, value)
      return data.listAccountValues(row)
    }
    case "GET /api/activity":
      return data.listActivityEntries({
        source: q.source,
        kind: q.kind as ActivityKind | undefined,
        from: q.from,
        to: q.to,
        before: optionalInt(q.before),
        entry: optionalInt(q.entry),
        limit: optionalInt(q.limit),
      })
    case "GET /api/activity/:id":
      return data.getActivityEntry(row)
    case "GET /api/activity/sources":
      return data.listActivitySources()
    case "GET /api/activity/transactions/:id":
      return data.transactionHistory(row)
    case "GET /api/transactions":
      return transactions(q)
    case "GET /api/transactions/:id":
      return data.getTransaction(row)
    case "POST /api/transactions":
      return Array.isArray(input)
        ? data.createTransactions(actor, input as NewTransaction[])
        : data.createTransaction(actor, body())
    case "PATCH /api/transactions/:id":
      return data.updateTransaction(actor, row, body())
    case "DELETE /api/transactions/:id":
      return data.deleteTransaction(actor, row)
    case "PATCH /api/transactions": {
      const { ids: list, patch } = body<{
        ids: unknown
        patch: Parameters<typeof data.updateTransactions>[2]
      }>()
      return data.updateTransactions(actor, ids(list), patch)
    }
    case "DELETE /api/transactions":
      return data.deleteTransactions(actor, ids(body<{ ids: unknown }>().ids))
    case "POST /api/transactions/link":
      return data.linkTransfers(
        actor,
        body<{ pairs: [number, number][] }>().pairs
      )
    case "GET /api/budget/:month":
      return data.getBudgetMonth(month)
    case "GET /api/budget/:month/:id":
      return data.getBudgetCategoryDetail(month, row)
    case "PUT /api/budget/:month/:id":
      return data.setBudgetAmount(
        actor,
        month,
        row,
        body<{ amount: number }>().amount
      )
    case "PUT /api/budget/:month":
      return data.setBudgetAmounts(
        actor,
        month,
        body<{ amounts: Parameters<typeof data.setBudgetAmounts>[2] }>().amounts
      )
    case "POST /api/budget/:month/move":
      return data.moveBudgetAmounts(
        actor,
        month,
        body<{ moves: data.BudgetMove[] }>().moves
      )
    case "POST /api/budget/:month/cover":
      return data.coverOverspending(actor, month)
    case "PUT /api/budget/goal":
      return {
        amount: data.setMonthlyGoal(
          actor,
          body<{ amount: number | null }>().amount
        ),
      }
    case "GET /api/categories":
      return data.listCategoryGroups()
    case "POST /api/categories":
      return data.createCategory(actor, body())
    case "PATCH /api/categories/:id":
      return data.updateCategory(actor, row, body())
    case "DELETE /api/categories/:id":
      return data.deleteCategory(actor, row, optionalInt(q.transferTo))
    case "POST /api/category-groups":
      return data.createCategoryGroup(actor, body())
    case "PATCH /api/category-groups/:id":
      return data.renameCategoryGroup(actor, row, body<{ name: string }>().name)
    case "DELETE /api/category-groups/:id":
      return data.deleteCategoryGroup(actor, row, optionalInt(q.transferTo))
    case "GET /api/payees":
      return data.listPayees({
        search: q.search,
        limit: optionalInt(q.limit),
        offset: optionalInt(q.offset),
      })
    case "POST /api/payees":
      return data.createPayee(actor, body<{ name: string }>().name)
    case "PATCH /api/payees/:id": {
      const { name, defaultCategoryId } = body<{
        name?: string
        defaultCategoryId?: number | null
      }>()
      if (name !== undefined) data.renamePayee(actor, row, name)
      return defaultCategoryId === undefined
        ? data.getPayee(row)
        : data.setPayeeCategory(actor, row, defaultCategoryId)
    }
    case "DELETE /api/payees/:id":
      return data.deletePayee(actor, row)
    case "POST /api/payees/:id/merge":
      return data.mergePayees(actor, row, ids(body<{ ids: unknown }>().ids))
    case "GET /api/rules":
      return data.listRules()
    case "GET /api/subscriptions":
      return data.getSubscriptions()
    case "POST /api/subscriptions":
      return data.createSubscription(actor, body())
    case "PATCH /api/subscriptions/:id":
      return data.updateSubscription(actor, row, body())
    case "POST /api/subscriptions/dismiss": {
      const { key: suggestion, dismissed } = body<{
        key: string
        dismissed?: boolean
      }>()
      return data.dismissSubscription(actor, suggestion, dismissed)
    }
    case "GET /api/reports/net-worth":
      return data.netWorthReport(data.reportQuery(q))
    case "GET /api/reports/income-expenses":
      return data.incomeExpenseReport(data.reportQuery(q))
    case "GET /api/reports/cash-flow":
      return data.cashFlowReport(data.reportQuery(q))
    case "GET /api/reports/spending":
      return data.spendingReport(data.reportQuery(q))
    case "GET /api/reports/spending-by-day":
      return data.spendingByDay(q.month)
    case "GET /api/fx/convert": {
      const amount = optionalInt(q.amount)
      if (amount === undefined) throw new InvalidInput("Amount required")
      return {
        amount: data.convert(
          amount,
          data.checkCurrency(q.from),
          data.checkCurrency(q.to),
          checkDate(q.date)
        ),
      }
    }
    default:
      throw new NotFound("Unavailable")
  }
}

export function ledgerRequest(method: string, path: string, body: unknown) {
  try {
    const result = db().transaction(() => dispatch(method, path, body))
    return { status: result === undefined ? 204 : 200, data: result ?? null }
  } catch (error) {
    // Never log a ledger request, SQLite error (can include parameters), or query.
    if (error instanceof InvalidInput)
      return { status: 400, data: { error: error.message } }
    if (error instanceof NotFound)
      return { status: 404, data: { error: "Not found" } }
    return { status: 500, data: { error: "Money operation failed" } }
  }
}

import { beforeAll, expect, test } from "vitest"
import { useTempHome } from "./setup"
import * as data from "@/server/data"
import { nextOffset, scopeAmount } from "@/components/transactions/ledger"
import {
  hasFilters,
  toFilter,
  validateTransactionSearch,
} from "@/components/transactions/search"
import type { TransactionSearch } from "@/components/transactions/search"

useTempHome()
const range = { from: "2026-03-01", to: "2026-03-31" }
let checking: number
let savings: number
let groceries: number
let fund: number
beforeAll(() => {
  const cats = data.listCategoryGroups().flatMap((g) => g.categories)
  const id = (name: string) => cats.find((c) => c.name === name)!.id
  groceries = id("Groceries")
  fund = id("Emergency fund")
  data.updateCategory("person", fund, { outsideGoal: true })
  checking = data.createAccount("person", {
    name: "Checking",
    type: "checking",
    startingBalance: 83000,
    startingDate: range.from,
  }).id
  savings = data.createAccount("person", {
    name: "Savings",
    type: "savings",
  }).id
  const tracking = data.createAccount("person", {
    name: "Tracked",
    type: "investment",
    onBudget: false,
  }).id
  const foreign = data.createAccount("person", {
    name: "Dollars",
    type: "cash",
    onBudget: false,
    currency: "USD",
  }).id
  const base = { date: "2026-03-03", accountId: checking }
  data.createTransactions("person", [
    { ...base, amount: 140000, categoryId: id("Income") },
    { ...base, amount: -4200, categoryId: groceries },
    { ...base, amount: 800, categoryId: groceries },
    { ...base, amount: -500, categoryId: fund },
    { ...base, amount: -300, categoryId: null },
    { ...base, amount: -700, categoryId: fund, transferAccountId: tracking },
    { ...base, amount: -1900, transferAccountId: savings },
    { ...base, amount: -900, accountId: foreign },
    { ...base, amount: 300, accountId: savings, categoryId: null },
    { ...base, date: "2026-04-01", amount: -50, categoryId: groceries },
  ])
})

function entries(input: TransactionSearch) {
  const search = validateTransactionSearch({ ...range, ...input })
  return data.listTransactions(toFilter(search)).items
}
function sum(search: TransactionSearch) {
  return entries(search).reduce((n, t) => n + t.amount, 0)
}

test("follow report and budget scopes without reclassifying refunds or transfers", () => {
  expect(-sum({ scope: "spending" })).toBe(data.spendingReport(range).total)
  expect(sum({ scope: "income" })).toBe(
    data.incomeExpenseReport(range).months[0].income
  )
  expect(-sum({ scope: "goal" })).toBe(data.goalSpending("2026-03"))
  expect(sum({ scope: "budget" })).toBe(data.getBudgetMonth("2026-03").activity)
  expect(sum({ scope: "budget", categoryIds: [fund] })).toBe(-1200)
  expect(sum({ scope: "spending", categoryIds: [groceries] })).toBe(-3400)
  expect(
    entries({ scope: "spending", uncategorized: true }).map((t) => t.amount)
  ).toEqual([300, -300])
  for (const accountIds of [undefined, [checking], [checking, savings]]) {
    expect(sum({ scope: "cash", accountIds })).toBe(
      data.cashFlowReport({ ...range, accountIds }).months[0].net
    )
  }
  expect(data.listTransactions(range).sums).toContainEqual({
    currency: "USD",
    amount: -900,
  })
})

test("existing search fields survive a scoped link; a single account retains its balance", () => {
  const search = validateTransactionSearch({
    accountIds: `${checking},${savings}`,
    categoryIds: "3,4",
    search: 42.1,
    payeeId: 3,
    change: 7,
    scope: "spending",
    ...range,
  })
  expect(search.accountIds).toEqual([checking, savings])
  expect(toFilter(search)).toMatchObject({
    categoryIds: [3, 4],
    scope: "spending",
    accountIds: [checking, savings],
    search: "42.1",
    payeeId: 3,
    change: 7,
    ...range,
  })
  expect(entries({ accountIds: [checking] })[0].balance).toBeDefined()
  expect(
    validateTransactionSearch({ scope: "constructor" }).scope
  ).toBeUndefined()
})

test("a page of kept review rows doesn't skip the server's next match", () => {
  const page = data.listTransactions({ uncategorized: true, limit: 1 })
  expect(nextOffset(page, [page], 0, true)).toBe(1)
  page.items[0].categoryId = groceries
  expect(nextOffset(page, [page], 0, true)).toBe(0)
  const end = { ...page, total: 1 }
  expect(nextOffset(end, [page, end], 0, true)).toBeUndefined()
})

test("scope and account subset apply before counts, sums and pagination", () => {
  const query = {
    ...range,
    scope: "spending" as const,
    accountIds: [checking, savings],
    limit: 1,
  }
  const first = data.listTransactions(query)
  const second = data.listTransactions({ ...query, offset: 1 })
  expect(first.total).toBe(5)
  expect(first.items.map((t) => t.amount)).toEqual([300])
  expect(second.items.map((t) => t.amount)).toEqual([-300])
  expect(second.sums).toEqual([
    { currency: "EUR", amount: -data.spendingReport(query).total },
  ])
  expect(first.sums).toEqual(second.sums)
  expect(data.listTransactions({ ...query, offset: 5 }).items).toEqual([])
  expect(
    data.listTransactions({ ...query, scope: "cash", accountIds: [99999] })
  ).toEqual({ items: [], total: 0, sums: [] })
  expect(
    data
      .listTransactions({ ...range, accountIds: [savings] })
      .items.every((t) => t.accountId === savings)
  ).toBe(true)
  expect(() =>
    data.listTransactions({ ...range, scope: "other" as never })
  ).toThrow(/scope/)
  expect(() => data.listTransactions({ ...range, accountIds: [0] })).toThrow(
    /accountIds/
  )
})

test("inclusive days, pending rows, income corrections and zero-net refunds keep their evidence", () => {
  const categoryId = data
    .listCategoryGroups()
    .find((g) => g.isIncome)!
    .categories.find((c) => c.name === "Income")!.id
  const base = { accountId: checking, categoryId: groceries }
  data.createTransactions("person", [
    { ...base, date: "2026-04-30", amount: -900 },
    { ...base, date: "2026-05-01", amount: -400, status: "pending" },
    { ...base, date: "2026-05-31", amount: 400 },
    { ...base, date: "2026-05-31", amount: -250, categoryId },
    { ...base, date: "2026-06-01", amount: 800 },
  ])
  const month = { from: "2026-05-01", to: "2026-05-31" }
  expect(data.listTransactions({ ...month, scope: "spending" })).toMatchObject({
    total: 2,
    sums: [{ amount: 0 }],
  })
  expect(sum({ ...month, scope: "income" })).toBe(-250)
  expect(sum({ ...month, scope: "spending", to: month.from })).toBe(-400)
  expect(sum({ ...month, scope: "spending", from: month.to })).toBe(400)
  expect(
    data.listTransactions({ ...month, scope: "spending", status: "pending" })
      .total
  ).toBe(1)
})

test("open is an editor destination, never a filter on the main ledger", () => {
  const link = validateTransactionSearch({
    open: "312",
    change: 8,
    search: "Steam",
  })
  expect(link.open).toBe(312)
  expect(toFilter(link)).toMatchObject({ change: 8, search: "Steam" })
  expect(toFilter(link)).not.toHaveProperty("open")
  expect(hasFilters({ open: 312 })).toBe(false)
  expect(validateTransactionSearch({ open: -1 }).open).toBeUndefined()
  expect(validateTransactionSearch({ open: true }).open).toBeUndefined()
})

test("the scope line reads like the source report, including net refunds", () => {
  expect(scopeAmount("budget", -4200)).toBe(4200)
  expect(scopeAmount("spending", 800)).toBe(-800)
  expect(scopeAmount("goal", 0)).toBe(0)
  expect(scopeAmount("income", -300)).toBe(-300)
  expect(scopeAmount("cash", -300)).toBe(-300)
})

test("scope precedes a full excluded page and totals reconcile after edits", () => {
  const month = { from: "2026-07-01", to: "2026-07-31" }
  const income = data
    .listCategoryGroups()
    .flatMap((g) => g.categories)
    .find((c) => c.name === "Income")!.id
  const [debit, refund, excluded] = data.createTransactions("person", [
    {
      accountId: checking,
      date: month.from,
      categoryId: groceries,
      amount: -4200,
    },
    {
      accountId: checking,
      date: month.from,
      categoryId: groceries,
      amount: 800,
    },
    ...Array.from({ length: 200 }, () => ({
      accountId: checking,
      date: month.to,
      categoryId: income,
      amount: 100,
    })),
  ])
  const first = data.listTransactions({ ...month, limit: 200 })
  expect(first.total).toBe(202)
  expect(first.items).toHaveLength(200)
  expect(first.items.every((t) => t.categoryId === income)).toBe(true)
  const scoped = toFilter(
    validateTransactionSearch({ ...month, scope: "spending" })
  )
  function check(ids: number[], amount: number) {
    const page = data.listTransactions({ ...scoped, limit: 200 })
    expect(page.items.map((t) => t.id)).toEqual(ids)
    expect(page.total).toBe(ids.length)
    expect(page.sums).toEqual([{ currency: "EUR", amount }])
    expect(data.spendingReport(month).total).toBe(-amount)
  }
  check([refund.id, debit.id], -3400)
  data.updateTransactions("person", [debit.id], { categoryId: income })
  check([refund.id], 800)
  data.updateTransaction("person", excluded.id, {
    categoryId: groceries,
    amount: -900,
  })
  check([excluded.id, refund.id], -100)
  expect(
    data
      .listTransactions({ ...month, transactionId: debit.id })
      .items.map((t) => t.id)
  ).toEqual([debit.id])
  expect(
    data.listTransactions({ ...scoped, transactionId: debit.id }).total
  ).toBe(0)
})

import { beforeAll, expect, test } from "vitest"
import { useTempHome } from "./setup"
import {
  canCompare,
  composition,
  dateline,
  drivers,
  entries,
  period,
  planProgress,
} from "@/components/overview/month-review"
import * as data from "@/server/data"

useTempHome()
const month = "2024-03"
const to = "2024-03-10"
const from = "2024-03-01"
let groceries: number
beforeAll(() => {
  data.updateSettings("person", { currency: "EUR" })
  const accountId = data.createAccount("person", {
    name: "Current",
    type: "checking",
    startingDate: "2024-02-01",
    startingBalance: 100_000,
  }).id
  const savings = data.createAccount("person", {
    name: "Other savings",
    type: "savings",
    onBudget: false,
  }).id
  const foreign = data.createAccount("person", {
    name: "Travel",
    type: "cash",
    currency: "JPY",
    onBudget: false,
  }).id
  const categories = data.listCategoryGroups().flatMap((g) => g.categories)
  const id = (name: string) => categories.find((c) => c.name === name)!.id
  groceries = id("Groceries")
  data.updateCategory("person", groceries, { outsideGoal: true })
  data.setMonthlyGoal("person", 5000)
  data.createTransactions("person", [
    { accountId, date: "2024-02-02", categoryId: groceries, amount: -650 },
    { accountId, date: "2024-02-11", categoryId: groceries, amount: -9999 },
    { accountId, date: from, categoryId: id("Income"), amount: 100_000 },
    { accountId, date: from, categoryId: groceries, amount: -300 },
    { accountId, date: from, categoryId: id("Shopping"), amount: -50 },
    { accountId, date: to, categoryId: groceries, amount: 1400 },
    { accountId, date: to, amount: -200 },
    { accountId, date: to, categoryId: id("Rent"), amount: -100 },
    {
      accountId,
      date: to,
      categoryId: groceries,
      amount: -2000,
      transferAccountId: savings,
    },
    { accountId: foreign, date: to, amount: -123456 },
  ])
})

test("refunds lower the total; uncategorised is in spending but not the category ranking", () => {
  const daily = data.spendingByDay(month)
  const selected = period(daily, to)
  expect(selected).toEqual({ from, to })
  const report = data.spendingReport(selected)
  expect(daily.current.days[9]).toBe(-750)
  expect(daily.current.days[9]).toBe(report.total)
  expect(daily.previous.days[9]).toBe(report.previousTotal)
  expect(canCompare(report)).toBe(true)
  expect(drivers(report).map((c) => [c.name, c.change])).toEqual([
    ["Groceries", -1750],
    ["Rent", 100],
    ["Shopping", 50],
  ])
})

test("no deltas for a partial first month, missing history or a shorter previous month", () => {
  const daily = data.spendingByDay(month)
  const report = data.spendingReport(period(daily))
  expect(report.previousTo).toBe("2024-02-29")
  expect(canCompare(report)).toBe(false)
  expect(drivers(report)[0].change).toBe(-1100)
  const leap = data.spendingReport(period(daily, "2024-03-29"))
  expect(canCompare(leap)).toBe(true)
  expect(canCompare({ ...leap, dataFrom: "2024-02-02" })).toBe(false)
  expect(canCompare({ ...leap, dataFrom: null })).toBe(false)
})

test("a stale or future bookmark uses the last available day, not the browser clock", () => {
  const daily = data.spendingByDay(month)
  daily.current.days = daily.current.days.slice(0, 10)
  for (const date of ["2024-02-09", "2024-03-11", "2025-03-01", undefined])
    expect(period(daily, date)).toEqual({ from, to })
})

test("goal exclusions and categorised transfers affect the plan, not the spending headline", () => {
  const budget = data.getBudgetMonth(month)
  expect(planProgress(budget)).toEqual({
    used: 350,
    target: 5000,
    search: { scope: "goal", from, to: "2024-03-31" },
  })
  expect(planProgress({ ...budget, goal: null })).toEqual({
    used: 1050,
    target: 0,
    search: { scope: "budget", from, to: "2024-03-31" },
  })
})

test("entry links carry the exact spending scope and optional category", () => {
  expect(entries(from, to)).toEqual({ scope: "spending", from, to })
  expect(entries(from, to, groceries)).toEqual({
    scope: "spending",
    from,
    to,
    categoryIds: [groceries],
  })
})

test("wealth uses converted closing balances, keeps overdrafts in owed and does not total missing rates", () => {
  const parts = composition(
    [
      { id: 1, end: 15000 },
      { id: 2, end: -1250 },
      { id: 3, end: 5500 },
      { id: 4, end: 100 },
      { id: 5, end: -250 },
    ],
    [
      { id: 1, type: "checking" },
      { id: 2, type: "cash" },
      { id: 3, type: "investment" },
      { id: 4, type: "credit" },
      { id: 5, type: "loan" },
    ]
  )
  expect(parts).toEqual([
    { label: "Cash", value: 15000 },
    { label: "Investments", value: 5500 },
    { label: "Other", value: 100 },
    { label: "Owed", value: 1500 },
  ])
  expect(
    composition(
      [
        { id: 1, end: 1000 },
        { id: 2, end: null },
      ],
      []
    )
  ).toEqual([])
})

test("dateline never implies a prior period with missing or shorter history", () => {
  const daily = data.spendingByDay(month)
  expect(dateline(daily, 29, "2024-02-01")).toBe(
    "1–29 Mar · compared with 1–29 Feb"
  )
  expect(dateline(daily, 30, "2024-02-01")).toBe("1–30 Mar")
  expect(dateline(daily, 1, "2024-02-02")).toBe("1 Mar")
  expect(dateline(daily, 12, null)).toBe("1–12 Mar")
})

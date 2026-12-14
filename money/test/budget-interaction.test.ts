import { expect, test } from "vitest"
import { useTempHome } from "./setup"
import * as data from "@/server/data"
import { assignDelta, previewMove } from "@/components/budget/queries"
import {
  budgetSearch,
  carry,
  entries,
  planText,
  readPlan,
  shortfalls,
} from "@/components/budget/planning"

useTempHome()

test("moving carryover to a hidden shortfall previews the server result, even across goal boundaries", () => {
  const month = "2026-04"
  const accountId = data.createAccount("person", {
    name: "Checking",
    type: "checking",
    startingBalance: 15000,
    startingDate: "2026-03-01",
  }).id
  const [source, target] = data
    .getBudgetMonth(month)
    .groups.flatMap((g) => g.categories)
  data.setBudgetAmount("person", "2026-03", source.id, 15000)
  data.updateCategory("person", target.id, { outsideGoal: true, hidden: true })
  data.setMonthlyGoal("person", 10000)
  data.createTransactions("person", [
    { accountId, categoryId: target.id, amount: -5200, date: "2026-04-04" },
    { accountId, categoryId: target.id, amount: 600, date: "2026-04-05" },
  ])
  const before = data.getBudgetMonth(month)
  expect(shortfalls(before)).toMatchObject([
    { id: target.id, available: -4600 },
  ])
  expect(before.toBudget).toBe(0)
  const move = {
    fromCategoryId: source.id,
    toCategoryId: target.id,
    amount: 4600,
  }
  const preview = previewMove(before, move)
  const after = data.moveBudgetAmounts("person", month, [move])
  expect(preview).toEqual(after)
  expect(carry(after)).toBe(15000)
  expect(after.goal).toMatchObject({ planned: -4600, spent: 0 })
  expect(shortfalls(after)).toEqual([])
  expect(assignDelta(after, source.id, 4601)).toEqual(
    data.setBudgetAmount("person", month, source.id, 1)
  )
})

test("a negative assignment survives opening and saving without losing minor units", () => {
  for (const currency of ["EUR", "JPY", "KWD"]) {
    for (const amount of [-23541, 0, 7])
      expect(readPlan(planText(amount, currency), currency)).toBe(amount)
  }
  expect(readPlan("−1,50", "EUR")).toBe(-150)
  expect(readPlan("", "EUR")).toBe(0)
  expect(readPlan("-1.234", "EUR")).toBeNull()
  expect(readPlan("--1", "EUR")).toBeNull()
})

test("category and goal drill-throughs have distinct scopes and inclusive dates", () => {
  expect(entries("2024-02", 4)).toEqual({
    from: "2024-02-01",
    to: "2024-02-29",
    scope: "budget",
    categoryIds: [4],
  })
  expect(entries("2026-11", [4, 8, 13])).toEqual({
    from: "2026-11-01",
    to: "2026-11-30",
    scope: "budget",
    categoryIds: [4, 8, 13],
  })
  expect(entries("2026-12")).toEqual({
    from: "2026-12-01",
    to: "2026-12-31",
    scope: "goal",
  })
  expect(budgetSearch({ categoryId: "4", over: true })).toMatchObject({
    categoryId: 4,
    over: true,
  })
  expect(budgetSearch({ categoryId: -1, over: "no" })).toEqual({})
})

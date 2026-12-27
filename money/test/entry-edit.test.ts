// What the web editor saves, and what it asks about first, on the real ledger.
import { beforeAll, expect, test } from "bun:test"
import { useTempHome } from "./setup"
import { clashes, rebase } from "@/components/transactions/drafts"
import {
  initialValues,
  missing,
  toInput,
} from "@/components/transactions/values"
import type { Draft } from "@/components/transactions/drafts"
import type { Values } from "@/components/transactions/values"
import * as data from "@/server/data"
import type { Transaction } from "@/shared/types"

useTempHome()

const ids = { main: 0, savings: 0, travel: 0, loan: 0 }
let categories: number[] = []

beforeAll(() => {
  const account = (name: string, currency = "EUR", onBudget = true) =>
    data.createAccount("person", { name, type: "checking", currency, onBudget })
      .id
  ids.main = account("Main")
  ids.savings = account("Savings")
  ids.travel = account("Travel", "USD", false)
  ids.loan = account("Loan", "EUR", false)
  categories = data
    .listCategoryGroups()
    .flatMap((g) => g.categories)
    .map((c) => c.id)
})

const currency = (id: number | null) => (id === ids.travel ? "USD" : "EUR")
const entry = (over: object = {}) =>
  data.createTransaction("person", {
    accountId: ids.main,
    date: "2026-03-10",
    amount: -1200,
    ...over,
  })
const edit = (base: Transaction, patch: Partial<Values>): Draft => {
  const initial = initialValues(base, undefined, currency)
  return { base, initial, values: { ...initial, ...patch } }
}
const save = (draft: Draft) => {
  const input = toInput(draft.values, draft.base, draft.initial, currency)
  if (!input?.from) throw new Error("nothing to save")
  return data.updateTransaction(
    "person",
    input.from.id,
    input.patch,
    input.from
  )
}
const transferTo = (accountId: number) =>
  ({ type: "transfer", accountId }) as const

test("turning a transfer across currencies around turns both legs", () => {
  const out = entry({ transferAccountId: ids.travel, transferAmount: 1350 })
  const turned = save(edit(out, { amount: 1200 }))
  expect([turned.amount, turned.transferAmount]).toEqual([1200, -1350])
  // another amount in the same direction leaves what arrived alone
  const more = save(edit(turned, { amount: 1300 }))
  expect([more.amount, more.transferAmount]).toEqual([1300, -1350])
})

test("a received amount that can't be read is asked for, not dropped", () => {
  const out = entry({ transferAccountId: ids.travel, transferAmount: 1350 })
  for (const received of [".", ""])
    expect(missing(edit(out, { received }).values, currency)).toBe(
      "Enter the amount received."
    )
  expect(missing(edit(out, { received: "14" }).values, currency)).toBe(
    undefined
  )
  // one in a single currency has no such field
  const near = entry({ transferAccountId: ids.savings })
  expect(missing(edit(near, { notes: "x" }).values, currency)).toBe(undefined)
})

test("a payee corrected elsewhere isn't cleared by making a transfer unasked", () => {
  const row = entry({ payeeName: "Old" })
  const draft = edit(row, {
    category: transferTo(ids.savings),
    notes: "mine",
  })
  const fresh = data.updateTransaction("person", row.id, {
    payeeName: "Corrected",
  })
  expect(clashes(draft, fresh, currency)).toEqual(["payee"])
  expect(rebase(draft, fresh, currency)?.theirs).toBe(fresh)

  // Use current: the payee stays, so it doesn't become a transfer; the memo does.
  const theirs = rebase(draft, fresh, currency, "saved")!
  const kept = save(theirs)
  expect([kept.payeeName, kept.transferId, kept.notes]).toEqual([
    "Corrected",
    null,
    "mine",
  ])
  // Keep mine: a transfer, now that they have seen it.
  const mine = rebase(draft, kept, currency, "mine")!
  expect(mine.theirs).toBeUndefined()
  expect(save(mine)).toMatchObject({
    payeeName: null,
    transferAccountId: ids.savings,
  })
})

test("nor is a category added elsewhere", () => {
  const row = entry()
  const draft = edit(row, { category: transferTo(ids.savings) })
  const fresh = data.updateTransaction("person", row.id, {
    categoryId: categories[0],
  })
  expect(clashes(draft, fresh, currency)).toEqual(["category"])
  expect(rebase(draft, fresh, currency, "saved")).toBeNull()
  expect(save(rebase(draft, fresh, currency, "mine")!)).toMatchObject({
    categoryId: null,
    transferAccountId: ids.savings,
  })
})

test("Use current gives up a whole transfer, its budget category too", () => {
  const row = entry()
  const draft = edit(row, {
    category: transferTo(ids.loan),
    budgetCategoryId: categories[2],
  })
  const fresh = data.updateTransaction("person", row.id, {
    categoryId: categories[0],
  })
  expect(rebase(draft, fresh, currency, "saved")).toBeNull()
})

test("a transfer's category changed elsewhere isn't cleared by moving it unasked", () => {
  const row = entry({ transferAccountId: ids.loan, categoryId: categories[0] })
  const draft = edit(row, { category: transferTo(ids.savings) })
  const fresh = data.updateTransaction("person", row.id, {
    categoryId: categories[1],
  })
  expect(clashes(draft, fresh, currency)).toEqual(["budgetCategoryId"])
  // the move was the whole edit
  expect(rebase(draft, fresh, currency, "saved")).toBeNull()
})

test("an unrelated change elsewhere still raises no question", () => {
  const row = entry({ payeeName: "Shop" })
  const draft = edit(row, { category: transferTo(ids.savings) })
  const fresh = data.updateTransaction("person", row.id, { notes: "theirs" })
  expect(clashes(draft, fresh, currency)).toEqual([])
  expect(save(rebase(draft, fresh, currency)!)).toMatchObject({
    notes: "theirs",
    transferAccountId: ids.savings,
  })
})

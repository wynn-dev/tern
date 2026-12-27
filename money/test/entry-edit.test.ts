// What the web editor saves, and what it asks about first, on the real ledger.
import { beforeAll, expect, test } from "bun:test"
import { useTempHome } from "./setup"
import { clashes, putBack, rebase } from "@/components/transactions/drafts"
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

test("Use current keeps a payee corrected elsewhere, though another was picked here", () => {
  const row = entry({ payeeName: "Old" })
  const draft = edit(row, {
    payee: { id: null, name: "Mine" },
    category: transferTo(ids.savings),
    notes: "mine",
  })
  const fresh = data.updateTransaction("person", row.id, {
    payeeName: "Corrected",
  })
  expect(clashes(draft, fresh, currency)).toEqual(["payee"])
  expect(save(rebase(draft, fresh, currency, "saved")!)).toMatchObject({
    payeeName: "Corrected",
    transferId: null,
    notes: "mine",
  })
})

test("a transfer asks before clearing a payee both picked", () => {
  const row = entry({ payeeName: "Old" })
  const fresh = data.updateTransaction("person", row.id, {
    payeeName: "Both",
  })
  const draft = edit(row, {
    payee: { id: fresh.payeeId, name: "Both" },
    category: transferTo(ids.savings),
    notes: "mine",
  })
  expect(clashes(draft, fresh, currency)).toEqual(["payee"])

  const mine = rebase(draft, fresh, currency, "mine")!
  // coming back to it doesn't ask again
  expect(rebase(mine, fresh, currency)!.theirs).toBeUndefined()
  expect(mine.values.category).toEqual(transferTo(ids.savings))

  expect(save(rebase(draft, fresh, currency, "saved")!)).toMatchObject({
    payeeName: "Both",
    transferId: null,
    notes: "mine",
  })
})

test("a budget category both changed is asked about once, where a move clears it", () => {
  const [a, b, c] = categories
  for (const picked of [b, c]) {
    const row = entry({ transferAccountId: ids.loan, categoryId: a })
    const draft = edit(row, {
      budgetCategoryId: picked,
      category: transferTo(ids.savings),
      notes: "mine",
    })
    const fresh = data.updateTransaction("person", row.id, { categoryId: b })
    expect(clashes(draft, fresh, currency)).toEqual(["budgetCategoryId"])
    const mine = rebase(draft, fresh, currency, "mine")!
    expect(rebase(mine, fresh, currency)!.theirs).toBeUndefined()
    expect(mine.values.category).toEqual(transferTo(ids.savings))
    expect(save(rebase(draft, fresh, currency, "saved")!)).toMatchObject({
      categoryId: b,
      transferAccountId: ids.loan,
      notes: "mine",
    })
  }
})

test("a moved transfer asks about a corrected category, though its new account seems to keep it", () => {
  const [a, b] = categories
  const fund = data.createAccount("person", {
    name: "Fund",
    type: "checking",
    currency: "EUR",
    onBudget: false,
  }).id
  const moved = () => {
    const row = entry({ transferAccountId: ids.loan, categoryId: a })
    const draft = edit(row, { category: transferTo(fund), notes: "mine" })
    const fresh = data.updateTransaction("person", row.id, { categoryId: b })
    expect(clashes(draft, fresh, currency)).toEqual(["budgetCategoryId"])
    expect(rebase(draft, fresh, currency)!.theirs).toBe(fresh)
    return { draft, fresh }
  }

  // Use current: the entry stays where it was, with the corrected category
  const one = moved()
  expect(save(rebase(one.draft, one.fresh, currency, "saved")!)).toMatchObject({
    transferAccountId: ids.loan,
    categoryId: b,
    notes: "mine",
  })

  // Keep mine: the category the edit showed, asked about once
  const two = moved()
  const mine = rebase(two.draft, two.fresh, currency, "mine")!
  expect(mine.values.budgetCategoryId).toBe(a)
  expect(rebase(mine, two.fresh, currency)).toEqual(mine)
  expect(save(mine)).toMatchObject({ transferAccountId: fund, categoryId: a })

  // the account joined the budget meanwhile, which the frame hasn't read yet
  const three = moved()
  data.updateAccount("person", fund, { onBudget: true })
  expect(
    save(rebase(three.draft, three.fresh, currency, "mine")!)
  ).toMatchObject({ transferAccountId: fund, categoryId: null })
})

test("a transfer refiled under the very category it was given elsewhere raises no question", () => {
  const [a, b] = categories
  const row = entry({ transferAccountId: ids.loan, categoryId: a })
  const draft = edit(row, {
    budgetCategoryId: b,
    category: { type: "category", id: b },
  })
  const fresh = data.updateTransaction("person", row.id, { categoryId: b })
  expect(clashes(draft, fresh, currency)).toEqual([])
  expect(save(rebase(draft, fresh, currency)!)).toMatchObject({
    transferId: null,
    categoryId: b,
  })
})

test("a move already made elsewhere clears nothing, so it raises no question", () => {
  const [a, b] = categories
  const fund = data.createAccount("person", {
    name: "Fund in dollars",
    type: "checking",
    currency: "USD",
    onBudget: false,
  }).id
  const dollars = (id: number | null) => (id === fund ? "USD" : currency(id))
  const moves: [Partial<Values>, object][] = [
    [{ category: transferTo(fund) }, { transferAccountId: fund }],
    [{ accountId: ids.savings }, { accountId: ids.savings }],
  ]
  for (const [mine, there] of moves) {
    const row = entry({
      transferAccountId: ids.travel,
      transferAmount: 1300,
      categoryId: a,
    })
    const initial = initialValues(row, undefined, dollars)
    const draft: Draft = {
      base: row,
      initial,
      values: {
        ...initial,
        ...mine,
        budgetCategoryId: b,
        received: "14.00",
        notes: "mine",
      },
    }
    const fresh = data.updateTransaction("person", row.id, {
      ...there,
      categoryId: b,
    })
    expect(clashes(draft, fresh, dollars)).toEqual([])
    const next = rebase(draft, fresh, dollars)!
    const input = toInput(next.values, next.base, next.initial, dollars)
    if (!input?.from) throw new Error("nothing to save")
    expect(
      data.updateTransaction("person", row.id, input.patch, input.from)
    ).toMatchObject({
      ...there,
      categoryId: b,
      transferAmount: 1400,
      notes: "mine",
    })
  }
})

test("a payee set as a transfer was taken off elsewhere isn't cleared by moving it unasked", () => {
  const row = entry({ transferAccountId: ids.loan })
  const draft = edit(row, {
    category: transferTo(ids.savings),
    amount: -1700,
    notes: "mine",
  })
  const fresh = data.updateTransaction("person", row.id, {
    transferAccountId: null,
    payeeName: "Corrected",
  })
  expect(clashes(draft, fresh, currency)).toContain("payee")
  const mine = rebase(draft, fresh, currency, "mine")!
  expect(rebase(mine, fresh, currency)!.theirs).toBeUndefined()
  expect(save(mine)).toMatchObject({ transferAccountId: ids.savings })
})

test("Use current on what was received keeps the transfer it arrived by", () => {
  for (const category of [null, transferTo(ids.loan)]) {
    const row = entry({ transferAccountId: ids.travel, transferAmount: 1300 })
    const draft = edit(row, { category, received: "", notes: "mine" })
    const fresh = data.updateTransaction("person", row.id, {
      transferAmount: 1400,
    })
    expect(clashes(draft, fresh, currency)).toEqual(["received"])
    expect(save(rebase(draft, fresh, currency, "saved")!)).toMatchObject({
      transferAccountId: ids.travel,
      transferAmount: 1400,
      notes: "mine",
    })
  }

  // a move already made there stays, and so does the category picked for it
  const row = entry({ transferAccountId: ids.loan, categoryId: categories[0] })
  const draft = edit(row, {
    category: transferTo(ids.travel),
    received: "13.00",
    budgetCategoryId: categories[1],
  })
  const fresh = data.updateTransaction("person", row.id, {
    transferAccountId: ids.travel,
    transferAmount: 1400,
  })
  expect(clashes(draft, fresh, currency)).toEqual(["received"])
  expect(save(rebase(draft, fresh, currency, "saved")!)).toMatchObject({
    transferAccountId: ids.travel,
    transferAmount: 1400,
    categoryId: categories[1],
  })
})

const tracking = (currency = "EUR") =>
  data.createAccount("person", {
    name: `Tracking ${currency}`,
    type: "checking",
    currency,
    onBudget: false,
  }).id

test("an account changed here and a transfer made elsewhere aren't joined unasked", () => {
  const [a, b] = categories
  const fund = tracking()
  // an expense, or a transfer; made a transfer there, or moved, or to that very account
  for (const [start, there, account] of [
    [{ categoryId: a }, { transferAccountId: ids.loan }, fund],
    [{ categoryId: a }, { transferAccountId: ids.loan, categoryId: b }, fund],
    [{ categoryId: a }, { transferAccountId: fund }, fund],
    [
      { transferAccountId: ids.loan, categoryId: a },
      { transferAccountId: ids.travel, transferAmount: 1300 },
      fund,
    ],
  ] as const) {
    const make = () => {
      const row = entry(start)
      const draft = edit(row, { accountId: account, notes: "mine" })
      const fresh = data.updateTransaction("person", row.id, there)
      expect(clashes(draft, fresh, currency)).toContain("category")
      expect(putBack(draft, fresh, currency)).toEqual(["accountId"])
      return { row, draft, fresh }
    }
    const one = make()
    expect(
      save(rebase(one.draft, one.fresh, currency, "saved")!)
    ).toMatchObject({
      accountId: ids.main,
      transferAccountId: one.fresh.transferAccountId,
      transferAmount: one.fresh.transferAmount,
      categoryId: one.fresh.categoryId,
      amount: -1200,
      notes: "mine",
    })
    const two = make()
    const mine = rebase(two.draft, two.fresh, currency, "mine")!
    expect(rebase(mine, two.fresh, currency)!.theirs).toBeUndefined()
    expect(save(mine)).toMatchObject({
      accountId: account,
      transferAccountId: two.row.transferAccountId,
      // between two tracking accounts there is no category to keep
      categoryId: two.row.transferAccountId ? null : a,
      notes: "mine",
    })
  }
})

test("nor are a transfer made here and an account changed elsewhere", () => {
  const make = () => {
    const row = entry()
    const draft = edit(row, { category: transferTo(ids.loan), notes: "mine" })
    const fresh = data.updateTransaction("person", row.id, {
      accountId: ids.savings,
    })
    expect(clashes(draft, fresh, currency)).toEqual(["accountId"])
    expect(putBack(draft, fresh, currency)).toEqual(["category"])
    return { draft, fresh }
  }
  const one = make()
  expect(save(rebase(one.draft, one.fresh, currency, "saved")!)).toMatchObject({
    accountId: ids.savings,
    transferAccountId: null,
    notes: "mine",
  })
  const two = make()
  expect(save(rebase(two.draft, two.fresh, currency, "mine")!)).toMatchObject({
    accountId: ids.main,
    transferAccountId: ids.loan,
    notes: "mine",
  })
})

test("the same transfer made on both sides asks before its account here clears the category", () => {
  const [a, b] = categories
  const fund = tracking()
  const row = entry({ categoryId: a })
  const draft = edit(row, {
    accountId: fund,
    category: transferTo(ids.loan),
    notes: "mine",
  })
  const fresh = data.updateTransaction("person", row.id, {
    transferAccountId: ids.loan,
    categoryId: b,
  })
  expect(clashes(draft, fresh, currency)).toEqual(["budgetCategoryId"])
  expect(save(rebase(draft, fresh, currency, "saved")!)).toMatchObject({
    accountId: ids.main,
    transferAccountId: ids.loan,
    categoryId: b,
    notes: "mine",
  })
})

test("Use current on an amount goes back to the account whose currency it is in", () => {
  const dollars = data.createAccount("person", {
    name: "Dollars",
    type: "checking",
    currency: "USD",
  }).id
  const money = (id: number | null) => (id === dollars ? "USD" : currency(id))
  const moved = (there: object) => {
    const row = entry({ transferAccountId: ids.travel, transferAmount: 1300 })
    const initial = initialValues(row, undefined, money)
    const draft: Draft = {
      base: row,
      initial,
      values: {
        ...initial,
        accountId: dollars,
        amount: -900,
        received: "",
        notes: "mine",
      },
    }
    return { draft, fresh: data.updateTransaction("person", row.id, there) }
  }
  const keep = (
    { draft, fresh }: ReturnType<typeof moved>,
    whose: "mine" | "saved"
  ) => {
    const next = rebase(draft, fresh, money, whose)!
    const input = toInput(next.values, next.base, next.initial, money)
    if (!input?.from) throw new Error("nothing to save")
    return data.updateTransaction(
      "person",
      input.from.id,
      input.patch,
      input.from
    )
  }
  for (const [there, asked, back] of [
    [{ transferAmount: 1500 }, ["received"], ["accountId", "amount"]],
    [{ amount: -1400, transferAmount: 1500 }, ["amount", "received"], ["accountId"]],
    [{ amount: -1400 }, ["amount"], ["accountId"]],
  ] as const) {
    const one = moved(there)
    expect(clashes(one.draft, one.fresh, money)).toEqual([...asked])
    // said before it is chosen
    expect(putBack(one.draft, one.fresh, money)).toEqual([...back])
    expect(keep(one, "saved")).toMatchObject({
      accountId: ids.main,
      amount: one.fresh.amount,
      transferAccountId: ids.travel,
      transferAmount: one.fresh.transferAmount,
      notes: "mine",
    })
    expect(keep(moved(there), "mine")).toMatchObject({
      accountId: dollars,
      amount: -900,
      transferAmount: 900,
      notes: "mine",
    })
  }

  // the transfer moved here as well goes back with its account
  const both = moved({ transferAmount: 1500 })
  both.draft.values.category = transferTo(ids.loan)
  expect(putBack(both.draft, both.fresh, money)).toEqual([
    "accountId",
    "category",
    "amount",
  ])
  expect(keep(both, "saved")).toMatchObject({
    accountId: ids.main,
    transferAccountId: ids.travel,
    transferAmount: 1500,
  })

  // the same number typed in another currency is still an amount of its own
  const same = moved({ amount: -1400 })
  same.draft.values.amount = -1200
  expect(clashes(same.draft, same.fresh, money)).toEqual(["amount"])
  expect(keep(same, "mine")).toMatchObject({ accountId: dollars, amount: -1200 })
  const received = moved({ transferAmount: 1500 })
  received.draft.values.amount = -1200
  expect(putBack(received.draft, received.fresh, money)).toEqual([
    "accountId",
    "amount",
  ])

  // nor is the entry's number in another currency the amount here
  const abroad = entry()
  const local = edit(abroad, { accountId: ids.savings, notes: "mine" })
  const there = data.updateTransaction("person", abroad.id, {
    accountId: dollars,
    amount: -1300,
  })
  expect(clashes(local, there, money)).toEqual(["accountId", "amount"])
  expect(keep({ draft: local, fresh: there }, "mine")).toMatchObject({
    accountId: ids.savings,
    amount: -1200,
    notes: "mine",
  })

  // an account in the same currency is an edit of its own, and stays
  const row = entry({ transferAccountId: ids.travel, transferAmount: 1300 })
  const draft = edit(row, { accountId: ids.savings, received: "14.00" })
  const fresh = data.updateTransaction("person", row.id, {
    transferAmount: 1500,
  })
  expect(putBack(draft, fresh, currency)).toEqual([])
  expect(save(rebase(draft, fresh, currency, "saved")!)).toMatchObject({
    accountId: ids.savings,
    transferAmount: 1500,
  })
})

test("giving up an account keeps the amount received that was typed with it", () => {
  const [a, b] = categories
  const row = entry({
    transferAccountId: ids.travel,
    transferAmount: 1300,
    categoryId: a,
  })
  const draft = edit(row, { accountId: ids.savings, received: "14.00" })
  const fresh = data.updateTransaction("person", row.id, { categoryId: b })
  expect(clashes(draft, fresh, currency)).toEqual(["budgetCategoryId"])
  expect(save(rebase(draft, fresh, currency, "saved")!)).toMatchObject({
    accountId: ids.main,
    categoryId: b,
    transferAmount: 1400,
  })
})

test("a budget category picked for a transfer taken off elsewhere is the expense's own", () => {
  const [a, b, c] = categories
  const make = (from: number | null, picked: number | null, there: object) => {
    const row = entry({ transferAccountId: ids.loan, categoryId: from })
    const draft = edit(row, { budgetCategoryId: picked })
    const fresh = data.updateTransaction("person", row.id, {
      transferAccountId: null,
      ...there,
    })
    return { draft, fresh }
  }
  // its category unchanged there, the pick stands; none is a pick as well
  for (const [from, picked] of [
    [null, c],
    [a, c],
    [a, null],
  ] as const) {
    const { draft, fresh } = make(from, picked, {})
    expect(clashes(draft, fresh, currency)).toEqual([])
    expect(save(rebase(draft, fresh, currency)!)).toMatchObject({
      transferId: null,
      categoryId: picked,
    })
  }
  // the same one there already
  const same = make(a, c, { categoryId: c })
  expect(rebase(same.draft, same.fresh, currency)).toBeNull()

  // another one there is asked about
  for (const picked of [c, null]) {
    const { draft, fresh } = make(a, picked, { categoryId: b })
    expect(clashes(draft, fresh, currency)).toEqual(["category"])
    expect(putBack(draft, fresh, currency)).toEqual([])
    expect(rebase(draft, fresh, currency, "saved")).toBeNull()
    const mine = rebase(draft, fresh, currency, "mine")!
    expect(rebase(mine, fresh, currency)!.theirs).toBeUndefined()
    expect(save(mine)).toMatchObject({ transferId: null, categoryId: picked })
  }

  // Use current on what was received leaves the pick alone
  const row = entry({
    transferAccountId: ids.travel,
    transferAmount: 1300,
    categoryId: a,
  })
  const draft = edit(row, { budgetCategoryId: c, received: "14.00" })
  const fresh = data.updateTransaction("person", row.id, {
    transferAccountId: null,
  })
  expect(clashes(draft, fresh, currency)).toEqual(["received"])
  expect(save(rebase(draft, fresh, currency, "saved")!)).toMatchObject({
    transferId: null,
    categoryId: c,
  })
})

test("Keep mine on an account keeps the received amount corrected elsewhere", () => {
  const fund = data.createAccount("person", {
    name: "Second in dollars",
    type: "checking",
    currency: "USD",
    onBudget: false,
  }).id
  const money = (id: number | null) => (id === fund ? "USD" : currency(id))
  const keep = (patch: Partial<Values>) => {
    const row = entry({ transferAccountId: ids.travel, transferAmount: 1300 })
    const initial = initialValues(row, undefined, money)
    const draft: Draft = {
      base: row,
      initial,
      values: {
        ...initial,
        category: transferTo(fund),
        notes: "mine",
        ...patch,
      },
    }
    const fresh = data.updateTransaction("person", row.id, {
      accountId: ids.savings,
      transferAmount: 1500,
    })
    const asked = clashes(draft, fresh, money)
    const mine = rebase(draft, fresh, money, "mine")!
    const input = toInput(mine.values, mine.base, mine.initial, money)
    if (!input?.from) throw new Error("nothing to save")
    const saved = data.updateTransaction(
      "person",
      row.id,
      input.patch,
      input.from
    )
    expect(saved).toMatchObject({
      accountId: ids.main,
      transferAccountId: fund,
      amount: -1200,
      notes: "mine",
    })
    return [asked, saved.transferAmount]
  }
  expect(keep({})).toEqual([["accountId"], 1500])
  // one typed here is asked about, and stands
  expect(keep({ received: "14.00" })).toEqual([["accountId", "received"], 1400])
})

test("nor does it put back a budget category cleared elsewhere unasked", () => {
  const [a, , c] = categories
  // cleared there by hand, or by the ledger for a transfer within the budget
  for (const there of [
    { transferAccountId: ids.travel, transferAmount: 1300, categoryId: null },
    { transferAccountId: ids.savings },
  ])
    for (const picked of [a, c]) {
      const row = entry({ transferAccountId: ids.loan, categoryId: a })
      const draft = edit(row, {
        accountId: ids.savings,
        budgetCategoryId: picked,
        notes: "mine",
      })
      const fresh = data.updateTransaction("person", row.id, there)
      expect(fresh.categoryId).toBeNull()
      expect(clashes(draft, fresh, currency)).toEqual([
        "category",
        "budgetCategoryId",
      ])
      const mine = rebase(draft, fresh, currency, "mine")!
      expect(rebase(mine, fresh, currency)!.theirs).toBeUndefined()
      expect(save(mine)).toMatchObject({
        accountId: ids.savings,
        transferAccountId: ids.loan,
        categoryId: picked,
        notes: "mine",
      })
    }

  // Use current takes the transfer made there, without one
  const row = entry({ transferAccountId: ids.loan, categoryId: a })
  const draft = edit(row, { accountId: ids.savings, notes: "mine" })
  const fresh = data.updateTransaction("person", row.id, {
    transferAccountId: ids.savings,
  })
  expect(save(rebase(draft, fresh, currency, "saved")!)).toMatchObject({
    accountId: ids.main,
    transferAccountId: ids.savings,
    categoryId: null,
    notes: "mine",
  })
})

test("nor where the account it was paid from changed elsewhere", () => {
  const [a] = categories
  const row = entry({
    transferAccountId: ids.travel,
    transferAmount: 1300,
    categoryId: a,
  })
  const draft = edit(row, { category: transferTo(ids.loan), received: "" })
  const fresh = data.updateTransaction("person", row.id, {
    accountId: ids.savings,
    categoryId: null,
  })
  expect(clashes(draft, fresh, currency)).toEqual([
    "accountId",
    "budgetCategoryId",
  ])
  expect(save(rebase(draft, fresh, currency, "mine")!)).toMatchObject({
    accountId: ids.main,
    transferAccountId: ids.loan,
    categoryId: a,
  })
  expect(rebase(draft, fresh, currency, "saved")).toBeNull()
})

test("no number is read in another currency, and none is overwritten unnamed", () => {
  const add = (name: string, code: string) => {
    const id = data.createAccount("person", {
      name,
      type: "checking",
      currency: code,
      onBudget: false,
    }).id
    codes.set(id, code)
    return id
  }
  const codes = new Map<number, string>()
  const money = (id: number | null) =>
    (id !== null && codes.get(id)) || currency(id)
  const fund = add("Fund 2", "USD")
  const sterling = add("Sterling", "GBP")
  const pounds = add("Sterling 2", "GBP")
  const { main, savings, travel, loan } = ids

  /** Source, amount, destination and what it received; null for an expense. */
  type Legs = readonly [number, number, number | null, number | null]
  const legs = (t: Transaction): Legs => [
    t.accountId,
    t.amount,
    t.transferAccountId,
    t.transferAmount,
  ]
  /** The numbers as the editor shows them: received only between currencies. */
  const shown = ({ accountId, amount, category, received }: Values) => {
    const to = category?.type === "transfer" ? category.accountId : null
    return to !== null && money(to) !== money(accountId)
      ? [accountId, amount, to, received]
      : [accountId, amount, to]
  }
  const cases: [
    what: string,
    start: Legs,
    here: Partial<Values>,
    there: object,
    asked: string[],
    mine: Legs,
    current: Legs,
  ][] = [
    [
      "the source's currency there, the destination here",
      [main, -1200, travel, 1300],
      { category: transferTo(fund) },
      { accountId: sterling, transferAmount: 1500 },
      ["accountId", "amount", "received"],
      [main, -1200, fund, 1300],
      [sterling, -1200, travel, 1500],
    ],
    [
      "the source's currency and the amount there",
      [main, -1200, travel, 1300],
      { category: transferTo(savings), received: "" },
      { accountId: fund, amount: -1700 },
      ["accountId", "amount", "received"],
      [main, -1200, savings, 1200],
      [fund, -1700, travel, 1700],
    ],
    [
      "the account on both sides, the amount only there",
      [main, -1200, null, null],
      { accountId: savings },
      { accountId: sterling, amount: -1700 },
      ["accountId", "amount"],
      [savings, -1200, null, null],
      [sterling, -1700, null, null],
    ],
    [
      "the destination's currency on both sides",
      [main, -1200, travel, 1300],
      { category: transferTo(fund) },
      { transferAccountId: sterling, transferAmount: 1500 },
      ["category", "received"],
      [main, -1200, fund, 1300],
      [main, -1200, sterling, 1500],
    ],
    [
      "the destination's currency here, with the same number typed again",
      [main, -1200, travel, 1300],
      { category: transferTo(sterling), received: "13.00" },
      { transferAmount: 1500 },
      ["received"],
      [main, -1200, sterling, 1300],
      [main, -1200, travel, 1500],
    ],
    [
      "from one currency to two there, and both accounts on both sides",
      [main, -1200, savings, 1200],
      { accountId: sterling, amount: -1700, category: transferTo(loan) },
      {
        accountId: loan,
        transferAccountId: fund,
        transferAmount: 1300,
      },
      ["accountId", "category", "amount", "received"],
      [sterling, -1700, loan, 1200],
      [loan, -1200, fund, 1300],
    ],
    [
      "from two currencies to one there, which has no received amount of its own",
      [main, -1200, travel, 1300],
      { category: transferTo(sterling), received: "14.00" },
      { transferAccountId: savings },
      ["category", "received"],
      [main, -1200, sterling, 1400],
      [main, -1200, savings, 1200],
    ],
    [
      "from two currencies to one here",
      [main, -1200, travel, 1300],
      { category: transferTo(loan), received: "" },
      { accountId: savings },
      ["accountId"],
      [main, -1200, loan, 1200],
      [savings, -1200, travel, 1300],
    ],
    [
      "a correction that still means the same",
      [main, -1200, travel, 1300],
      { category: transferTo(fund) },
      { accountId: savings, transferAmount: 1500 },
      ["accountId"],
      [main, -1200, fund, 1500],
      [savings, -1200, travel, 1500],
    ],
    [
      "one currency there, while the same number was typed here for another pair",
      [main, -1200, travel, 1300],
      {
        accountId: fund,
        amount: -1700,
        category: transferTo(pounds),
        received: "13.00",
      },
      { accountId: fund, amount: -1200 },
      ["amount"],
      [fund, -1700, pounds, 1300],
      [fund, -1200, pounds, 1300],
    ],
  ]
  for (const [what, start, here, there, asked, mine, current] of cases)
    for (const [keep, wanted] of [
      ["mine", mine],
      ["saved", current],
    ] as const) {
      const [accountId, amount, to, received] = start
      const row = entry({
        accountId,
        amount,
        ...(to !== null && { transferAccountId: to, transferAmount: received }),
      })
      const initial = initialValues(row, undefined, money)
      const draft: Draft = {
        base: row,
        initial,
        values: { ...initial, notes: "mine", ...here },
      }
      const fresh = data.updateTransaction("person", row.id, there)
      expect([what, ...clashes(draft, fresh, money)]).toEqual([what, ...asked])
      const next = rebase(draft, fresh, money, keep)!
      // it isn't asked twice
      expect(rebase(next, fresh, money)).toEqual(next)
      const input = toInput(next.values, next.base, next.initial, money)
      if (!input?.from) throw new Error("nothing to save")
      const saved = data.updateTransaction(
        "person",
        row.id,
        input.patch,
        input.from
      )
      expect([what, keep, ...legs(saved)]).toEqual([what, keep, ...wanted])
      expect(saved.notes).toBe("mine")
      // and what is saved is what the editor showed before Save
      expect(shown(initialValues(saved, undefined, money))).toEqual(
        shown(next.values)
      )
    }
})

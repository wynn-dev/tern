import { beforeEach, expect, test } from "bun:test"
import type {
  ExpectedTransaction,
  Transaction,
  TransactionPatch,
} from "@/shared/types"
import * as data from "@/server/data"
import { ledgerRequest, useTempHome } from "./setup"

useTempHome()

let current: number, savings: number, dollars: number
let groceries: number, eatingOut: number
let entry: Transaction

const account = (name: string, currency?: string) =>
  data.createAccount("person", { name, type: "checking", currency }).id

beforeEach(() => {
  current = account("Current")
  savings = account("Savings")
  dollars = account("Dollars", "USD")
  const stamp = String(current)
  const group = data.createCategoryGroup("person", { name: `Food ${stamp}` }).id
  const category = (name: string) =>
    data.createCategory("person", { groupId: group, name: `${name} ${stamp}` })
      .id
  groceries = category("Groceries")
  eatingOut = category("Eating out")
  entry = data.createTransaction("person", {
    accountId: current,
    date: "2026-03-10",
    amount: -1200,
    payeeName: "Corner shop",
    categoryId: groceries,
    notes: "Milk",
    status: "pending",
  })
})

function seen(row: Transaction): ExpectedTransaction {
  return {
    accountId: row.accountId,
    date: row.date,
    amount: row.amount,
    notes: row.notes,
    status: row.status,
    categoryId: row.categoryId,
    payeeId: row.payeeId,
    transferId: row.transferId,
    transferAccountId: row.transferAccountId,
    transferAmount: row.transferAmount,
  }
}

const save = (row: Transaction, patch: TransactionPatch, checked = true) =>
  ledgerRequest("PATCH", `/transactions/${row.id}`, {
    ...patch,
    ...(checked && { expected: seen(row) }),
  })

const elsewhere = (row: Transaction, patch: TransactionPatch) =>
  data.updateTransaction("person", row.id, patch)

const changes = () => data.listActivity({ limit: 200 }).total

/** The save is refused with the entry as it is now, and leaves no trace. */
async function refused(row: Transaction, patch: TransactionPatch) {
  const before = data.getTransaction(row.id)
  const history = changes()
  expect(await save(row, patch)).toEqual({
    status: 409,
    data: { error: "This entry changed since you opened it.", current: before },
  })
  expect(data.getTransaction(row.id)).toEqual(before)
  expect(changes()).toBe(history)
}

test("a save checked against an unchanged entry applies once, with one history entry", async () => {
  const history = changes()
  const result = await save(entry, { notes: "Milk and bread", amount: -1450 })
  expect(result).toMatchObject({
    status: 200,
    data: { id: entry.id, notes: "Milk and bread", amount: -1450 },
  })
  expect(changes()).toBe(history + 1)
})

test("a field changed elsewhere is never overwritten, whichever field it is", async () => {
  const cases: [TransactionPatch, TransactionPatch][] = [
    [{ notes: "Theirs" }, { notes: "Mine" }],
    [{ date: "2026-03-11" }, { date: "2026-03-12" }],
    [{ status: "cleared" }, { status: "pending" }],
    [{ amount: -1300 }, { amount: -1400 }],
    [{ categoryId: eatingOut }, { categoryId: null }],
    [{ payeeName: "Bakery" }, { payeeName: "Butcher" }],
    [{ payeeName: "Deli" }, { payeeId: null }],
    [{ accountId: savings }, { accountId: dollars }],
  ]
  for (const [theirs, mine] of cases) {
    const row = data.getTransaction(entry.id)
    elsewhere(row, theirs)
    await refused(row, mine)
  }
  // One stale field refuses the whole save, its other field included.
  const row = data.getTransaction(entry.id)
  elsewhere(row, { notes: "Theirs again" })
  await refused(row, { notes: "Mine", date: "2026-03-20" })
})

test("unrelated changes from both sides stay", async () => {
  elsewhere(entry, { categoryId: eatingOut, notes: "Theirs" })
  expect((await save(entry, { amount: -1500 })).status).toBe(200)
  expect(data.getTransaction(entry.id)).toMatchObject({
    amount: -1500,
    categoryId: eatingOut,
    notes: "Theirs",
  })
  expect((await save(entry, { date: "2026-03-14" })).status).toBe(200)
  expect(data.getTransaction(entry.id)).toMatchObject({
    amount: -1500,
    date: "2026-03-14",
  })
})

test("a category, payee, amount or move is refused once the entry moved or became a transfer", async () => {
  const mine: TransactionPatch[] = [
    { categoryId: eatingOut },
    { payeeName: "Bakery" },
    { amount: -1 },
    { transferAccountId: dollars, transferAmount: 5 },
  ]
  elsewhere(entry, { accountId: savings })
  for (const patch of mine) await refused(entry, patch)

  const moved = data.getTransaction(entry.id)
  elsewhere(moved, { transferAccountId: current })
  for (const patch of [...mine, { accountId: dollars }])
    await refused(moved, patch)
  // Its notes still mean the same.
  expect((await save(moved, { notes: "Mine" })).status).toBe(200)

  // Making a transfer would clear a category picked since.
  const row = data.createTransaction("person", {
    accountId: current,
    date: "2026-03-10",
    amount: -5,
  })
  elsewhere(row, { categoryId: groceries })
  await refused(row, { transferAccountId: savings })
})

test("an edit made from the other side of a transfer is noticed", async () => {
  const leg = data.createTransaction("person", {
    accountId: current,
    date: "2026-03-10",
    amount: -900,
    transferAccountId: savings,
  })
  const other = data.getTransaction(leg.transferId!)
  elsewhere(other, { amount: 950 })
  await refused(leg, { amount: -1000 })

  const abroad = data.createTransaction("person", {
    accountId: current,
    date: "2026-03-10",
    amount: -900,
    transferAccountId: dollars,
    transferAmount: 980,
  })
  elsewhere(data.getTransaction(abroad.transferId!), { amount: 990 })
  expect(data.getTransaction(abroad.id).amount).toBe(-900)
  await refused(abroad, { amount: -1000, transferAmount: 1080 })
})

test("a transfer matched to a different entry is noticed even at the same account and amount", async () => {
  const incoming = () =>
    data.createTransaction("person", {
      accountId: savings,
      date: "2026-03-10",
      amount: 1200,
    }).id
  const link = (inflowId: number) =>
    data.linkTransfers("person", [[entry.id, inflowId]])
  link(incoming())
  const row = data.getTransaction(entry.id)
  elsewhere(row, { transferAccountId: null })
  link(incoming())
  const now = data.getTransaction(entry.id)
  expect({ ...seen(now), transferId: null }).toEqual({
    ...seen(row),
    transferId: null,
  })
  expect(now.transferId).not.toBe(row.transferId)
  await refused(row, { transferAccountId: null })
  await refused(row, { transferAccountId: dollars, transferAmount: 1 })
})

test("without a check the last save wins, as before", async () => {
  elsewhere(entry, { notes: "Theirs" })
  expect((await save(entry, { notes: "Mine" }, false)).status).toBe(200)
  expect(data.getTransaction(entry.id).notes).toBe("Mine")
})

test("a deleted entry is not found, and a rejected value leaves everything as it was", async () => {
  const history = changes()
  const invalid = await save(entry, { notes: "Mine", categoryId: 999_999 })
  expect(invalid.status).toBeGreaterThanOrEqual(400)
  expect(invalid.status).not.toBe(409)
  expect(data.getTransaction(entry.id)).toEqual(entry)
  expect(changes()).toBe(history)
  data.deleteTransaction("person", entry.id)
  expect((await save(entry, { notes: "Mine" })).status).toBe(404)
})

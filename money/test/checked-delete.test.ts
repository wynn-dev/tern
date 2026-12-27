// A delete confirmed on what was shown takes nothing once any of it changed.
import { beforeEach, expect, test } from "bun:test"
import { deletionCheck } from "@/shared/deletion"
import type { Transaction, TransactionPatch } from "@/shared/types"
import * as data from "@/server/data"
import { ledgerRequest, useTempHome } from "./setup"

useTempHome()

let current: number, savings: number, dollars: number
let groceries: number
let lunch: Transaction, books: Transaction
/** A transfer Money made: deleting one side takes the other. */
let out: Transaction, into: Transaction

const account = (name: string, currency?: string) =>
  data.createAccount("person", { name, type: "checking", currency }).id
const entry = (over: object) =>
  data.createTransaction("person", {
    accountId: current,
    date: "2026-03-10",
    amount: -1200,
    ...over,
  })

beforeEach(() => {
  current = account("Current")
  savings = account("Savings")
  dollars = account("Dollars", "USD")
  groceries = data.listCategoryGroups().flatMap((g) => g.categories)[0].id
  lunch = entry({ payeeName: "Corner shop", notes: "Lunch" })
  books = entry({ payeeName: "Bookshop", amount: -2300 })
  out = entry({ amount: -900, transferAccountId: savings })
  into = data.getTransaction(out.transferId!)
})

const remove = (rows: Transaction[], expected?: unknown) =>
  ledgerRequest("DELETE", "/transactions", {
    ids: rows.map((t) => t.id),
    ...(expected !== undefined && { expected }),
  })
const removeOne = (row: Transaction, expected?: unknown) =>
  ledgerRequest(
    "DELETE",
    `/transactions/${row.id}`,
    expected === undefined ? undefined : { expected }
  )
const elsewhere = (row: Transaction, patch: TransactionPatch) =>
  data.updateTransaction("person", row.id, patch)

/** Everything in the ledger and its history, to show that nothing moved. */
const everything = () => ({
  entries: data.listTransactions({ limit: 1000 }).items,
  history: data.listActivity({ limit: 200 }),
})
const left = () =>
  data
    .listTransactions({ accountIds: [current, savings, dollars], limit: 1000 })
    .items.map((t) => t.id)
    .sort((a, b) => a - b)

const changed = {
  status: 409,
  data: { error: "These entries changed since you saw them." },
}
/** The delete is refused and leaves no trace. */
function refused(result: () => unknown, reply: object = changed) {
  const before = everything()
  expect(result()).toEqual(reply)
  expect(everything()).toEqual(before)
}

test("entries still as shown go at once, with the transfer side that goes with them", () => {
  const history = data.listActivity({ limit: 200 }).total
  // Shown in a list, in any order: names and running balances don't count.
  const listed = data
    .listTransactions({ accountId: current })
    .items.filter((t) => t.id !== books.id)
  expect(listed.every((t) => t.balance !== undefined)).toBe(true)
  data.renamePayee("person", lunch.payeeId!, `Renamed ${lunch.id}`)
  expect(
    remove([lunch, out], deletionCheck([into, ...listed.reverse()])).status
  ).toBe(204)
  expect(left()).toEqual([books.id])
  expect(data.listActivity({ limit: 200 }).total).toBeGreaterThan(history)

  expect(removeOne(books, deletionCheck([books])).status).toBe(204)
  expect(left()).toEqual([])
})

test("one entry changed elsewhere keeps the whole selection, whatever changed", () => {
  const rows = [lunch, books, out]
  for (const patch of [
    { notes: "Dinner" },
    { amount: -1300 },
    { date: "2026-03-11" },
    { status: "pending" },
    { categoryId: groceries },
    { payeeName: "Bakery" },
    { accountId: savings },
  ] as TransactionPatch[]) {
    const seen = deletionCheck([...rows.map((t) => data.getTransaction(t.id)), into])
    const seenOne = deletionCheck([data.getTransaction(lunch.id)])
    elsewhere(lunch, patch)
    refused(() => remove(rows, seen))
    refused(() => removeOne(lunch, seenOne))
  }
})

test("the unnamed side of a transfer counts too, from either side", () => {
  const abroad = entry({ transferAccountId: dollars, transferAmount: 1300 })
  const arrived = data.getTransaction(abroad.transferId!)
  elsewhere(arrived, { amount: 1310 })
  refused(() => remove([abroad], deletionCheck([abroad, arrived])))
  refused(() => removeOne(arrived, deletionCheck([abroad, arrived])))

  // Leaving that side out is not a check of all that would go.
  refused(() => remove([out], deletionCheck([out])))
  expect(removeOne(into, deletionCheck([out, into])).status).toBe(204)
  expect(left()).not.toContain(out.id)
})

test("a side only the other entry shows as changed is noticed", () => {
  const loan = data.createAccount("person", {
    name: "Loan",
    type: "checking",
    onBudget: false,
  }).id
  const paid = entry({ transferAccountId: loan })
  const other = data.getTransaction(paid.transferId!)
  elsewhere(paid, { categoryId: groceries })
  expect(data.getTransaction(other.id)).toEqual(other)
  refused(() => remove([other], deletionCheck([other, paid])))
})

test("a transfer made, undone or linked since the dialog is noticed", () => {
  const seen = deletionCheck([lunch])
  elsewhere(lunch, { transferAccountId: savings })
  refused(() => remove([lunch], seen))

  elsewhere(out, { transferAccountId: null })
  refused(() => remove([out], deletionCheck([out, into])))

  const arrived = entry({ accountId: savings, amount: 2300 })
  data.linkTransfers("person", [[books.id, arrived.id]])
  refused(() => remove([books], deletionCheck([books])))
  // Linked, each is an entry of its own: the other stays and isn't checked.
  const linked = data.getTransaction(books.id)
  expect(linked.transferKept).toBe(true)
  elsewhere(arrived, { notes: "Refund" })
  expect(remove([linked], deletionCheck([linked])).status).toBe(204)
  expect(data.getTransaction(arrived.id)).toMatchObject({
    transferId: null,
    notes: "Refund",
  })
})

test("an entry already deleted leaves the rest", () => {
  const seen = deletionCheck([lunch, books])
  data.deleteTransaction("person", books.id)
  const gone = { status: 404, data: { error: "Not found" } }
  refused(() => remove([lunch, books], seen), gone)
  refused(() => removeOne(books, deletionCheck([books])), gone)
})

test("a malformed check is refused, never taken as none", () => {
  const malformed = {
    status: 400,
    data: { error: "Expected a deletion check" },
  }
  const good = deletionCheck([lunch])
  for (const expected of [null, "", 7, [good], { [lunch.id]: good }, `${good}0`, good.slice(1)]) {
    refused(() => remove([lunch], expected), malformed)
    refused(() => removeOne(lunch, expected), malformed)
  }
})

test("without a check a delete goes ahead as before", () => {
  elsewhere(lunch, { notes: "Dinner" })
  elsewhere(into, { notes: "Rent" })
  expect(remove([lunch, out]).status).toBe(204)
  expect(removeOne(books).status).toBe(204)
  expect(left()).toEqual([])
})

test("a selection far past what per-entry values could carry fits one request", () => {
  const rows = data.createTransactions(
    "person",
    Array.from({ length: 1500 }, (_, i) => ({
      accountId: current,
      date: "2026-03-12",
      amount: -i - 1,
      notes: `Receipt ${i} for the shared household kitty`,
    }))
  )
  const body = { ids: rows.map((t) => t.id), expected: deletionCheck(rows) }
  expect(JSON.stringify(rows).length).toBeGreaterThan(65_536)
  expect(JSON.stringify(body).length).toBeLessThan(65_536 / 4)
  elsewhere(rows[1499], { notes: "Edited" })
  refused(() => ledgerRequest("DELETE", "/transactions", body))
  const now = [...rows.slice(0, -1), data.getTransaction(rows[1499].id)]
  expect(remove(now, deletionCheck(now)).status).toBe(204)
  expect(left()).toHaveLength(4)
})

// Undo of a delete puts back exactly what went, in a request Tern takes, or
// isn't offered at all.
import { beforeAll, expect, test } from "bun:test"
import { useTempHome } from "./setup"
import { parseOperation } from "../../src/server/money-operations"
import { legsToo, restorable } from "@/components/transactions/restore"
import * as data from "@/server/data"
import type { Transaction } from "@/shared/types"

useTempHome()

let current = 0
let savings = 0
let loan = 0
let groceries = 0

beforeAll(() => {
  const account = (name: string, onBudget = true) =>
    data.createAccount("person", {
      name,
      type: "checking",
      currency: "EUR",
      onBudget,
    }).id
  current = account("Current")
  savings = account("Savings")
  loan = account("Loan", false)
  groceries = data
    .listCategoryGroups()
    .flatMap((g) => g.categories)
    .find((c) => c.name === "Groceries")!.id
})

/** What the page sees of a transaction: its details without its identity. */
const face = (t: Transaction) => {
  const { id: _, transferId, ...rest } = t
  return { ...rest, transfer: transferId !== null }
}
const all = () => data.listTransactions({ limit: 1000 }).items
const faces = () =>
  all()
    .map((t) => JSON.stringify(face(t)))
    .sort()

/** Deletes `rows` and undoes it the way the page does. */
function roundTrip(rows: Transaction[]) {
  const legs = legsToo(rows).map((id) => data.getTransaction(id))
  const again = restorable(rows, legs)
  if (!again) return null
  const before = faces()
  const sent = parseOperation({
    context: "c",
    method: "POST",
    path: "/transactions",
    body: JSON.parse(JSON.stringify(again)),
  })
  expect(sent).not.toBeNull()
  data.deleteTransactions(
    "person",
    rows.map((t) => t.id)
  )
  expect(faces()).not.toEqual(before)
  data.createTransactions("person", sent!.operation.body as never)
  expect(faces()).toEqual(before)
  return again
}

const entry = (over: object = {}) =>
  data.createTransaction("person", {
    accountId: current,
    date: "2026-10-05",
    amount: -1240,
    payeeName: "Greengrocer",
    categoryId: groceries,
    notes: "apples",
    ...over,
  })

test("an entry typed by hand comes back as it was", () => {
  expect(roundTrip([entry()])).toHaveLength(1)
})

test("a transfer comes back whole from either leg, or from both", () => {
  const plain = { payeeName: undefined, categoryId: undefined }
  const out = () => entry({ ...plain, transferAccountId: savings })
  expect(roundTrip([out()])).toHaveLength(1)
  const into = data.getTransaction(out().transferId!)
  expect(roundTrip([into])).toHaveLength(1)
  const one = out()
  const both = [one, data.getTransaction(one.transferId!)]
  expect(roundTrip(both)).toHaveLength(1)
})

test("a transfer's category comes back when the other leg was deleted", () => {
  const paid = entry({ payeeName: undefined, transferAccountId: loan })
  expect(paid.categoryId).toBe(groceries)
  const other = data.getTransaction(paid.transferId!)
  expect(roundTrip([other])).toMatchObject([{ categoryId: groceries }])
})

test("no Undo for an entry with bank details, alone or in a selection", () => {
  data.importTransactions("bank-sync:Test Bank", current, [
    {
      date: "2026-10-06",
      amount: -900,
      payee: "CORNER MARKET",
      importedId: "er:one",
    },
  ])
  const bank = all().find((t) => t.importedId === "er:one")!
  expect(restorable([bank], [])).toBeNull()
  expect(restorable([entry(), bank], [])).toBeNull()
})

test("no Undo for a transfer whose legs differ, or can't be read", () => {
  const out = entry({ payeeName: undefined, transferAccountId: savings })
  const other = data.getTransaction(out.transferId!)
  expect(restorable([out], [])).toBeNull()
  expect(restorable([out], [{ ...other, notes: "its own" }])).toBeNull()
})

test("no Undo for more than one request can hold", () => {
  const one = entry()
  const many = Array.from({ length: 900 }, (_, i) => ({ ...one, id: i + 1 }))
  expect(restorable(many, [])).toBeNull()
})

test("no Undo for memos that are short to read but too many bytes to send", () => {
  const one = entry({ notes: "旅".repeat(250) })
  const many = Array.from({ length: 80 }, (_, i) => ({ ...one, id: i + 1 }))
  expect(JSON.stringify(many.map((t) => t.notes)).length).toBeLessThan(60_000)
  expect(restorable(many, [])).toBeNull()
  expect(restorable(many.slice(0, 20), [])).toHaveLength(20)
})

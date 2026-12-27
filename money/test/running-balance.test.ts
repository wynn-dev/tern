import { expect, test } from "bun:test"
import { useTempHome } from "./setup"
import * as data from "@/server/data"

useTempHome()

test("each row's balance is the account's after it, whatever the filter or page", () => {
  const add = (name: string) =>
    data.createAccount("person", {
      name,
      type: "checking",
      startingBalance: 1000,
      startingDate: "2026-01-01",
    }).id
  const accountId = add("Current")
  const other = add("Other")
  // Added out of date order, several on one day, beside another account's rows.
  for (let i = 0; i < 40; i++) {
    const date = `2026-0${1 + ((i * 7) % 5)}-1${i % 3}`
    const payeeName = i % 4 ? "Shop" : "Work"
    data.createTransaction("person", {
      accountId,
      date,
      amount: i % 4 ? -100 - i : 900 + i,
      payeeName,
    })
    data.createTransaction("person", { accountId: other, date, amount: 5 })
  }
  data.createTransaction("person", {
    accountId,
    date: "2026-03-11",
    amount: -250,
    transferAccountId: other,
  })

  const all = data.listTransactions({ accountId, limit: 1000 }).items
  const expected = new Map<number, number>()
  let balance = 0
  for (const row of [...all].reverse())
    expected.set(row.id, (balance += row.amount))
  expect(all).toHaveLength(42)
  expect(balance).toBe(data.getAccount(accountId).balance)

  for (const filter of [
    {},
    { limit: 7, offset: 11 },
    { search: "Work" },
    { from: "2026-03-01", to: "2026-04-30" },
    { scope: "cash" as const },
    { scope: "spending" as const },
    { transactionId: all[5].id },
  ]) {
    const { items } = data.listTransactions({ accountId, ...filter })
    expect(items.length).toBeGreaterThan(0)
    for (const row of items) expect(row.balance).toBe(expected.get(row.id)!)
  }
  expect(data.listTransactions({ limit: 1 }).items[0]).not.toHaveProperty(
    "balance"
  )
})

import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"
import { expect, test } from "bun:test"
import { useTempHome } from "./setup"
import { db } from "@/server/db"
import {
  getBudgetMonth,
  getSubscriptions,
  getTransaction,
  listAccounts,
  listCategoryGroups,
  thisMonth,
  today,
} from "@/server/data"
import { ledgerRequest } from "@/server/tern/ledger"
import { seedDemo } from "@/server/seed"

const home = useTempHome()

test("the shared server connection never crosses Florin homes", () => {
  const first = db()
  try {
    process.env.FLORIN_HOME = join(home.dir, "other")
    expect(db()).not.toBe(first)
    expect(first.$client.isOpen).toBe(false)
    expect(
      ledgerRequest("POST", "/api/accounts", { name: "Private", type: "cash" })
        .status
    ).toBe(200)
  } finally {
    process.env.FLORIN_HOME = home.dir
  }
  expect(listAccounts()).toEqual([])
})

test("the embedded ledger uses the standalone budget, accounts, subscriptions and transactions", () => {
  seedDemo()
  const reader = new DatabaseSync(join(home.dir, "florin.db"), {
    readOnly: true,
  })
  try {
    const row = reader
      .prepare(
        "SELECT id, amount FROM transactions WHERE transfer_id IS NULL AND amount < 0 LIMIT 1"
      )
      .get()!
    expect(
      ledgerRequest(
        "GET",
        `/api/transactions?transactionId=${row.id}&limit=1`,
        undefined
      ).data
    ).toMatchObject({ items: [{ id: row.id }], total: 1 })
    expect(
      ledgerRequest(
        "GET",
        "/api/transactions?transactionId=999999&limit=1",
        undefined
      ).data
    ).toMatchObject({ items: [], total: 0 })
    const amount = Number(row.amount) - 1
    expect(
      ledgerRequest("PATCH", `/api/transactions/${row.id}`, { amount }).status
    ).toBe(200)
    expect(
      reader.prepare("SELECT amount FROM transactions WHERE id = ?").get(row.id)
        ?.amount
    ).toBe(amount)
  } finally {
    reader.close()
  }
  expect(ledgerRequest("GET", "/api/settings", undefined).data).toEqual({
    currency: "EUR",
    locale: "",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  })
  const accounts = listAccounts()
  expect(ledgerRequest("GET", "/api/accounts", undefined).data).toEqual(
    accounts
  )
  const { id: accountId } = accounts.find(
    (account) => account.type === "checking"
  )!
  const categoryId = listCategoryGroups().find((group) => !group.isIncome)!
    .categories[0].id
  const month = thisMonth()
  const edit = ledgerRequest("PUT", `/api/budget/${month}/${categoryId}`, {
    amount: 24000,
  })
  expect(edit.status).toBe(200)
  expect(edit.data).toEqual(getBudgetMonth(month))
  const subscription = ledgerRequest("POST", "/api/subscriptions", {
    name: "Synthetic plan",
    anchor: today(),
    cadence: "monthly",
    currency: "EUR",
    amount: 700,
  })
  expect(subscription.status).toBe(200)
  expect(getSubscriptions().subscriptions).toContainEqual(subscription.data)
  const created = ledgerRequest("POST", "/api/transactions", {
    accountId,
    payeeName: "Example",
    amount: -123,
    date: today(),
  })
  expect(created.status).toBe(200)
  const { id } = created.data as { id: number }
  expect(getTransaction(id)).toEqual(created.data)
  expect(
    ledgerRequest("PATCH", `/api/transactions/${id}`, { categoryId }).data
  ).toMatchObject({ id, categoryId })
  expect(getTransaction(id).categoryId).toBe(categoryId)
  expect(ledgerRequest("DELETE", `/api/transactions/${id}`, undefined)).toEqual(
    { status: 204, data: null }
  )
  expect(
    ledgerRequest("GET", `/api/transactions/${id}`, undefined).status
  ).toBe(404)
})

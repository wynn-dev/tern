import { expect, test } from "bun:test"
import { useTempHome } from "./setup"
import * as data from "@/server/data"
import { searchTransactionsForTern as search } from "@/server/data/tern-transactions"
import { ledgerRequest } from "@/server/tern/ledger"
import { db, openDatabase, schema } from "@/server/db"

useTempHome()

test("titles and payee names match; no notes, raw imports, or account names", () => {
  const account = data.createAccount("person", {
    name: "Private checking",
    type: "checking",
    currency: "JPY",
  })
  const input = {
    accountId: account.id,
    date: "2025-03-01",
    amount: -1234,
    notes: "Private memo",
  }
  const row = data.createTransaction("person", {
    ...input,
    payeeName: "Workshop supplies",
  })
  const hit = {
    kind: "transaction",
    id: row.id,
    title: "Workshop supplies",
    date: input.date,
    amount: -1234,
    currency: "JPY",
  }
  expect(search(db(), "  WoRkShOp  ")).toEqual([hit])

  // A bank-imported payee matches by name and then titles the hit.
  const group = data.createCategoryGroup("person", { name: "Earnings" })
  const income = data.createCategory("person", {
    groupId: group.id,
    name: "Income",
  })
  data.saveRules("person", [
    { pattern: String.raw`^SEPA (.+?) REF`, payee: "$1" },
  ])
  data.importTransactions("import", account.id, [
    {
      ...input,
      date: "2025-03-02",
      amount: 385_000,
      notes: "Salary",
      payee: "SEPA Northwind Labs REF 8841",
      categoryId: income.id,
      importedId: "er:salary",
    },
  ])
  const [imported] = data.listTransactions({ accountId: account.id }).items
  expect(imported.payeeName).toBe("Northwind Labs")
  const salary = {
    ...hit,
    id: imported.id,
    title: "Northwind Labs",
    date: "2025-03-02",
    amount: 385_000,
  }
  expect(search(db(), "Northwind Labs")).toEqual([salary])
  expect(search(db(), "northwind")).toEqual([salary])
  // Found by its title, the hit keeps it.
  expect(search(db(), "income")).toEqual([{ ...salary, title: "Income" }])
  // Notes, raw import text and account names stay out.
  expect(search(db(), "Salary")).toEqual([])
  expect(search(db(), "SEPA")).toEqual([])
  expect(search(db(), "8841")).toEqual([])
  expect(search(db(), "private")).toEqual([])
})

test("opens the exact old hit outside the newest page; edits and deletes are live", () => {
  const { id: accountId } = data.createAccount("person", {
    name: "Cash",
    type: "cash",
  })
  const entry = {
    accountId,
    date: "2001-02-01",
    amount: 125,
    payeeName: "Rehearsal 2",
  }
  const original = data.createTransaction("person", entry)
  const twin = data.createTransaction("person", entry)
  const [, selected] = search(db(), "rehearsal")
  expect(selected.id).toBe(original.id)
  expect(twin.id).not.toBe(selected.id)
  const recent = data.createTransactions(
    "person",
    Array.from({ length: 101 }, () => ({
      ...entry,
      date: "2026-03-31",
      payeeName: "Rehearsal 20",
    }))
  )
  expect(
    data.listTransactions({ accountId }).items.map((row) => row.id)
  ).not.toContain(selected.id)
  expect(search(db(), "rehearsal", 999).map((hit) => hit.id)).toEqual(
    recent
      .slice(-10)
      .reverse()
      .map((row) => row.id)
  )
  expect(search(db(), "rehearsal", 2)).toHaveLength(2)
  const path = `/api/transactions?transactionId=${selected.id}&limit=1`
  expect(ledgerRequest("GET", path, undefined).data).toMatchObject({
    items: [{ ...entry, id: selected.id }],
    total: 1,
  })
  data.updateTransaction("person", selected.id, {
    payeeName: "Old rehearsal",
    amount: 155,
  })
  expect(search(db(), "old rehearsal")).toEqual([
    { ...selected, title: "Old rehearsal", amount: 155 },
  ])
  data.deleteTransaction("person", selected.id)
  expect(ledgerRequest("GET", path, undefined).data).toMatchObject({
    items: [],
    total: 0,
  })
  expect(search(db(), "old rehearsal")).toEqual([])
  expect(data.getTransaction(twin.id).amount).toBe(125)
})

test("same ID in another owner's database cannot select the process ledger", () => {
  const account = data.createAccount("person", { name: "Wallet", type: "cash" })
  const row = data.createTransaction("person", {
    accountId: account.id,
    date: "2026-02-02",
    amount: 700,
    payeeName: "East studio",
  })
  const other = openDatabase(":memory:")
  try {
    other
      .insert(schema.accounts)
      .values({
        id: 1,
        name: "Private account",
        type: "checking",
        currency: "USD",
        onBudget: false,
        provider: "enablebanking",
        externalId: "private-id",
      })
      .run()
    other.insert(schema.payees).values({ id: 1, name: "Bank payee" }).run()
    other
      .insert(schema.transactions)
      .values({
        id: row.id,
        accountId: 1,
        payeeId: 1,
        date: row.date,
        amount: -900,
      })
      .run()
    const hit = {
      kind: "transaction",
      id: row.id,
      date: row.date,
      title: "Transaction",
      amount: -900,
      currency: "USD",
    }
    expect(search(other, "transaction")).toEqual([hit])
    expect(search(other, "east")).toEqual([])
    expect(search(other, "bank payee")).toEqual([
      { ...hit, title: "Bank payee" },
    ])
    expect(search(other, "private")).toEqual([])
    expect(search(db(), "east")[0].title).toBe("East studio")
  } finally {
    other.$client.close()
  }
})

test("invalid ledger dates and fractional amounts cannot spoil the group", () => {
  const { id: accountId } = data.createAccount("person", {
    name: "Card",
    type: "credit",
  })
  const row = { accountId, date: "2024-02-29", amount: 3 }
  const [good, ...bad] = db()
    .insert(schema.transactions)
    .values([row, { ...row, date: "2025-02-29" }, { ...row, amount: 0.1 }])
    .returning({ id: schema.transactions.id })
    .all()
  const hits = search(db(), "transaction")
  expect(hits.map((hit) => hit.id)).toContain(good.id)
  for (const { id } of bad) {
    expect(hits.map((hit) => hit.id)).not.toContain(id)
  }
})

test("literal title and payee matching, query and result bounds", () => {
  const { id: accountId } = data.createAccount("person", {
    name: "Till",
    type: "cash",
  })
  const row = data.createTransaction("person", {
    accountId,
    date: "2026-04-04",
    amount: 0,
    payeeName: "50%_off" + "x".repeat(200) + "hidden suffix",
  })
  const [hit] = search(db(), "%_")
  expect(hit.id).toBe(row.id)
  expect(hit.title).toHaveLength(200)
  expect(search(db(), "hidden suffix")).toEqual([])
  for (const q of ["", "  ", "x".repeat(201), "50\0", "' OR 1=1 --"]) {
    expect(search(db(), q)).toEqual([])
  }
  for (const n of [0, -1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expect(search(db(), "off", n)).toEqual([])
  }
})

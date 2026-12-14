import { expect, test } from "vitest"
import { useTempHome } from "./setup"
import { Route as transaction } from "@/routes/api/transactions/$id"
import * as data from "@/server/data"
import { closeDatabase, db, schema } from "@/server/db"
import { applyRows, mapTransactions } from "@/server/enablebanking/sync"
import { ledgerRequest } from "@/server/tern/ledger"

useTempHome()

const date = "2026-12-01"
const bank = "bank-sync:Fixture"
const account = (name: string, startingBalance = 0) =>
  data.createAccount("person", { name, type: "checking", startingBalance }).id
const history = (id: number) =>
  data.transactionHistory(id).map((line) => line.text)

test("a delayed save cannot edit a different transaction after deletion", async () => {
  const accountId = account("Manual")
  const original = data.createTransaction("person", {
    accountId,
    date,
    amount: -100,
    notes: "Initial",
  })
  data.updateTransaction("person", original.id, { notes: "Before removal" })
  data.deleteTransactions("person", [original.id])
  const replacement = data.createTransaction("person", {
    accountId,
    date,
    amount: -200,
    notes: "Independent",
  })
  const handlers = transaction.options.server!.handlers as Record<
    string,
    (ctx: { request: Request; params: { id: string } }) => Promise<Response>
  >
  const id = String(original.id)
  const request = new Request(`http://127.0.0.1:17836/api/transactions/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ notes: "Delayed save" }),
  })
  expect((await handlers.PATCH({ request, params: { id } })).status).toBe(404)
  expect(replacement.id).toBeGreaterThan(original.id)
  expect(() => data.getTransaction(original.id)).toThrow(data.NotFound)
  expect(data.transactionHistory(original.id)).toEqual([])
  expect(data.listTransactions({ transactionId: original.id }).total).toBe(0)
  expect(data.getTransaction(replacement.id)).toEqual(replacement)
  expect(history(replacement.id)).toEqual(["Added"])
})

test("unlogged legs and opening balances stay reserved across cascades and reopen", () => {
  const accountId = account("Source")
  const transferAccountId = account("Destination")
  const transfer = data.createTransaction("person", {
    accountId,
    transferAccountId,
    date,
    amount: -300,
  })
  data.deleteTransaction("person", transfer.id)
  closeDatabase()
  const temporary = account("Opening", 400)
  const [opening] = data.listTransactions({ accountId: temporary }).items
  expect(opening.id).toBeGreaterThan(transfer.transferId!)
  data.deleteAccount("person", temporary)
  closeDatabase()
  const row = { date, amount: -500, importedId: "er:fixture", payee: "Shop" }
  data.importTransactions(bank, accountId, [row])
  const [imported] = data.listTransactions({ accountId }).items
  expect(imported.id).toBeGreaterThan(opening.id)
  data.deleteTransaction("person", imported.id)
  const [restored] = data.createTransactions("person", [
    {
      accountId,
      date,
      amount: row.amount,
      importedId: row.importedId,
      payeeId: imported.payeeId,
      importedPayee: imported.importedPayee,
    },
  ])
  expect(restored.id).toBeGreaterThan(imported.id)
  expect(db().select().from(schema.deletedImports).all()).toEqual([])
  expect(data.importTransactions(bank, accountId, [row]).added).toBe(0)
  expect(data.getTransaction(restored.id).importedId).toBe(row.importedId)
  expect(db().$client.prepare("pragma foreign_key_check").all()).toEqual([])
})

test("one insert can reserve several IDs even after the highest row is gone", () => {
  const row = { accountId: account("Multiple"), date, amount: 100 }
  const previous = data.createTransaction("person", row)
  data.deleteTransaction("person", previous.id)
  const [first, second] = db()
    .insert(schema.transactions)
    .values([row, row])
    .returning({ id: schema.transactions.id })
    .all()
  expect(first.id).toBeGreaterThan(previous.id)
  expect(second.id).toBeGreaterThan(first.id)
})

test.each(["cleared", "pending"] as const)(
  "a dropped match restores a %s generated transfer leg after restart",
  (status) => {
    const accountId = account(`Manual transfer ${status}`)
    const transferAccountId = account(`Receiving ${status}`)
    const transfer = data.createTransaction("mcp:Test", {
      accountId,
      transferAccountId,
      status,
      date,
      amount: -10000,
    })
    const mirror = data.getTransaction(transfer.transferId!)
    const hold = {
      date,
      amount: 10000,
      importedId: "er:mirror",
      payee: "Hold",
      status: "pending" as const,
      cancelled: false,
    }
    expect(applyRows(bank, transferAccountId, [hold], null).matched).toBe(1)
    expect(data.getAccount(transferAccountId).clearedBalance).toBe(0)
    if (status === "cleared")
      applyRows(
        bank,
        transferAccountId,
        [{ ...hold, amount: 11000, date: "2026-12-02" }],
        null
      )
    closeDatabase()
    expect(applyRows(bank, transferAccountId, [], null).removed).toBe(0)
    expect(data.getTransaction(mirror.id)).toEqual(mirror)
    expect(data.getTransaction(transfer.id)).toEqual(transfer)
    expect(data.getAccount(transferAccountId).clearedBalance).toBe(
      status === "pending" ? 0 : 10000
    )
  }
)

test.each(["date", "amount"])(
  "a revised bank %s matches a transfer booking under a new reference",
  (revision) => {
    const accountId = data.createAccount("person", {
      name: `Sender ${revision}`,
      type: "checking",
      currency: revision === "amount" ? "USD" : "EUR",
    }).id
    const transferAccountId = account(`Recipient ${revision}`)
    const transfer = data.createTransaction("mcp:Test", {
      accountId,
      transferAccountId,
      date,
      amount: -10000,
      transferAmount: 10000,
    })
    const hold = {
      date,
      amount: 10000,
      importedId: "er:hold",
      payee: "Checking",
      status: "pending" as const,
      cancelled: false,
    }
    const revised =
      revision === "date"
        ? { ...hold, date: "2026-12-04" }
        : { ...hold, amount: 14000 }
    const booked = {
      ...revised,
      importedId: "er:final",
      status: "cleared" as const,
      date: revision === "date" ? "2026-12-09" : "2026-12-06",
      payee: revision === "date" ? hold.payee : "Sender",
    }
    expect(applyRows(bank, transferAccountId, [hold], null).matched).toBe(1)
    applyRows(bank, transferAccountId, [revised], null)
    expect(data.getTransaction(transfer.transferId!)).toMatchObject({
      date,
      amount: 10000,
    })
    closeDatabase()
    expect(applyRows(bank, transferAccountId, [booked], null)).toMatchObject({
      added: 0,
      updated: 1,
    })
    expect(data.getTransaction(transfer.transferId!)).toMatchObject({
      importedId: booked.importedId,
      status: "cleared",
      date: booked.date,
      amount: booked.amount,
    })
    expect(data.getAccount(transferAccountId).balance).toBe(booked.amount)
  }
)

test.each([
  "book",
  "book again",
  "nearby date",
  "next day",
  "payee case",
  "shift again and cancel",
  "cancel",
  "cancel alongside another booking",
  "drop",
  "independent",
  "concurrent",
])("a revised pending transfer changes reference before %s", (outcome) => {
  const accountId = account(`From ${outcome}`)
  const transferAccountId = account(`To ${outcome}`)
  const forward = outcome === "next day" || outcome === "shift again and cancel"
  const transfer = data.createTransaction("mcp:Test", {
    accountId,
    transferAccountId,
    date,
    amount: -10000,
    status: outcome === "drop" ? "pending" : "cleared",
    notes: forward ? "rent" : "",
  })
  const mirror = data.getTransaction(transfer.transferId!)
  const hold = {
    transaction_date: date,
    entry_reference: "hold",
    status: "PDNG" as const,
    transaction_amount: { amount: "100.00", currency: "EUR" },
    credit_debit_indicator: "CRDT" as const,
    debtor: { name: "Checking" },
    remittance_information: forward ? ["rent"] : [],
  }
  const sync = (rows: Parameters<typeof mapTransactions>[0]) =>
    applyRows(
      bank,
      transferAccountId,
      mapTransactions(rows, "fixture", "EUR"),
      null
    )
  expect(sync([hold]).matched).toBe(1)
  const revised = {
    ...hold,
    transaction_date: outcome === "independent" ? date : "2026-12-05",
    debtor: { name: outcome === "book again" ? "Revised" : "Checking" },
  }
  if (["cancel", "drop", "shift again and cancel"].includes(outcome))
    revised.transaction_amount = { amount: "125.00", currency: "EUR" }
  sync([revised])
  closeDatabase()
  const replacement = { ...revised, entry_reference: "next" }
  if (outcome === "payee case") replacement.debtor = { name: "CHECKING" }
  if (outcome === "nearby date") replacement.transaction_date = "2026-12-03"
  if (forward) replacement.transaction_date = "2026-12-06"
  if (outcome === "independent" || outcome === "concurrent") {
    const separate =
      outcome === "independent"
        ? [{ ...replacement, debtor: { name: "Unrelated" } }]
        : [replacement, revised]
    expect(sync(separate).added).toBe(1)
    expect(sync(separate).added).toBe(0)
    expect(data.getTransaction(mirror.id).importedId).toBe(
      outcome === "independent" ? null : "er:hold"
    )
    expect(data.getAccount(transferAccountId).balance).toBe(20000)
    return
  }
  expect(sync([replacement]).added).toBe(0)
  expect(sync([replacement]).added).toBe(0)
  expect(data.getTransaction(mirror.id)).toMatchObject({
    importedId: "er:next",
    date,
    amount: 10000,
    status: "pending",
  })
  closeDatabase()
  if (outcome === "shift again and cancel") {
    const later = {
      ...replacement,
      entry_reference: "later",
      transaction_date: "2026-12-09",
    }
    expect(sync([later]).added).toBe(0)
    expect(data.getTransaction(mirror.id).importedId).toBe("er:later")
    sync([{ ...later, status: "CNCL" }])
    expect(data.getTransaction(mirror.id)).toEqual(mirror)
    expect(data.getAccount(transferAccountId).balance).toBe(10000)
    return
  }
  if (outcome === "cancel alongside another booking") {
    const rows = [
      { ...replacement, status: "CNCL" as const },
      {
        ...replacement,
        entry_reference: "other",
        status: "BOOK" as const,
        transaction_date: date,
      },
    ]
    expect(sync(rows).added).toBe(1)
    expect(sync(rows).added).toBe(0)
    expect(data.getTransaction(mirror.id)).toEqual(mirror)
    expect(data.getAccount(transferAccountId).balance).toBe(20000)
    return
  }
  if (outcome === "drop" || outcome === "cancel") {
    const rows =
      outcome === "drop" ? [] : [{ ...replacement, status: "CNCL" as const }]
    sync(rows)
    sync(rows)
    expect(data.getTransaction(mirror.id)).toEqual(mirror)
  } else {
    const booked = {
      ...replacement,
      status: "BOOK" as const,
      entry_reference: ["book", "next day", "payee case"].includes(outcome)
        ? "next"
        : "final",
    }
    expect(sync([booked]).updated).toBe(1)
    expect(sync([booked]).updated).toBe(0)
    expect(data.getTransaction(mirror.id)).toMatchObject({
      importedId: `er:${booked.entry_reference}`,
      status: "cleared",
      date: replacement.transaction_date,
    })
  }
  expect(data.getAccount(transferAccountId)).toMatchObject({
    balance: 10000,
    clearedBalance: outcome === "drop" ? 0 : 10000,
  })
})

test.each([
  "both",
  "revised",
  "mixed",
  "cancel",
  "drop",
  "extra",
  "no remittance",
])(
  "equal transfer holds consume changed references one-to-one: %s",
  (scenario) => {
    const accountId = account(`Checking ${scenario}`)
    const transferAccountId = account(`Savings ${scenario}`)
    const keys = ["rent", "bills"]
    const mirrors = keys.map(
      (notes) =>
        data.createTransaction("mcp:Test", {
          accountId,
          transferAccountId,
          date,
          amount: -10000,
          notes,
        }).transferId!
    )
    const row = (
      key: string,
      prefix: string,
      status: "PDNG" | "BOOK" | "CNCL" = "PDNG"
    ) => ({
      transaction_date: date,
      entry_reference: prefix + key,
      status,
      transaction_amount: { amount: "100.00", currency: "EUR" },
      credit_debit_indicator: "CRDT" as const,
      debtor: { name: "Checking" },
      remittance_information: scenario === "no remittance" ? [] : [key],
    })
    const sync = (rows: ReturnType<typeof row>[]) =>
      applyRows(
        bank,
        transferAccountId,
        mapTransactions(rows, "fixture", "EUR"),
        null
      )
    const initial = keys.map((key) => row(key, "hold"))
    expect(sync([...initial].reverse()).matched).toBe(2)
    const revised = scenario === "revised" ? "2026-12-08" : date
    sync(initial.map((item) => ({ ...item, transaction_date: revised })))
    closeDatabase()
    const replacement = keys.map((key) => ({
      ...row(key, "next"),
      transaction_date: revised,
    }))
    if (scenario === "mixed") replacement[0].status = "BOOK"
    if (scenario === "cancel") replacement[0] = row("rent", "hold", "CNCL")
    if (scenario === "drop") replacement.shift()
    if (scenario === "extra") replacement.push(row("third", "next"))
    const extra = Number(scenario === "extra")
    expect(sync([...replacement].reverse()).added).toBe(extra)
    expect(sync(replacement).added).toBe(0)
    expect(data.getAccount(transferAccountId).balance).toBe(
      20000 + extra * 10000
    )
    const booked = replacement
      .filter((item) => item.status !== "CNCL")
      .map((item) => ({ ...item, status: "BOOK" as const }))
    closeDatabase()
    expect(sync(booked).added).toBe(0)
    expect(sync([...booked].reverse()).updated).toBe(0)
    expect(data.getAccount(transferAccountId).clearedBalance).toBe(
      20000 + extra * 10000
    )
    const saved = mirrors.map((id) => data.getTransaction(id))
    expect(saved.map((item) => item.notes)).toEqual(keys)
    const references = saved.map((item) => item.importedId)
    if (scenario === "no remittance")
      expect(references.sort()).toEqual(["er:nextbills", "er:nextrent"])
    else
      expect(references).toEqual([
        scenario === "cancel" || scenario === "drop" ? null : "er:nextrent",
        "er:nextbills",
      ])
  }
)

test.each(
  ["rent", "bills"].flatMap((first) =>
    [true, false].flatMap((namedFirst) =>
      [
        "first match",
        "exact booking",
        "nearby booking",
        "nearby pending",
        "mixed dates",
      ].map((scenario) => ({ first, namedFirst, scenario }))
    )
  )
)(
  "a named transfer keeps its leg: $scenario, first $first, named first $namedFirst",
  ({ first, namedFirst, scenario }) => {
    const label = `${first} ${namedFirst} ${scenario}`
    const accountId = account(`Checking ${label}`)
    const transferAccountId = account(`Savings ${label}`)
    const keys = first === "rent" ? ["rent", "bills"] : ["bills", "rent"]
    const mirrors = keys.map(
      (notes) =>
        data.createTransaction("mcp:Test", {
          accountId,
          transferAccountId,
          date,
          amount: -10000,
          notes,
          status: notes === "rent" ? "pending" : "cleared",
        }).transferId!
    )
    const initial = keys.map((notes) => ({
      date,
      amount: 10000,
      payee: "Checking",
      notes,
      importedId: `er:${notes}`,
      status: "pending" as const,
      cancelled: false,
    }))
    const sync = (rows: Parameters<typeof applyRows>[2]) =>
      applyRows(bank, transferAccountId, rows, null)
    const exact = scenario === "exact booking" || scenario === "first match"
    const revised = exact ? date : "2026-12-05"
    if (scenario !== "first match") {
      expect(sync(initial).matched).toBe(2)
      sync(initial.map((row) => ({ ...row, date: revised })))
    }
    const nextDate = exact ? date : "2026-12-06"
    const paid = {
      ...initial[0],
      date: nextDate,
      notes: "rent",
      importedId: "er:paid",
      status: "cleared" as const,
    }
    const named = scenario.endsWith("booking")
      ? paid
      : { ...paid, status: "pending" as const }
    const hold = {
      ...initial[0],
      date: scenario === "mixed dates" ? revised : nextDate,
      notes: "",
      importedId: "er:new",
    }
    const next = namedFirst ? [named, hold] : [hold, named]
    expect(sync(next).added).toBe(0)
    expect(sync(next.reverse()).updated).toBe(0)
    expect(data.getTransaction(mirrors[keys.indexOf("rent")]).importedId).toBe(
      "er:paid"
    )
    closeDatabase()
    sync([paid])
    expect(data.getAccount(transferAccountId).clearedBalance).toBe(20000)
    for (const [index, notes] of keys.entries())
      expect(data.getTransaction(mirrors[index])).toMatchObject({
        notes,
        importedId: notes === "rent" ? "er:paid" : null,
        status: "cleared",
      })
  }
)

test.each([
  "forward",
  "reversed",
  "one exact",
  "rent",
  "rent reversed",
  "rent initial",
])(
  "overlapping replacement windows consume each competing bank hold once: %s",
  (order) => {
    const accountId = account(`Sender ${order}`)
    const transferAccountId = account(`Receiver ${order}`)
    const dates = ["2026-12-05", "2026-12-08"]
    const notes = order.startsWith("rent") ? "rent" : ""
    const ids = dates.map(
      (day, index) =>
        data.createTransaction("person", {
          accountId,
          transferAccountId,
          date: day,
          amount: -10000,
          notes,
          status: !notes && index === 0 ? "pending" : "cleared",
        }).transferId!
    )
    const holds = dates.map((day) => ({
      date: day,
      amount: 10000,
      importedId: `er:${day}`,
      payee: "Checking",
      notes,
      status: "pending" as const,
      cancelled: false,
    }))
    const sync = (rows: Parameters<typeof applyRows>[2]) =>
      applyRows(bank, transferAccountId, rows, null)
    if (order !== "rent initial") expect(sync(holds).matched).toBe(2)
    if (order === "one exact") {
      const replacement = { ...holds[1], importedId: "er:last" }
      expect(sync([replacement]).added).toBe(0)
      sync([{ ...replacement, status: "cleared" }])
      expect(data.getTransaction(ids[0])).toMatchObject({
        status: "pending",
        importedId: null,
      })
      expect(data.getTransaction(ids[1]).importedId).toBe("er:last")
      expect(data.getAccount(transferAccountId).clearedBalance).toBe(10000)
      return
    }
    const next = ["2026-12-06", "2026-12-02"].map((day) => ({
      ...holds[0],
      date: day,
      notes: day === "2026-12-06" ? notes : "",
      importedId: `er:${day}`,
    }))
    expect(
      sync(order.endsWith("reversed") ? [...next].reverse() : next).added
    ).toBe(0)
    expect(sync(next).added).toBe(0)
    expect(
      data.getAccount(transferAccountId).balance +
        data.getAccount(accountId).balance
    ).toBe(0)
    closeDatabase()
    expect(sync(next.map((row) => ({ ...row, status: "cleared" }))).added).toBe(
      0
    )
    expect(ids.map((id) => data.getTransaction(id).date)).toEqual([
      "2026-12-02",
      "2026-12-06",
    ])
    expect(data.getAccount(transferAccountId).clearedBalance).toBe(20000)
  }
)

test.each(["dropped", "pending", "booked", "same payee", "same amount"])(
  "a transfer does not consume an unrelated refund: %s",
  (outcome) => {
    const accountId = account(`Sender refund ${outcome}`)
    const transferAccountId = account(`Receiver refund ${outcome}`)
    const { transferId } = data.createTransaction("person", {
      accountId,
      transferAccountId,
      date,
      amount: -10000,
      status: "cleared",
    })
    const transfer = {
      date,
      amount: 10000,
      importedId: "er:old",
      payee: "Checking",
      status: "pending" as const,
      cancelled: false,
    }
    const refund = {
      ...transfer,
      importedId: "er:refund",
      payee: outcome === "same payee" ? transfer.payee : "Shop",
      amount: outcome === "same amount" ? 10000 : 9000,
    }
    const sync = (rows: Parameters<typeof applyRows>[2]) =>
      applyRows(bank, transferAccountId, rows, null)
    const dropped = outcome === "dropped" || outcome.startsWith("same")
    expect(sync(dropped ? [transfer, refund] : [transfer]).matched).toBe(1)
    const paid = {
      ...refund,
      importedId: "er:paid",
      status: "cleared" as const,
    }
    const next = {
      ...transfer,
      date: "2026-12-02",
      importedId: "er:next",
      status:
        outcome === "pending" ? ("pending" as const) : ("cleared" as const),
    }
    const fetch = dropped ? [paid] : [paid, next]
    expect(sync(fetch).added).toBe(dropped ? 0 : 1)
    closeDatabase()
    expect(sync(fetch.reverse()).added).toBe(0)
    expect(data.getTransaction(transferId!)).toMatchObject({
      amount: 10000,
      importedId: dropped ? null : next.importedId,
    })
    expect(
      data.listTransactions({ accountId: transferAccountId }).items
    ).toContainEqual(
      expect.objectContaining({
        importedId: paid.importedId,
        amount: refund.amount,
        transferId: null,
      })
    )
    expect(
      data.getAccount(transferAccountId).balance +
        data.getAccount(accountId).balance
    ).toBe(refund.amount)
  }
)

test.each(
  [9000, 10000].flatMap((amount) =>
    [true, false].map((first) => ({ amount, first }))
  )
)(
  "two weaker bookings cannot displace an exact refund of $amount, refund first: $first",
  ({ first, amount }) => {
    const accountId = account(`Sender ${first} ${amount}`)
    const transferAccountId = account(`Recipient ${first} ${amount}`)
    const sync = (rows: Parameters<typeof applyRows>[2]) =>
      applyRows(bank, transferAccountId, rows, null)
    const refund = {
      date: amount === 10000 ? "2026-12-07" : date,
      payee: "Checking",
      amount,
      notes: "Refund",
      importedId: "er:refund",
      status: "pending" as const,
      cancelled: false,
    }
    if (first) sync([refund])
    const { transferId } = data.createTransaction("person", {
      accountId,
      transferAccountId,
      date,
      amount: -10000,
      notes: "rent",
      status: "cleared",
    })
    const transfer = {
      ...refund,
      date,
      amount: 10000,
      notes: "rent",
      importedId: "er:rent",
    }
    expect(sync([refund, transfer]).matched).toBe(1)
    const refundId = data
      .listTransactions({ accountId: transferAccountId })
      .items.find((item) => item.importedId === refund.importedId)!.id
    const paid = {
      ...refund,
      status: "cleared" as const,
      importedId: "er:paid",
    }
    const extra = {
      ...paid,
      date: amount === 10000 ? "2026-12-09" : date,
      payee: "Shop",
      notes: "Separate",
      amount: 8500,
      importedId: "er:extra",
    }
    const bookings = first ? [paid, extra] : [extra, paid]
    expect(sync(bookings)).toMatchObject({ updated: 1, added: 1 })
    closeDatabase()
    expect(sync(bookings.reverse()).added).toBe(0)
    expect(data.getTransaction(refundId)).toMatchObject({
      importedId: paid.importedId,
      amount,
      notes: "Refund",
    })
    expect(data.getTransaction(transferId!)).toMatchObject({
      amount: 10000,
      importedId: null,
      notes: "rent",
      status: "cleared",
    })
    expect(data.getAccount(transferAccountId).clearedBalance).toBe(
      18500 + amount
    )
    expect(
      data.getAccount(accountId).balance +
        data.getAccount(transferAccountId).balance
    ).toBe(8500 + amount)
  }
)

test.each(["hash", "new reference", "overlapping transfer"])(
  "an edited import keeps its booking ahead of a new transfer: %s",
  (scenario) => {
    const accountId = account(`Savings ${scenario}`)
    const transferAccountId = account(`Checking ${scenario}`)
    const sync = (status: "PDNG" | "BOOK") => {
      const rows = mapTransactions(
        [
          {
            transaction_date: date,
            entry_reference: scenario === "hash" ? null : status,
            status,
            transaction_amount: { amount: "100.00", currency: "EUR" },
            credit_debit_indicator: "CRDT",
            debtor: { name: "Acme Ltd" },
            remittance_information: ["Payment"],
          },
        ],
        "fixture",
        "EUR"
      )
      return applyRows(bank, transferAccountId, rows, null)
    }
    expect(sync("PDNG").added).toBe(1)
    const { id } = data.listTransactions({ accountId: transferAccountId })
      .items[0]
    data.updateTransaction("person", id, { notes: "invoice 42" })
    if (scenario === "overlapping transfer") {
      data.createTransaction("person", {
        accountId,
        transferAccountId,
        date: "2026-12-04",
        amount: -10000,
        notes: "bills",
      })
      expect(
        applyRows(
          bank,
          transferAccountId,
          [
            {
              date: "2026-12-04",
              amount: 10000,
              payee: "Savings",
              notes: "bills",
              status: "pending",
              importedId: "er:bills",
              cancelled: false,
            },
          ],
          "2026-12-04"
        ).matched
      ).toBe(1)
    }
    const transfer = data.createTransaction("person", {
      accountId,
      transferAccountId,
      date: "2026-12-04",
      amount: -10000,
      notes: "Payment",
    })
    expect(sync("BOOK")).toMatchObject({ updated: 1, removed: 0, matched: 0 })
    expect(sync("BOOK").updated).toBe(0)
    expect(data.getTransaction(id)).toMatchObject({
      notes: "invoice 42",
      status: "cleared",
    })
    expect(data.getTransaction(transfer.transferId!).importedId).toBeNull()
    expect(data.getAccount(transferAccountId).balance).toBe(
      scenario === "overlapping transfer" ? 30000 : 20000
    )
  }
)

test.each(["cleared", "pending"] as const)(
  "a changed pending reference competes with new purchases before restoring %s status",
  (status) => {
    const accountId = account(`Purchases ${status}`)
    const bills = data.createTransaction("person", {
      accountId,
      date,
      amount: -10000,
      notes: "bills",
      status,
    })
    const sync = (reference: string, booked = false) =>
      applyRows(
        bank,
        accountId,
        [
          {
            date,
            amount: -10000,
            payee: "Acme Ltd",
            notes: "bills",
            importedId: `er:${reference}`,
            status: booked ? "cleared" : "pending",
            cancelled: false,
          },
        ],
        null
      )
    expect(sync("bills").matched).toBe(1)
    const rent = data.createTransaction("person", {
      accountId,
      date: "2026-12-04",
      amount: -10000,
      notes: "rent",
      status: "cleared",
    })
    expect(sync("bills2")).toMatchObject({ added: 0, matched: 1, updated: 0 })
    closeDatabase()
    expect(data.getTransaction(bills.id).importedId).toBe("er:bills2")
    if (status === "cleared") applyRows(bank, accountId, [], null)
    else expect(sync("bills2", true).updated).toBe(1)
    expect(data.getTransaction(rent.id)).toEqual(rent)
    expect(data.getAccount(accountId).clearedBalance).toBe(-20000)
  }
)

test.each(["pending", "booked", "both", "revised"])(
  "a new transfer competes with a disappearing hold: %s",
  (scenario) => {
    const accountId = account(`Checking ${scenario} rent`)
    const transferAccountId = account(`Reserve ${scenario} rent`)
    const make = (notes: string, day: string, status: "pending" | "cleared") =>
      data.createTransaction("person", {
        accountId,
        transferAccountId,
        date: day,
        amount: -10000,
        notes,
        status,
      }).transferId!
    const sync = (rows: Parameters<typeof applyRows>[2]) =>
      applyRows(bank, transferAccountId, rows, null)
    const bills = make("bills", date, "cleared")
    const old = {
      date,
      amount: 10000,
      payee: "Checking",
      notes: "bills",
      status: "pending" as const,
      importedId: "er:bills",
      cancelled: false,
    }
    expect(sync([old]).matched).toBe(1)
    const rentDay = "2026-12-04"
    const rent = make("rent", rentDay, "pending")
    if (scenario === "revised") sync([{ ...old, date: rentDay }])
    const next = { ...old, date: rentDay, notes: "rent", importedId: "er:rent" }
    const paid = { ...next, status: "cleared" as const }
    const replacement = { ...old, date: rentDay, importedId: "er:next-bills" }
    const extra = scenario === "both" ? [replacement] : []
    expect(sync([scenario === "booked" ? paid : next, ...extra])).toMatchObject(
      { added: 0, matched: 1 }
    )
    closeDatabase()
    expect(sync([paid]).added).toBe(0)
    expect(sync([paid]).updated).toBe(0)
    expect(data.getTransaction(bills)).toMatchObject({
      notes: "bills",
      importedId: null,
      status: "cleared",
    })
    expect(data.getTransaction(rent)).toMatchObject({
      notes: "rent",
      importedId: paid.importedId,
      status: "cleared",
    })
    expect(data.getAccount(transferAccountId).clearedBalance).toBe(20000)
  }
)

test("delete refuses the whole selection if Undo cannot recreate an old imbalance", () => {
  const accountId = account("Legacy transfer")
  const transferAccountId = account("Legacy mirror")
  const plain = data.createTransaction("person", {
    accountId,
    date,
    amount: -100,
  })
  const transfer = data.createTransaction("person", {
    accountId,
    transferAccountId,
    date,
    amount: -10000,
  })
  db()
    .$client.prepare("UPDATE transactions SET amount = 11000 WHERE id = ?")
    .run(transfer.transferId)
  const ids = [plain.id, transfer.id]
  expect(ledgerRequest("DELETE", "/api/transactions", { ids })).toMatchObject({
    status: 400,
    data: { error: expect.stringMatching(/undo/i) },
  })
  expect(data.getTransaction(plain.id)).toEqual(plain)
  expect(data.getTransaction(transfer.id).transferAmount).toBe(11000)
  data.updateTransaction("person", transfer.id, { transferAmount: 10000 })
  expect(ledgerRequest("DELETE", "/api/transactions", { ids }).status).toBe(204)
})

test("an account-only move out of FX balances the mirror, not a linked bank entry", () => {
  const euro = account("Euro")
  const dollars = (name: string) =>
    data.createAccount("person", { name, type: "checking", currency: "USD" }).id
  const source = dollars("Dollar source")
  const destination = dollars("Dollar recipient")
  const transfer = {
    accountId: euro,
    date,
    amount: -10000,
    transferAccountId: destination,
    transferAmount: 11000,
  }
  const { id, transferId } = data.createTransaction("person", transfer)
  data.updateTransaction("person", id, { accountId: source })
  expect(data.getTransaction(transferId!).amount).toBe(10000)
  expect(
    [euro, source, destination].map(
      (accountId) => data.getAccount(accountId).balance
    )
  ).toEqual([0, -10000, 10000])
  expect(() =>
    data.updateTransaction("person", id, { transferAmount: 11000 })
  ).toThrow(data.InvalidInput)
  expect(() =>
    data.createTransaction("person", { ...transfer, accountId: source })
  ).toThrow(data.InvalidInput)
  data.patchTransactions("mcp:Test", [
    { id, accountId: euro, transferAmount: 11500 },
  ])
  data.updateTransaction("person", id, { amount: -10100 })
  expect(data.getTransaction(transferId!).amount).toBe(11500)
  data.updateTransaction("person", id, {
    transferAccountId: account("Euro two"),
  })
  expect(data.getTransaction(transferId!).amount).toBe(10100)

  const [out, into] = data.createTransactions(bank, [
    { accountId: euro, date, amount: -10000, importedId: "er:out" },
    { accountId: destination, date, amount: 11000, importedId: "er:in" },
  ])
  data.linkTransfers("person", [[out.id, into.id]])
  expect(() =>
    data.updateTransaction("person", out.id, { accountId: source })
  ).toThrow(data.InvalidInput)
  expect(data.getTransaction(out.id).accountId).toBe(euro)
  expect(data.getTransaction(into.id).amount).toBe(11000)
})

test("booking a changed pending amount mirrors generated legs only, never linked or FX legs", () => {
  const accountId = account("Pending")
  const destination = account("Receiver")
  const foreign = data.createAccount("person", {
    name: "Foreign",
    type: "cash",
    currency: "USD",
  }).id
  const holds = [1, 2, 3, 4].map((index) => ({
    date,
    amount: -1000 * index,
    importedId: `pend:${index}`,
    payee: `Shop ${index}`,
    status: "pending" as const,
    cancelled: false,
  }))
  applyRows(bank, accountId, holds, null)
  const rows = data.listTransactions({ accountId }).items
  const ids = holds.map(
    (hold) => rows.find((row) => row.importedId === hold.importedId)!.id
  )
  const mirror = data.updateTransaction("person", ids[0], {
    transferAccountId: destination,
  })
  const rebooked = data.updateTransaction("person", ids[1], {
    transferAccountId: destination,
  })
  const fx = data.updateTransaction("person", ids[2], {
    transferAccountId: foreign,
    transferAmount: 3300,
  })
  const linked = data.createTransaction(bank, {
    accountId: destination,
    date,
    amount: 4000,
    importedId: "er:linked",
  })
  data.linkTransfers("person", [[ids[3], linked.id]])
  const booked = holds.map((hold, index) => ({
    ...hold,
    amount: hold.amount - 50,
    status: "cleared" as const,
    importedId: index === 1 ? "er:new" : hold.importedId,
  }))
  expect(applyRows(bank, accountId, booked, null).updated).toBe(4)
  expect(ids.map((id) => data.getTransaction(id).amount)).toEqual(
    booked.map((row) => row.amount)
  )
  expect(data.getTransaction(fx.transferId!).amount).toBe(3300)
  expect(data.getTransaction(linked.id).amount).toBe(4000)
  expect(data.getTransaction(mirror.transferId!).amount).toBe(1050)
  expect(data.getTransaction(rebooked.transferId!).amount).toBe(2050)
})

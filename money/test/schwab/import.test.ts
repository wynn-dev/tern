// Importing Schwab's files into an investment account kept by hand:
// holdings and the dated value from the positions file, transactions through
// the normal import (duplicates skipped on re-import), all as one Activity
// entry, and cash moves linked by a transfer rule whichever side comes first.
import { readFileSync } from "node:fs"
import { beforeAll, describe, expect, test } from "vitest"
import { useTempHome } from "../setup"
import * as data from "@/server/data"
import { db, schema } from "@/server/db"
import { importSchwabFiles } from "@/server/schwab"
import { importSchwabFilesTool } from "@/server/mcp/tools/schwab"

useTempHome()

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/schwab/${name}`, import.meta.url), "utf8")
const positions = fixture("positions.csv")
const transactions = fixture("transactions.csv")
const HEADER = `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"`

let schwab = 0
let current = 0

/** The Activity entries (batches) of changes after change id `after`. */
function batchesAfter(after: number): number[] {
  return [
    ...new Set(
      db()
        .select({ id: schema.changes.id, batch: schema.changes.batch })
        .from(schema.changes)
        .all()
        .filter((c) => c.id > after)
        .map((c) => c.batch!)
    ),
  ]
}

function lastChangeId(): number {
  return data.listActivity({ limit: 1 }).items[0]?.id ?? 0
}

const rows = (accountId: number) =>
  data.listTransactions({ accountId, limit: 1000 }).items

beforeAll(() => {
  schwab = data.createAccount("person", {
    name: "Schwab",
    type: "investment",
    currency: "USD",
    onBudget: false,
  }).id
  current = data.createAccount("person", {
    name: "Current",
    type: "checking",
  }).id
  data.linkAccount("person", current, {
    provider: "enablebanking",
    externalId: "cur",
  })
  data.saveFxRates("person", [
    { date: "2026-09-01", currency: "USD", rate: 1.16 },
  ])
})

describe("importing Schwab's files", () => {
  test("refuses an account that isn't a USD investment kept by hand", () => {
    expect(() => importSchwabFiles("person", current, { positions })).toThrow(
      "Current isn't an investment account."
    )
    const eur = data.createAccount("person", {
      name: "Euro broker",
      type: "investment",
      currency: "EUR",
      onBudget: false,
    }).id
    expect(() => importSchwabFiles("person", eur, { positions })).toThrow(
      "Schwab's files are in US dollars and Euro broker is in EUR."
    )
    expect(() => importSchwabFiles("person", schwab, {})).toThrow(
      "Give Schwab's positions file, its transactions file, or both."
    )
  })

  test("the positions file replaces the holdings and records the value on its date", () => {
    const before = lastChangeId()
    const result = importSchwabFiles("import:positions.csv", schwab, {
      positions,
    })
    expect(result).toMatchObject({
      holdings: 4,
      value: { date: "2026-11-30", value: 2_100_025 },
      added: 0,
      skipped: 0,
    })
    expect(data.listHoldings(schwab).map((h) => h.symbol)).toEqual([
      "VTI",
      "912797AB1",
      "AAPL",
      "USD",
    ])
    expect(data.listAccountValues(schwab)).toEqual([
      { date: "2026-11-30", value: 2_100_025 },
    ])
    expect(data.getAccount(schwab)).toMatchObject({
      balance: 2_100_025,
      provider: null,
    })
    expect(batchesAfter(before)).toEqual([result.change])
  })

  test("the transactions file comes in once; an overlapping file adds nothing", () => {
    const first = importSchwabFiles("person", schwab, { transactions })
    expect(first).toMatchObject({ holdings: null, value: null, added: 13 })
    const lines = transactions.trim().split("\n")
    const overlap = [HEADER, ...lines.slice(-7)].join("\n")
    expect(
      importSchwabFiles("person", schwab, { transactions: overlap })
    ).toMatchObject({ added: 0, skipped: 6 })
    expect(rows(schwab)).toHaveLength(13)
    // The account's worth is still its value, not the sum of its rows.
    expect(data.getAccount(schwab).balance).toBe(2_100_025)
  })

  test("a header-only transactions file imports cleanly, adding nothing", () => {
    expect(
      importSchwabFiles("person", schwab, { transactions: HEADER + "\n" })
    ).toEqual({
      holdings: null,
      value: null,
      added: 0,
      skipped: 0,
      change: undefined,
    })
  })

  test("both files at once are one Activity entry; a bad file changes nothing", () => {
    const before = lastChangeId()
    const next = positions
      .replaceAll("2026/11/30", "2026/12/01")
      .replace(`"AAPL","APPLE INC","15"`, `"AAPL","APPLE INC","16"`)
    const extra = [
      HEADER,
      `"12/01/2026","Bank Interest","","BANK INT","","","","$0.50"`,
    ].join("\n")
    const result = importSchwabFiles("import:a.csv, b.csv", schwab, {
      positions: next,
      transactions: extra,
    })
    expect(result).toMatchObject({ holdings: 4, added: 1 })
    expect(batchesAfter(before)).toEqual([result.change])
    expect(data.listAccountValues(schwab).map((v) => v.date)).toEqual([
      "2026-11-30",
      "2026-12-01",
    ])

    const after = lastChangeId()
    const broken = transactions.replace("11/25/2026", "soon")
    expect(() =>
      importSchwabFiles("person", schwab, {
        positions: positions.replaceAll("2026/11/30", "2026/12/02"),
        transactions: broken,
      })
    ).toThrow(/can't read the date "soon"/)
    expect(lastChangeId()).toBe(after)
    expect(data.listAccountValues(schwab).at(-1)!.date).toBe("2026-12-01")
  })

  test("the MCP tool imports as the client", async () => {
    const result = await importSchwabFilesTool.run(
      { accountId: schwab, transactions },
      { actor: () => "mcp:Test" }
    )
    expect(result).toMatchObject({ added: 0, skipped: 13 })
  })
})

describe("cash moves link as transfers by rule", () => {
  beforeAll(() => {
    data.saveRules("person", [
      { pattern: "to schwab", transferAccountId: schwab },
    ])
  })

  const bank = (importedId: string, date: string, amount: number) =>
    data.importTransactions("bank-sync:Test Bank", current, [
      { importedId, date, amount, payee: "Transfer to Schwab" },
    ])
  const deposit = (date: string, amount: string) =>
    [
      HEADER,
      `"${date}","MoneyLink Transfer","","Tfr EXAMPLE BANK","","","","${amount}"`,
    ].join("\n")

  test("a bank row arriving after Schwab's Deposit links to it, adding no leg", () => {
    // The fixture's $5,000.00 deposit on 2026-11-20 is already in.
    bank("b1", "2026-11-19", -431_034)
    const out = rows(current).find((t) => t.importedId === "b1")!
    const into = rows(schwab).find((t) => t.transferId === out.id)!
    expect(into).toMatchObject({ amount: 500_000, importedPayee: "Deposit" })
    expect(rows(schwab)).toHaveLength(14)
  })

  test("Schwab's Deposit arriving after the bank row links to it", () => {
    bank("b2", "2026-11-26", -86_207)
    const out = rows(current).find((t) => t.importedId === "b2")!
    expect(out.transferId).toBeNull()
    expect(
      importSchwabFiles("person", schwab, {
        transactions: deposit("11/27/2026", "$1,000.00"),
      })
    ).toMatchObject({ added: 1 })
    const linked = rows(current).find((t) => t.importedId === "b2")!
    expect(linked.transferAccountId).toBe(schwab)
    expect(rows(schwab)).toHaveLength(15)
  })
})

describe("a rule transfer that arrives before any of Schwab's rows", () => {
  test("Schwab's Deposit takes over the leg the rule made, so it is there once", () => {
    const fresh = data.createAccount("person", {
      name: "New Schwab",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    const dollars = data.createAccount("person", {
      name: "Dollar current",
      type: "checking",
      currency: "USD",
    }).id
    data.linkAccount("person", dollars, {
      provider: "enablebanking",
      externalId: "usd",
    })
    // A header-only file, as Schwab gives for a range with nothing in it,
    // leaves the account with none of Schwab's rows: still kept by hand.
    importSchwabFiles("person", fresh, { transactions: HEADER + "\n" })
    data.saveRules("person", [
      { pattern: "to new schwab", transferAccountId: fresh },
    ])
    data.importTransactions("bank-sync:Test Bank", dollars, [
      {
        importedId: "u1",
        date: "2026-11-26",
        amount: -100_000,
        payee: "Transfer to New Schwab",
      },
    ])
    expect(rows(fresh)).toHaveLength(1)
    const before = lastChangeId()
    const deposit = [
      HEADER,
      `"11/27/2026","MoneyLink Transfer","","Tfr EXAMPLE BANK","","","","$1,000.00"`,
    ].join("\n")
    const result = importSchwabFiles("person", fresh, { transactions: deposit })
    expect(result).toMatchObject({ added: 0, skipped: 1 })
    expect(result.change).toBeDefined()
    expect(batchesAfter(before)).toHaveLength(1)
    const [leg] = rows(fresh)
    expect(rows(fresh)).toHaveLength(1)
    expect(leg).toMatchObject({
      amount: 100_000,
      date: "2026-11-27",
      importedPayee: "Deposit",
      transferAccountId: dollars,
    })
    expect(leg.importedId).toMatch(/^schwab:/)
    // The bank row keeps its own date; the leg is Schwab's row now.
    const out = rows(dollars).find((t) => t.importedId === "u1")!
    expect(out).toMatchObject({ date: "2026-11-26", transferId: leg.id })
    expect(out.transferKept).toBe(true)
    // Importing the same file again changes nothing.
    expect(
      importSchwabFiles("person", fresh, { transactions: deposit })
    ).toMatchObject({ added: 0, skipped: 1 })
    expect(rows(fresh)).toHaveLength(1)
  })

  test("across currencies, it takes over the leg made at the day's rate and keeps Schwab's amount", () => {
    const fresh = data.createAccount("person", {
      name: "Schwab Two",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    const euros = data.createAccount("person", {
      name: "Euro current",
      type: "checking",
    }).id
    data.linkAccount("person", euros, {
      provider: "enablebanking",
      externalId: "eur",
    })
    importSchwabFiles("person", fresh, { transactions: HEADER + "\n" })
    data.saveRules("person", [
      { pattern: "to schwab two", transferAccountId: fresh },
    ])
    data.importTransactions("bank-sync:Test Bank", euros, [
      {
        importedId: "e1",
        date: "2026-11-26",
        amount: -87_000,
        payee: "Transfer to Schwab Two",
      },
    ])
    // The leg made at the day's rate (1.16): $1,009.20.
    expect(rows(fresh).map((t) => t.amount)).toEqual([100_920])
    // The bank's own rate gave $1,000.00.
    importSchwabFiles("person", fresh, {
      transactions: [
        HEADER,
        `"11/27/2026","Wire Funds Received","","WIRE","","","","$1,000.00"`,
      ].join("\n"),
    })
    expect(rows(fresh)).toHaveLength(1)
    const [leg] = rows(fresh)
    expect(leg).toMatchObject({
      amount: 100_000,
      importedPayee: "Deposit",
      transferAccountId: euros,
    })
    const out = rows(euros).find((t) => t.importedId === "e1")!
    expect(out).toMatchObject({ amount: -87_000, transferId: leg.id })
  })
})

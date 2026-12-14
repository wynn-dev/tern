// Schwab's Positions and Transactions CSV files, read from synthetic
// fixtures laid out as Schwab's own downloads are (title line, blank line,
// "Qty (Quantity)"-style headers, Positions Total and Transactions Total
// lines). Every holding, quantity and amount in them is made up.
import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import {
  parsePositions,
  parseTransactions,
  schwabDate,
} from "@/server/schwab/csv"
import { SCHWAB_ID_PREFIX, schwabFileKind } from "@/shared/schwab"

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/schwab/${name}`, import.meta.url), "utf8")
const positionsFile = fixture("positions.csv")
const transactionsFile = fixture("transactions.csv")
const HEADER = `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"`

describe("the positions file", () => {
  const read = parsePositions(positionsFile)

  test("is as of the date in its title line, worth its Positions Total", () => {
    expect(read.asOf).toBe("2026-11-30")
    expect(read.total).toEqual({ date: "2026-11-30", value: 2_100_025 })
  })

  test("one holding per position, with cost basis and gain, and cash as a cash holding", () => {
    expect(read.holdings).toEqual([
      {
        symbol: "VTI",
        name: "VANGUARD TOTAL STOCK MARKET ETF",
        assetClass: "etf",
        quantity: 40,
        price: 280.5,
        value: 1_122_000,
        costBasis: 900_000,
        unrealizedPnl: 222_000,
        currency: "USD",
        asOf: "2026-11-30",
      },
      expect.objectContaining({
        symbol: "AAPL",
        assetClass: "stock",
        quantity: 15,
        unrealizedPnl: -25_000,
      }),
      expect.objectContaining({
        symbol: "912797AB1",
        name: "US TREASURY BILL 03/26/27",
        assetClass: "bond",
        quantity: 5000,
        price: 99.1,
      }),
      {
        symbol: "USD",
        name: "Cash & Cash Investments",
        assetClass: "cash",
        quantity: 1375.25,
        price: 1,
        value: 137_525,
        costBasis: null,
        unrealizedPnl: null,
        currency: "USD",
        asOf: "2026-11-30",
      },
    ])
    const sum = read.holdings.reduce((s, h) => s + h.value, 0)
    expect(sum).toBe(read.total.value)
  })

  test("an account with nothing in it has no holdings and is worth zero", () => {
    const empty = [
      positionsFile.split("\n").slice(0, 3).join("\n"),
      `"Cash & Cash Investments","--","--","--","--","--","$0.00","$0.00","0%","--","--","--","--","--","Cash and Money Market",`,
      `"Positions Total","","--","--","--","--","$0.00","$0.00","0%","$0.00","$0.00","0%","--","--","--",`,
    ].join("\n")
    expect(parsePositions(empty)).toEqual({
      asOf: "2026-11-30",
      total: { date: "2026-11-30", value: 0 },
      holdings: [],
    })
  })

  test("older files' long column names, US dates and Account Total read the same", () => {
    const older = [
      `"Positions for account XXXX-9999 as of 09:41 PM ET, 11/30/2026"`,
      `"Symbol","Description","Quantity","Price","Market Value","Cost Basis","Gain/Loss $","Security Type"`,
      `"VTI","VANGUARD TOTAL STOCK MARKET ETF","40","$280.50","$11,220.00","$9,000.00","$2,220.00","ETFs & Closed End Funds"`,
      `"Cash & Cash Investments","--","--","--","$100.00","--","--","Cash and Money Market"`,
      `"Account Total","--","--","--","$11,320.00","--","--","--"`,
    ].join("\n")
    const old = parsePositions(older)
    expect(old.total).toEqual({ date: "2026-11-30", value: 1_132_000 })
    expect(old.holdings.map((h) => [h.symbol, h.assetClass, h.value])).toEqual([
      ["VTI", "etf", 1_122_000],
      ["USD", "cash", 10_000],
    ])
  })

  test("a missing column is named", () => {
    const noPrice = positionsFile.replace(`"Price",`, `"Last",`)
    expect(() => parsePositions(noPrice)).toThrow(
      `Schwab's positions file has no "Price" column`
    )
    const noValue = positionsFile.replace(`"Mkt Val (Market Value)"`, `"Value"`)
    expect(() => parsePositions(noValue)).toThrow(`no "Market Value" column`)
  })

  test("without the total line or the title's date it says so", () => {
    expect(() =>
      parsePositions(positionsFile.replace(/^"Positions Total".*$/m, ""))
    ).toThrow(/no "Positions Total" line/)
    expect(() =>
      parsePositions(positionsFile.replace(/, 2026\/11\/30/, ""))
    ).toThrow(/doesn't say which day it is from/)
  })

  test("a value it can't read names the line", () => {
    expect(() =>
      parsePositions(positionsFile.replace("$3,450.00", "lots"))
    ).toThrow(
      `On the line "AAPL, APPLE INC, 15" of Schwab's file: can't read the market value "lots"`
    )
  })

  test("the other file, or another CSV, isn't taken for one", () => {
    expect(() => parsePositions(transactionsFile)).toThrow(
      "This is Schwab's transactions file, not its positions file."
    )
    expect(() =>
      parsePositions("Date,Payee,Amount\n2026-01-01,Shop,-1")
    ).toThrow(
      `This isn't Schwab's positions file: florin found no header line with a Symbol column.`
    )
  })
})

describe("the transactions file", () => {
  const rows = parseTransactions(transactionsFile)
  const by = (payee: string) => rows.filter((r) => r.payee === payee)

  test("skips the title and total lines, oldest first", () => {
    expect(rows).toHaveLength(13)
    expect(rows[0].date).toBe("2026-09-30")
    expect(rows.at(-1)!.date).toBe("2026-11-25")
    expect(rows.every((r) => r.importedId.startsWith(SCHWAB_ID_PREFIX))).toBe(
      true
    )
  })

  test("trades read as IBKR's do: Bought/Sold, price, fee", () => {
    expect(by("Bought 10 VTI")).toEqual([
      expect.objectContaining({
        date: "2026-11-25",
        amount: -280_120,
        notes: "10 × US$280.12",
      }),
    ])
    expect(by("Sold 5 AAPL")).toEqual([
      expect.objectContaining({
        amount: 113_935,
        notes: "5 × US$228.00 · fee US$0.65",
      }),
    ])
    expect(by("Bought 0.0712 VTI")).toEqual([
      expect.objectContaining({
        amount: -1922,
        notes: "0.0712 × US$270.00 · dividend reinvested",
      }),
    ])
  })

  test("dividends, withholding tax, interest and fees", () => {
    expect(by("VTI dividend").map((r) => [r.date, r.amount])).toEqual([
      ["2026-10-01", 1922],
      // "11/18/2026 as of 11/17/2026": the first date.
      ["2026-11-18", 2840],
    ])
    expect(by("VTI withholding tax")).toEqual([
      expect.objectContaining({ amount: -426 }),
    ])
    expect(by("Interest").map((r) => r.amount)).toEqual([110, 110, 123])
    expect(by("Fees")).toEqual([
      expect.objectContaining({
        amount: -1500,
        notes: "Service Fee · WIRE FEE",
      }),
    ])
  })

  test("cash moved in or out is a Deposit or Withdrawal, without the description", () => {
    expect(by("Deposit")).toEqual([
      expect.objectContaining({
        date: "2026-11-20",
        amount: 500_000,
        notes: "MoneyLink Transfer",
      }),
    ])
    expect(by("Withdrawal")).toEqual([
      expect.objectContaining({ amount: -100_000, notes: "Wire Sent" }),
    ])
    expect(JSON.stringify(rows)).not.toContain("A HOLDER")
  })

  test("shares moved without money are 0, the shares in the notes", () => {
    expect(by("Journaled Shares AAPL")).toEqual([
      expect.objectContaining({ amount: 0, notes: "20 AAPL · APPLE INC" }),
    ])
  })

  test("identical rows get their own ids, and the same ids in an overlapping file", () => {
    const interest = rows.filter((r) => r.date === "2026-09-30")
    expect(interest).toHaveLength(2)
    expect(interest[0].importedId).not.toBe(interest[1].importedId)
    const lines = transactionsFile.trim().split("\n")
    // The last six rows and the total, without the title line.
    const overlap = [HEADER, ...lines.slice(-7)].join("\n")
    const again = parseTransactions(overlap)
    expect(again).toHaveLength(6)
    const ids = new Set(rows.map((r) => r.importedId))
    expect(again.every((r) => ids.has(r.importedId))).toBe(true)
  })

  test("a file with only the header (no title, no rows) has no rows", () => {
    expect(parseTransactions(HEADER + "\n")).toEqual([])
  })

  test("a missing column is named, and a date it can't read names the line", () => {
    expect(() =>
      parseTransactions(transactionsFile.replace(`,"Amount"`, `,"Total"`))
    ).toThrow(`Schwab's transactions file has no "Amount" column`)
    expect(() =>
      parseTransactions(transactionsFile.replace("11/25/2026", "yesterday"))
    ).toThrow(
      `On the line "yesterday, Buy, VTI" of Schwab's file: can't read the date "yesterday"`
    )
  })
})

test("dates: US, as of, and year first", () => {
  expect(schwabDate("12/16/2026")).toBe("2026-12-16")
  expect(schwabDate("12/16/2026 as of 12/15/2026")).toBe("2026-12-16")
  expect(schwabDate("2026/12/03")).toBe("2026-12-03")
  expect(schwabDate("13/40/2026")).toBeNull()
})

test("the two files are told apart by their first lines", () => {
  expect(schwabFileKind(positionsFile)).toBe("positions")
  expect(schwabFileKind(transactionsFile)).toBe("transactions")
  expect(schwabFileKind(HEADER)).toBe("transactions")
  expect(schwabFileKind("Date,Payee,Amount\n2026-01-01,Shop,-1")).toBeNull()
})

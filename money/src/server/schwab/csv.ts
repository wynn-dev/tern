// Reads Schwab's two CSV downloads into what florin stores for a brokerage
// account kept by hand: the Positions file (Accounts › Positions › Export)
// into holdings and the account's total on its "as of" date, and the
// Transactions file (Accounts › History › Export) into rows for
// importTransactions, read the way the IBKR connector reads IBKR's rows.
//
// Both files can open with a title line ("Positions for account … as of
// 09:32 AM ET, 2026/12/03") above the header; the positions file ends with
// a "Positions Total" line and the transactions file can end with a
// "Transactions Total" one. Newer files name columns twice, "Qty
// (Quantity)", "Mkt Val (Market Value)"; either name is read. Amounts look like "$1,234.56" or "-$12.34", a dash pair
// ("--") means no value, and a date may read "12/16/2026 as of 12/15/2026".
// Columns are found by their header names, so their order doesn't matter;
// a column florin needs that isn't there is named in the error. Schwab's
// files are in US dollars, and so is every amount read here.
import { createHash } from "node:crypto"
import { toMinor, toNumber } from "../ibkr/decimal"
import { CASH_MOVES, moneyText } from "../ibkr/flex"
import { parseCsv } from "../data/importing"
import { InvalidInput, checkDate } from "../data/validate"
import { SCHWAB_ID_PREFIX, schwabFileKind } from "@/shared/schwab"
import type { SchwabFileKind } from "@/shared/schwab"
import type {
  AccountValue,
  AssetClass,
  Holding,
  ImportRow,
} from "@/shared/types"

/** Schwab's files are in US dollars; amounts are read with two decimals. */
export const SCHWAB_CURRENCY = "USD"
const DIGITS = 2

export type SchwabPositions = {
  /** The file's "as of" date. */
  asOf: string
  /** The Positions Total line's market value on that date, in cents. */
  total: AccountValue
  holdings: Holding[]
}

export type SchwabRow = ImportRow & { importedId: string }

// ---------------------------------------------------------------- columns

/** A column: the name the error uses and the header names Schwab gives it. */
type Column = { name: string; aliases: string[] }

const col = (name: string, ...aliases: string[]): Column => ({
  name,
  aliases: [name, ...aliases].map(norm),
})

function norm(header: string): string {
  return header.replace(/\s+/g, " ").trim().toLowerCase()
}

/**
 * The names one header answers to. Schwab's newer files write a short name
 * with the long one after it, "Mkt Val (Market Value)", so each half counts.
 */
function headerNames(header: string): string[] {
  const h = norm(header)
  const m = /^(.*?)\s*\((.*)\)$/.exec(h)
  return m ? [h, m[1], m[2]] : [h]
}

type Columns<TKey extends string> = Record<TKey, number>

/**
 * Finds the header row (the first that has every `key` column) and maps
 * each column to its index; -1 for an optional column the file lacks.
 */
function findColumns<TRequired extends string, TOptional extends string>(
  rows: string[][],
  file: string,
  key: Column[],
  required: Record<TRequired, Column>,
  optional: Record<TOptional, Column>
): { at: number; columns: Columns<TRequired | TOptional> } {
  const index = (header: string[], column: Column) =>
    header.findIndex((h) =>
      headerNames(h).some((n) => column.aliases.includes(n))
    )
  const at = rows
    .slice(0, 20)
    .findIndex((r) => key.every((c) => index(r, c) >= 0))
  if (at < 0)
    throw new InvalidInput(
      `This isn't Schwab's ${file} file: florin found no header line with ${key.map((c) => `a ${c.name} column`).join(" and ")}.`
    )
  const header = rows[at]
  const columns = {} as Columns<TRequired | TOptional>
  for (const [k, c] of Object.entries(required) as [TRequired, Column][]) {
    const i = index(header, c)
    if (i < 0)
      throw new InvalidInput(
        `Schwab's ${file} file has no "${c.name}" column. Download it again from Schwab without removing columns.`
      )
    columns[k] = i
  }
  for (const [k, c] of Object.entries(optional) as [TOptional, Column][])
    columns[k] = index(header, c)
  return { at, columns }
}

// ---------------------------------------------------------------- values

/** Schwab's ways of saying "no value". */
function blank(value: string | undefined): boolean {
  const v = (value ?? "").trim()
  return v === "" || v === "--" || v === "-" || /^n\/?a$/i.test(v)
}

/** "$1,234.56", "-$12.34", "($12.34)", "1,000" → a plain decimal string; null when blank. */
function decimal(value: string | undefined, what: string): string | null {
  if (blank(value)) return null
  let v = value!.trim().replace(/[$,\s]/g, "")
  let negative = false
  if (/^\(.*\)$/.test(v)) ((negative = true), (v = v.slice(1, -1)))
  if (v.startsWith("-")) ((negative = !negative), (v = v.slice(1)))
  else if (v.startsWith("+")) v = v.slice(1)
  if (!/^(\d+\.?\d*|\.\d+)$/.test(v))
    throw new InvalidInput(`can't read the ${what} "${value!.trim()}"`)
  return (negative ? "-" : "") + v
}

function cents(value: string | undefined, what: string): number | null {
  const d = decimal(value, what)
  return d === null ? null : toMinor(d, DIGITS, what)
}

function number(value: string | undefined, what: string): number | null {
  const d = decimal(value, what)
  return d === null ? null : toNumber(d, what)
}

/** "12/16/2026", "12/16/2026 as of 12/15/2026" or "2026/12/16" → "2026-12-16" (the first date). */
export function schwabDate(value: string): string | null {
  const v = value.trim()
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(v)
  if (m) return isoDate(m[3], m[1], m[2])
  m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b/.exec(v)
  if (m) return isoDate(m[1], m[2], m[3])
  return null
}

function isoDate(y: string, m: string, d: string): string | null {
  const date = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`
  try {
    return checkDate(date)
  } catch {
    return null
  }
}

/** The last date in a title line ("… as of 10:02 AM ET, 12/02/2026"). */
function titleDate(line: string): string | null {
  const found = [
    ...line.matchAll(
      /\b(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})\b/g
    ),
  ]
  for (const m of found.reverse()) {
    const date = schwabDate(m[1])
    if (date) return date
  }
  return null
}

/** Names the line an error is on by its first cells: "the line "11/25/2026, Buy, VTI"". */
function rowError(error: unknown, cells: string[]): never {
  if (error instanceof InvalidInput) {
    const start = cells
      .map((c) => c.trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(", ")
    error.message = `On the line "${start}" of Schwab's file: ${error.message}`
  }
  throw error
}

/** Reads a file's rows, refusing the other of Schwab's two files by name. */
function readRows(text: string, file: SchwabFileKind): string[][] {
  const other = schwabFileKind(text)
  if (other && other !== file)
    throw new InvalidInput(
      `This is Schwab's ${other} file, not its ${file} file.`
    )
  const rows = parseCsv(text.replace(/^\uFEFF/, ""))
  if (!rows.length) throw new InvalidInput(`Schwab's ${file} file is empty.`)
  return rows
}

// ---------------------------------------------------------------- positions

const POSITIONS = {
  symbol: col("Symbol"),
  quantity: col("Quantity", "Qty", "Shares"),
  price: col("Price"),
  value: col("Market Value", "Mkt Val"),
}

const POSITIONS_OPTIONAL = {
  description: col("Description", "Name"),
  costBasis: col("Cost Basis"),
  gain: col("Gain/Loss $", "Gain $", "Gain/Loss ($)", "Unrealized Gain/Loss $"),
  type: col("Asset Type", "Security Type"),
}

/** Schwab's Asset Type ("Equity", "ETFs & Closed End Funds", "Fixed Income", …) as florin's class. */
function assetClass(type: string): AssetClass {
  const t = type.toLowerCase()
  if (/cash|money market/.test(t)) return "cash"
  if (/etf|exchange.traded|closed end/.test(t)) return "etf"
  if (/fixed income|bond|treasur|\bcds?\b|certificate/.test(t)) return "bond"
  if (/equit|stock/.test(t)) return "stock"
  return "other"
}

/**
 * Reads Schwab's Positions CSV: one holding per position, the cash line as
 * a cash holding (as IBKR's cash is), every holding as of the date in the
 * title line ("… as of 09:32 AM ET, 2026/12/03"), and the Positions Total
 * line as the account's value that day.
 */
export function parsePositions(text: string): SchwabPositions {
  const rows = readRows(text, "positions")
  const { at, columns: c } = findColumns(
    rows,
    "positions",
    [POSITIONS.symbol],
    POSITIONS,
    POSITIONS_OPTIONAL
  )
  const asOf = rows
    .slice(0, at)
    .map((r) => titleDate(r.join(" ")))
    .find(Boolean)
  if (!asOf)
    throw new InvalidInput(
      `Schwab's positions file doesn't say which day it is from: its first line should end "as of" a date. Download it again from Schwab without editing it.`
    )

  let total: number | null = null
  const holdings: Holding[] = []
  const used = new Map<string, number>()
  rows.slice(at + 1).forEach((cells) => {
    try {
      const first = (cells[c.symbol] ?? cells[0] ?? "").trim()
      const label = first.toLowerCase()
      if (/^((positions|account) )?total$/.test(label)) {
        total = cents(cells[c.value], "positions total")
        return
      }
      // A group's own line or subtotal ("Equities", "Equities Total") has
      // nothing in the value columns.
      if (/\btotal$/.test(label) || blank(cells[c.value])) return
      const cash = /^cash\b/.test(label)
      const value = cents(cells[c.value], "market value") ?? 0
      // No cash is no holding, as with IBKR's cash.
      if (cash && value === 0) return
      let symbol = cash ? SCHWAB_CURRENCY : first
      const n = (used.get(symbol) ?? 0) + 1
      used.set(symbol, n)
      if (n > 1) symbol = `${symbol} (${n})`
      const description =
        c.description >= 0 && !blank(cells[c.description])
          ? cells[c.description].trim()
          : ""
      holdings.push({
        symbol,
        name: cash ? first : description || first,
        assetClass: cash
          ? "cash"
          : assetClass(c.type >= 0 ? (cells[c.type] ?? "") : ""),
        quantity: cash
          ? value / 10 ** DIGITS
          : (number(cells[c.quantity], "quantity") ?? 0),
        price: cash ? 1 : (number(cells[c.price], "price") ?? 0),
        value,
        costBasis: cash
          ? null
          : c.costBasis >= 0
            ? cents(cells[c.costBasis], "cost basis")
            : null,
        unrealizedPnl: cash
          ? null
          : c.gain >= 0
            ? cents(cells[c.gain], "gain/loss")
            : null,
        currency: SCHWAB_CURRENCY,
        asOf,
      })
    } catch (error) {
      rowError(error, cells)
    }
  })
  if (total === null)
    throw new InvalidInput(
      `Schwab's positions file has no "Positions Total" line, so florin can't tell what the account is worth. Download it again from Schwab without editing it.`
    )
  return { asOf, total: { date: asOf, value: total }, holdings }
}

// ---------------------------------------------------------------- transactions

const TRANSACTIONS = {
  date: col("Date"),
  action: col("Action"),
  symbol: col("Symbol"),
  quantity: col("Quantity", "Qty"),
  amount: col("Amount"),
}

const TRANSACTIONS_OPTIONAL = {
  description: col("Description"),
  price: col("Price"),
  fees: col("Fees & Comm", "Fees & Commissions", "Fees"),
}

/** The actions that move cash in or out of the account (not shares). */
const CASH_MOVE =
  /moneylink|wire|funds|journal(?!ed shares)|bank transfer|internal transfer|deposit|withdraw|check/

/**
 * Reads Schwab's Transactions CSV into rows for importTransactions, newest
 * last, skipping the title and "Transactions Total" lines. Each row's
 * importedId is "schwab:" and a hash of its cells, with a counter for
 * identical rows, so importing an overlapping date range again adds nothing.
 */
export function parseTransactions(text: string): SchwabRow[] {
  const rows = readRows(text, "transactions")
  const { at, columns: c } = findColumns(
    rows,
    "transactions",
    [TRANSACTIONS.date, TRANSACTIONS.action],
    TRANSACTIONS,
    TRANSACTIONS_OPTIONAL
  )
  const cell = (cells: string[], i: number) =>
    i >= 0 ? (cells[i] ?? "").trim() : ""
  const seen = new Map<string, number>()
  const out: SchwabRow[] = []
  rows.slice(at + 1).forEach((cells) => {
    const dateText = cell(cells, c.date)
    if (/^transactions total/i.test(dateText) || /^total\b/i.test(dateText))
      return
    try {
      const date = schwabDate(dateText)
      if (!date) throw new InvalidInput(`can't read the date "${dateText}"`)
      const fields = {
        date: dateText,
        action: cell(cells, c.action),
        symbol: cell(cells, c.symbol),
        description: cell(cells, c.description),
        quantity: cell(cells, c.quantity),
        price: cell(cells, c.price),
        fees: cell(cells, c.fees),
        amount: cell(cells, c.amount),
      }
      const key = Object.values(fields).join("\u001f")
      const n = (seen.get(key) ?? 0) + 1
      seen.set(key, n)
      out.push({
        importedId:
          SCHWAB_ID_PREFIX +
          createHash("sha256")
            .update(`${key}\u001f${n}`)
            .digest("hex")
            .slice(0, 24),
        date,
        ...readAction(fields),
      })
    } catch (error) {
      rowError(error, cells)
    }
  })
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** A Schwab action as florin's broker rows read (see ibkr/flex.ts). */
function readAction(f: {
  action: string
  symbol: string
  description: string
  quantity: string
  price: string
  fees: string
  amount: string
}): Pick<ImportRow, "amount" | "payee" | "notes"> {
  const action = f.action.toLowerCase()
  const symbol = f.symbol
  const amount = cents(f.amount, "amount") ?? 0
  const quantity = number(f.quantity, "quantity")
  const shares = quantity === null ? "" : String(Math.abs(quantity))
  const fee = decimal(f.fees, "fees")
  const feeText =
    fee !== null && toMinor(fee, DIGITS) !== 0
      ? `fee ${moneyText(fee.replace(/^-/, ""), SCHWAB_CURRENCY)}`
      : ""
  const join = (...parts: string[]) => parts.filter(Boolean).join(" · ")

  // Shares that arrive or leave without money: a journal of shares, a
  // stock plan deposit, a split. The shares are in the notes.
  if (amount === 0 && quantity && !/^(buy|sell)\b/.test(action))
    return {
      amount: 0,
      payee: `${f.action} ${symbol}`.trim(),
      notes: join(
        `${quantity < 0 ? "−" : ""}${shares} ${symbol}`.trim(),
        f.description
      ),
    }
  if (/^(buy|sell)\b/.test(action) || action === "reinvest shares") {
    const sold = action.startsWith("sell")
    const price = decimal(f.price, "price")
    return {
      amount,
      payee: `${sold ? "Sold" : "Bought"} ${shares} ${symbol}`
        .replace(/\s+/g, " ")
        .trim(),
      notes: join(
        price === null
          ? ""
          : `${shares} × ${moneyText(price, SCHWAB_CURRENCY)}`,
        feeText,
        action === "reinvest shares" ? "dividend reinvested" : ""
      ),
    }
  }
  if (/nra|withholding|foreign tax/.test(action))
    return {
      amount,
      payee: `${symbol} withholding tax`.trim(),
      notes: f.description,
    }
  if (/cap(ital)? gain/.test(action))
    return {
      amount,
      payee: `${symbol} capital gain`.trim(),
      notes: f.description,
    }
  if (/div/.test(action))
    return { amount, payee: `${symbol} dividend`.trim(), notes: f.description }
  if (/bond interest/.test(action))
    return { amount, payee: "Bond interest", notes: f.description }
  if (/interest/.test(action))
    return { amount, payee: "Interest", notes: f.description }
  if (/fee|charge/.test(action))
    return { amount, payee: "Fees", notes: join(f.action, f.description) }
  // Cash in or out: the only rows a transfer can link to. Their
  // description can name the holder or the bank account, so it isn't kept.
  if (CASH_MOVE.test(action) && amount !== 0)
    return {
      amount,
      payee: amount > 0 ? CASH_MOVES.in : CASH_MOVES.out,
      notes: f.action,
    }
  return {
    amount,
    payee: f.action || "Schwab",
    notes: join(symbol, f.description),
  }
}

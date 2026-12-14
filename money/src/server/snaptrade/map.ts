// SnapTrade's answers as florin stores a brokerage account: positions and
// cash as holdings, the net value as the day's value, and transactions as
// rows for importTransactions, read the way the IBKR connector and the
// Schwab file importer read theirs ("Bought 10 VTI", "VTI dividend",
// "VTI withholding tax", "Interest", "Fees", and Deposit / Withdrawal for
// cash in and out, the only rows a transfer links to). Money is converted
// to the account's currency at the ECB rate of the day when SnapTrade
// reports it in another one.
import { createHash } from "node:crypto"
import { minorDigits, rateOn } from "../data/fx"
import { mulToMinor, toMinor, toNumber } from "../ibkr/decimal"
import { CASH_MOVES, moneyText } from "../ibkr/flex"
import type { Dec, RawActivity, RawBalances, RawPositions } from "./client"
import type {
  AccountValue,
  AssetClass,
  Holding,
  ImportRow,
} from "@/shared/types"

export const SNAPTRADE_ID_PREFIX = "snaptrade:"

export type SnapTradeRow = ImportRow & { importedId: string }

/** A decimal string from SnapTrade's string or number; null when absent. */
function dec(value: Dec): string | null {
  if (value === null || value === undefined || value === "") return null
  if (typeof value === "number")
    return Number.isFinite(value) ? value.toFixed(10) : null
  return value.trim()
}

/** A currency code florin can use, else the account's. */
function iso(code: string | null | undefined, currency: string): string {
  return code && /^[A-Z]{3}$/.test(code) ? code : currency
}

/** The date part of SnapTrade's ISO timestamp, or today's. */
function day(stamp: string | null | undefined, today: string): string {
  return stamp && /^\d{4}-\d\d-\d\d/.test(stamp) ? stamp.slice(0, 10) : today
}

/** Minor units of `currency` for an amount in `from`; ECB-converted when they differ, unconverted when no rate is known. */
function toAccount(
  amount: string,
  from: string | null | undefined,
  currency: string,
  date: string
): number {
  const digits = minorDigits(currency)
  if (!from || from === currency) return toMinor(amount, digits)
  const a = rateOn(from, date)
  const b = rateOn(currency, date)
  if (!a || !b) return toMinor(amount, digits)
  return mulToMinor(amount, (b / a).toFixed(10), digits)
}

const ASSET_CLASS: Record<string, AssetClass> = {
  stock: "stock",
  adr: "stock",
  preferred_stock: "stock",
  etf: "etf",
  cef: "etf",
  bond: "bond",
}

/**
 * Holdings from SnapTrade's positions and balances: each position, and the
 * cash in each currency as a cash holding (as IBKR's cash is). Positions
 * SnapTrade counts in the cash already (a sweep fund) and cash positions
 * are left to the cash line, so nothing shows twice.
 */
export function readHoldings(
  positions: RawPositions,
  balances: RawBalances,
  currency: string,
  today: string
): Holding[] {
  const asOf = day(positions.data_freshness?.as_of, today)
  const out: Holding[] = []
  for (const p of positions.results ?? []) {
    const i = p.instrument ?? {}
    if (p.cash_equivalent || i.kind === "cash") continue
    const units = dec(p.units)
    const price = dec(p.price)
    if (!units || !i.symbol) continue
    const own = iso(p.currency ?? i.currency, currency)
    const multiplier = dec(i.multiplier) ?? "1"
    const each = (per: string | null) =>
      per === null
        ? null
        : toAccount(
            (toNumber(units) * toNumber(per) * toNumber(multiplier)).toFixed(6),
            own,
            currency,
            asOf
          )
    const value = each(price) ?? 0
    const costBasis = each(dec(p.cost_basis))
    out.push({
      symbol: i.symbol,
      name: i.description?.trim() || i.symbol,
      assetClass: ASSET_CLASS[i.kind ?? ""] ?? "other",
      quantity: toNumber(units),
      price: price === null ? 0 : toNumber(price),
      value,
      costBasis,
      unrealizedPnl: costBasis === null ? null : value - costBasis,
      currency: own,
      asOf,
    })
  }
  const cashAsOf = day(balances.data_freshness?.as_of, today)
  for (const c of balances.cash ?? []) {
    const amount = dec(c.amount)
    if (
      !/^[A-Z]{3}$/.test(c.currency) ||
      !amount ||
      toMinor(amount, minorDigits(c.currency)) === 0
    )
      continue
    out.push({
      symbol: c.currency,
      name: "Cash",
      assetClass: "cash",
      quantity: toNumber(amount),
      price: 1,
      value: toAccount(amount, c.currency, currency, cashAsOf),
      costBasis: null,
      unrealizedPnl: null,
      currency: c.currency,
      asOf: cashAsOf,
    })
  }
  return out
}

/** The account's value on the day SnapTrade fetched it; null when SnapTrade doesn't know it. */
export function readValue(
  balances: RawBalances,
  currency: string,
  today: string
): AccountValue | null {
  const amount = dec(balances.net_value?.amount)
  if (amount === null) return null
  const date = day(balances.data_freshness?.as_of, today)
  return {
    date,
    value: toAccount(amount, balances.net_value?.currency, currency, date),
  }
}

/** "EXTERNAL_ASSET_TRANSFER_IN" → "External asset transfer in". */
function words(type: string): string {
  const t = type.replace(/_/g, " ").toLowerCase().trim()
  return t ? t[0].toUpperCase() + t.slice(1) : ""
}

/**
 * SnapTrade's transactions as rows, oldest first. Each row's importedId is
 * "snaptrade:" and SnapTrade's transaction id, or a hash of the row when it
 * has none (with a counter for identical rows).
 */
export function readTransactions(
  activities: RawActivity[],
  currency: string
): SnapTradeRow[] {
  const seen = new Map<string, number>()
  const out: SnapTradeRow[] = []
  for (const a of activities) {
    if (!a.date) continue
    const date = a.date.slice(0, 10)
    let id = a.transaction_id?.trim()
    if (!id) {
      const key = [a.type, a.date, a.amount, a.units, a.instrument?.symbol]
        .map((v) => String(v ?? ""))
        .concat(a.description ?? "")
        .join("\u001f")
      const n = (seen.get(key) ?? 0) + 1
      seen.set(key, n)
      id = createHash("sha256")
        .update(`${key}\u001f${n}`)
        .digest("hex")
        .slice(0, 24)
    }
    out.push({
      importedId: SNAPTRADE_ID_PREFIX + id,
      date,
      ...readActivity(a, currency, date),
    })
  }
  return out.sort((x, y) => x.date.localeCompare(y.date))
}

function readActivity(
  a: RawActivity,
  currency: string,
  date: string
): Pick<ImportRow, "amount" | "payee" | "notes"> {
  const type = (a.type ?? "").toUpperCase()
  const symbol = a.instrument?.symbol ?? ""
  const description = (a.description ?? "").trim()
  const pricedIn = iso(a.priced_in?.code, currency)
  const amount = toAccount(dec(a.amount) ?? "0", pricedIn, currency, date)
  const units = dec(a.units)
  const quantity = units === null ? 0 : toNumber(units)
  const shares = String(Math.abs(quantity))
  const join = (...parts: string[]) => parts.filter(Boolean).join(" · ")
  const fee = dec(a.fee)
  const feeText =
    fee !== null && toMinor(fee, minorDigits(pricedIn)) !== 0
      ? `fee ${moneyText(fee.replace(/^-/, ""), pricedIn)}`
      : ""

  if (/^(BUY|SELL)/.test(type) || type === "REI") {
    const sold = type.startsWith("SELL")
    const price = dec(a.price)
    return {
      amount,
      payee: `${sold ? "Sold" : "Bought"} ${shares} ${symbol}`.trim(),
      notes: join(
        price === null ? "" : `${shares} × ${moneyText(price, pricedIn)}`,
        feeText,
        type === "REI" ? "dividend reinvested" : ""
      ),
    }
  }
  // Shares that arrive or leave without money: a stock dividend, a split,
  // a transfer of shares. The shares are in the notes.
  if (amount === 0 && quantity)
    return {
      amount: 0,
      payee: `${words(type) || "Shares"} ${symbol}`.trim(),
      notes: join(
        `${quantity < 0 ? "−" : ""}${shares} ${symbol}`.trim(),
        description
      ),
    }
  if (type === "DIVIDEND" || type === "SUBSTITUTE_DIVIDEND")
    return { amount, payee: `${symbol} dividend`.trim(), notes: description }
  if (type.startsWith("CAPITAL_GAINS"))
    return {
      amount,
      payee: `${symbol} capital gain`.trim(),
      notes: description,
    }
  if (type === "TAX")
    return {
      amount,
      payee:
        symbol || /withh|nra|foreign/i.test(description)
          ? `${symbol} withholding tax`.trim()
          : "Tax",
      notes: description,
    }
  if (type === "INTEREST")
    return {
      amount,
      payee: a.instrument?.kind === "bond" ? "Bond interest" : "Interest",
      notes: description,
    }
  if (type === "FEE") return { amount, payee: "Fees", notes: description }
  // Cash in or out: the only rows a transfer can link to. Their
  // description can name the holder or the bank account, so it isn't kept.
  if (
    amount !== 0 &&
    (type === "CONTRIBUTION" ||
      type === "DEPOSIT" ||
      type === "WITHDRAWAL" ||
      (type === "TRANSFER" && (!symbol || a.instrument?.kind === "cash")))
  )
    return {
      amount,
      payee: amount > 0 ? CASH_MOVES.in : CASH_MOVES.out,
      notes: words(type),
    }
  return {
    amount,
    payee: description || words(type) || "SnapTrade",
    notes: join(symbol, description ? words(type) : ""),
  }
}

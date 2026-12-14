import type { Account, AccountValue, Holding } from "@/shared/types"
import type { SnapTradeStatus } from "@/shared/snaptrade"
import { addDays, addMonths, lastDay, monthOf, today } from "@/lib/format"

export const RANGES = ["1M", "3M", "YTD", "1Y", "All"] as const
export type Range = (typeof RANGES)[number]

/** Never turn a list of unknown balances into a zero balance. */
export function position(
  accounts: Pick<Account, "budgetBalance" | "closed">[]
) {
  let value: number | null = null
  let missing = 0
  for (const a of accounts) {
    if (a.closed) continue
    if (a.budgetBalance === null) missing++
    else value = (value ?? 0) + a.budgetBalance
  }
  return { value, missing }
}

/** Compare only observations in the window, not a balance carried from months before it. */
export function inRange(points: AccountValue[], range: Range, now = today()) {
  if (range === "All") return points
  let start = `${now.slice(0, 4)}-01-01`
  if (range !== "YTD") {
    const month = addMonths(
      monthOf(now),
      -{ "1M": 1, "3M": 3, "1Y": 12 }[range]
    )
    const date = `${month}-${now.slice(-2)}`
    start = date > lastDay(month) ? lastDay(month) : date
  }
  return points.filter((p) => p.date >= start && p.date <= now)
}

/** Points are closing balances. Entries on the opening date are already included. */
export function movement(first: AccountValue, last: AccountValue) {
  if (first.date >= last.date) return null
  const change = last.value - first.value
  return {
    change,
    share: first.value > 0 ? change / first.value : null,
    entries: { from: addDays(first.date, 1), to: last.date },
  }
}

/** Weights refer to reported holdings, not NAV (different dates or adjustments). */
export function allocation(rows: Holding[]) {
  const total = rows.reduce((sum, h) => sum + h.value, 0)
  const dates = new Set(rows.map((h) => h.asOf))
  const comparable = dates.size === 1 && total > 0
  return {
    total,
    asOf: dates.size === 1 ? rows[0].asOf : null,
    weight: (h: Holding) => (comparable ? h.value / total : null),
  }
}

/** One linked account's missing sync time must not inherit another's success. */
export function snaptradeAccountState(
  status: SnapTradeStatus | undefined,
  accountId: number
) {
  const linked = status?.accounts.find((a) => a.id === accountId)
  const anyAccountError = status?.accounts.some((a) => a.lastError)
  return {
    lastSyncAt: linked?.lastSyncAt ?? null,
    lastError:
      linked?.lastError ??
      (anyAccountError ? null : (status?.lastError ?? null)),
  }
}

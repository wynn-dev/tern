import type { ReportBase, SpendingReport } from "@/shared/reports"
import {
  addMonths,
  firstDay,
  formatDate,
  formatMonth,
  lastDay,
} from "@/lib/format"

type Period = Pick<ReportBase, "from" | "to">

export function dates({ from, to }: Period) {
  if (from === to) return formatDate(from)
  const start = formatDate(from)
  const end = formatDate(to)
  // Collapse a repeated month only for day-first dates with identical suffixes.
  const firstDayNumber = start.match(/^(\d+) /)?.[1]
  if (
    firstDayNumber &&
    start.slice(firstDayNumber.length) === end.replace(/^\d+/, "")
  )
    return `${firstDayNumber}–${end}`
  return `${start} – ${end}`
}

/** Drill into only the days included by the report, never the rest of a month. */
export function monthPeriod(range: Period, month: string) {
  const from = firstDay(month)
  const to = lastDay(month)
  const period = {
    from: from < range.from ? range.from : from,
    to: to > range.to ? range.to : to,
  }
  const full = from === period.from && to === period.to
  return { ...period, full, label: full ? formatMonth(month) : dates(period) }
}

/** Whole months compare to whole months. For a fragment, require the same
 * dates in the preceding month and history covering the entire comparison. */
export function previousPeriod(report: ReportBase, month: string) {
  const current = monthPeriod(report, month)
  const before = addMonths(month, -1)
  const from = `${before}-${current.from.slice(-2)}`
  const to = current.full
    ? lastDay(before)
    : `${before}-${current.to.slice(-2)}`
  if (!report.dataFrom || report.dataFrom > from || to > lastDay(before))
    return null
  return {
    from,
    to,
    label: current.full ? formatMonth(before) : dates({ from, to }),
  }
}

/** Spending uses the server's month-shifted window. Don't compare against
 * missing history or a partial window shortened by month-end clamping. */
export function spendingComparison(report: SpendingReport) {
  const { from, to, previousFrom, previousTo, dataFrom } = report
  if (
    !dataFrom ||
    dataFrom > previousFrom ||
    from.slice(-2) !== previousFrom.slice(-2) ||
    to.slice(-2) !== previousTo.slice(-2)
  )
    return null
  return { from: previousFrom, to: previousTo }
}

/** A missing conversion is not a zero balance or zero movement. */
export function completeTotal(values: (number | null)[]) {
  let total = 0
  for (const value of values) {
    if (value === null) return null
    total += value
  }
  return total
}

export function entrySearch(
  scope: "spending" | "income" | "cash",
  { from, to }: Period,
  accountIds?: number[],
  categoryId?: number | number[] | null
) {
  return {
    scope,
    from,
    to,
    accountIds,
    ...(categoryId === null
      ? { uncategorized: true as const }
      : categoryId === undefined
        ? {}
        : {
            categoryIds: Array.isArray(categoryId) ? categoryId : [categoryId],
          }),
  }
}

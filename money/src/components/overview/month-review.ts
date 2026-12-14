import type {
  NetWorthAccount,
  SpendingByDay,
  SpendingReport,
} from "@/shared/reports"
import type { Account, BudgetMonth } from "@/shared/types"
import {
  addDays,
  firstDay,
  lastDay,
  formatQuantity,
  formatMonthShort,
} from "@/lib/format"

// The server's last point is today in the configured time zone. Ignore a
// bookmark from a previous month rather than mapping it to the same day here.
export function period({ current }: SpendingByDay, through?: string) {
  const from = firstDay(current.month)
  const end = addDays(from, current.days.length - 1)
  const to = through && through >= from && through <= end ? through : end
  return { from, to }
}

export function dateline(
  { current, previous }: SpendingByDay,
  day: number,
  dataFrom?: string | null
) {
  const days =
    day === 1
      ? formatQuantity(1)
      : `${formatQuantity(1)}–${formatQuantity(day)}`
  const label = (month: string) => `${days} ${formatMonthShort(month)}`
  return dataFrom &&
    dataFrom <= firstDay(previous.month) &&
    day <= previous.days.length
    ? `${label(current.month)} · compared with ${label(previous.month)}`
    : label(current.month)
}

// Spending's comparison clamps March 30 to February 28. Here the two
// windows must have the *same number of days*, even at the end of a month.
export function canCompare(report: SpendingReport) {
  return (
    !!report.dataFrom &&
    report.dataFrom <= report.previousFrom &&
    report.to.slice(8) === report.previousTo.slice(8)
  )
}

export function drivers(report: SpendingReport) {
  const compare = canCompare(report)
  return report.groups
    .flatMap((group) => group.categories)
    .map((row) => ({
      ...row,
      change: compare ? row.amount - row.previous : row.amount,
    }))
    .filter((row) => row.categoryId !== null && row.change !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, 3)
}

export function entries(from: string, to: string, categoryId?: number) {
  return {
    scope: "spending" as const,
    from,
    to,
    categoryIds: categoryId ? [categoryId] : undefined,
  }
}

// The full calendar month, not the chart selection. A goal excludes selected
// categories; category activity includes assigned off-budget transfers.
export function planProgress({
  month,
  goal,
  activity,
  budgeted,
}: Pick<BudgetMonth, "month" | "goal" | "activity" | "budgeted">) {
  return {
    used: goal?.spent ?? (-activity || 0),
    target: goal?.amount ?? budgeted,
    search: {
      scope: goal ? ("goal" as const) : ("budget" as const),
      from: firstDay(month),
      to: lastDay(month),
    },
  }
}

// Use converted closing balances from the wealth report, not native account
// balances. A loan or card in credit is an asset but not cash. All negative
// balances contribute to liabilities, even overdrafts in a cash account.
export function composition(
  rows: Pick<NetWorthAccount, "id" | "end">[],
  accounts: Pick<Account, "id" | "type">[]
) {
  const types = new Map(accounts.map((a) => [a.id, a.type]))
  let cash = 0,
    investments = 0,
    owed = 0,
    other = 0
  for (const { id, end } of rows) {
    if (end === null) return []
    const type = types.get(id)
    if (end < 0) owed -= end
    else if (type === "investment") investments += end
    else if (type === "checking" || type === "savings" || type === "cash")
      cash += end
    else other += end
  }
  return [
    { label: "Cash", value: cash },
    { label: "Investments", value: investments },
    ...(other ? [{ label: "Other", value: other }] : []),
    { label: "Owed", value: owed },
  ]
}

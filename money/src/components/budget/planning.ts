import type { BudgetCategory, BudgetMonth } from "@/shared/types"
import { firstDay, formatAmountInput, lastDay, parseAmount } from "@/lib/format"

export type BudgetSearch = {
  categoryId?: number
  over?: boolean
  hidden?: boolean
}

export function budgetSearch(raw: Record<string, unknown>): BudgetSearch {
  const id = Number(raw.categoryId)
  return {
    categoryId: Number.isSafeInteger(id) && id > 0 ? id : undefined,
    over: raw.over === true || undefined,
    hidden: raw.hidden === true || undefined,
  }
}

// Envelope activity includes the on-budget side of categorized transfers;
// goal spending excludes transfers but includes uncategorized expenses.
export function entries(month: string, categoryId?: number | number[]) {
  return {
    from: firstDay(month),
    to: lastDay(month),
    ...(categoryId === undefined
      ? { scope: "goal" as const }
      : {
          scope: "budget" as const,
          categoryIds: Array.isArray(categoryId) ? categoryId : [categoryId],
        }),
  }
}

type Balance = Pick<BudgetCategory, "available" | "budgeted" | "activity">

export function carry(row: Balance) {
  return row.available - row.budgeted - row.activity
}

export function shortfalls(month: BudgetMonth) {
  return month.groups
    .flatMap((g) => g.categories)
    .filter((c) => c.available < 0)
    .sort((a, b) => a.available - b.available)
}

// Moving carryover out can give a category a negative assignment. The
// transaction formatter and parser are unsigned; preserve the sign here.
export function planText(amount: number, currency: string) {
  return (amount < 0 ? "-" : "") + formatAmountInput(amount, currency)
}

export function readPlan(text: string, currency: string) {
  const clean = text.trim()
  if (!clean) return 0
  const negative = /^[-−]/.test(clean)
  const amount = parseAmount(negative ? clean.slice(1) : clean, currency)
  return negative && amount !== null ? -amount : amount
}

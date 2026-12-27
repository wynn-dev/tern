// The Transactions filters: what /transactions keeps in its URL and what the
// table asks the API for. Dates are ISO ("2026-11-12").
import {
  addMonths,
  currentMonth,
  firstDay,
  formatDate,
  lastDay,
} from "@/lib/format"
import type { TransactionFilter, TransactionScope } from "@/shared/types"

export const scopes = {
  spending: "Spending",
  income: "Income",
  goal: "Goal spending",
  budget: "Budget activity",
  cash: "Net cash flow",
} as const satisfies Record<TransactionScope, string>

export type TransactionSearch = {
  /** The entry beside the list, whether or not the filters list it; "new" for one being added. */
  open?: number | "new"
  scope?: TransactionScope
  accountIds?: number[]
  search?: string
  accountId?: number
  payeeId?: number
  categoryIds?: number[]
  from?: string
  to?: string
  uncategorized?: boolean
  /** An Activity entry: only the transactions it added or changed. */
  change?: number
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function positiveInt(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

function positiveIds(value: unknown) {
  const ids = Array.isArray(value)
    ? value
    : typeof value === "string" || typeof value === "number"
      ? String(value).split(",")
      : []
  const valid = [
    ...new Set(ids.map(positiveInt).filter((n) => n !== undefined)),
  ]
  return valid.length ? valid : undefined
}

export const openEntry = (raw: unknown) =>
  raw === "new"
    ? raw
    : typeof raw === "number" || typeof raw === "string"
      ? positiveInt(raw)
      : undefined

/** Reads /transactions' search params, dropping anything malformed. */
export function validateTransactionSearch(
  raw: Record<string, unknown>
): TransactionSearch {
  const accountId = positiveInt(raw.accountId)
  const accountIds = accountId ? undefined : positiveIds(raw.accountIds)
  const date = (v: unknown) =>
    typeof v === "string" && ISO_DATE.test(v) ? v : undefined
  return {
    // A search for an amount ("42.10") can arrive parsed as a number.
    search:
      typeof raw.search === "number"
        ? String(raw.search)
        : typeof raw.search === "string" && raw.search.trim()
          ? raw.search
          : undefined,
    scope:
      typeof raw.scope === "string" && Object.hasOwn(scopes, raw.scope)
        ? (raw.scope as keyof typeof scopes)
        : undefined,
    accountId:
      accountId ?? (accountIds?.length === 1 ? accountIds[0] : undefined),
    accountIds: accountIds && accountIds.length > 1 ? accountIds : undefined,
    payeeId: positiveInt(raw.payeeId),
    categoryIds: positiveIds(raw.categoryIds),
    from: date(raw.from),
    to: date(raw.to),
    uncategorized:
      raw.uncategorized === true || raw.uncategorized === "true"
        ? true
        : undefined,
    change: positiveInt(raw.change),
    open: openEntry(raw.open),
  }
}

export function hasFilters(search: TransactionSearch, scoped = false): boolean {
  return Object.entries(search).some(
    ([key, value]) =>
      value !== undefined && key !== "open" && !(scoped && key === "accountId")
  )
}

export function toFilter(
  search: TransactionSearch,
  accountId?: number
): TransactionFilter {
  return {
    search: search.search?.trim() || undefined,
    scope: search.scope,
    accountIds: search.accountIds,
    accountId: accountId ?? search.accountId,
    payeeId: search.payeeId,
    categoryIds: search.categoryIds,
    from: search.from,
    to: search.to,
    uncategorized: search.uncategorized,
    change: search.change,
  }
}

export type DatePreset = { label: string; from?: string; to?: string }

/** The Date filter's presets, as of today. */
export function datePresets(now: Date = new Date()): DatePreset[] {
  const month = currentMonth(now)
  const year = month.slice(0, 4)
  return [
    { label: "This month", from: firstDay(month), to: lastDay(month) },
    {
      label: "Last month",
      from: firstDay(addMonths(month, -1)),
      to: lastDay(addMonths(month, -1)),
    },
    {
      label: "Last 3 months",
      from: firstDay(addMonths(month, -2)),
      to: lastDay(month),
    },
    { label: "This year", from: `${year}-01-01`, to: `${year}-12-31` },
    { label: "All time" },
  ]
}

/** What the Date filter's button reads: a preset's name, or the range ("1 Oct – 12 Nov"). */
export function dateLabel(from?: string, to?: string): string | null {
  if (!from && !to) return null
  const preset = datePresets().find((p) => p.from === from && p.to === to)
  if (preset) return preset.label
  if (from && to)
    return from === to
      ? formatDate(from)
      : `${formatDate(from)} – ${formatDate(to)}`
  return from ? `From ${formatDate(from)}` : `Until ${formatDate(to!)}`
}

// Small pieces the Subscriptions page, its sheet and Overview share: cadence
// words, the upcoming charges in a window, and the summary Overview shows.
import { renewalDates } from "@/shared/recurrence"
import type {
  Cadence,
  Subscription,
  Subscriptions,
} from "@/shared/subscriptions"
import { addDays, formatDate, getLocale } from "@/lib/format"
import { CURRENCIES } from "@/components/settings/choices"

export const CADENCE: Record<
  Cadence,
  { label: string; every: string; perYear: number }
> = {
  weekly: { label: "Weekly", every: "Week", perYear: 52 },
  monthly: { label: "Monthly", every: "Month", perYear: 12 },
  quarterly: { label: "Quarterly", every: "Quarter", perYear: 4 },
  yearly: { label: "Yearly", every: "Year", perYear: 1 },
}

/**
 * A date near today, "4 Jan": without the year when it is within ten months
 * either side, where the month alone can't be misread; with it otherwise
 * ("4 Dec 2027").
 */
export function shortDate(date: string, today: string): string {
  if (date > addDays(today, -300) && date < addDays(today, 300))
    return new Intl.DateTimeFormat(getLocale(), {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(new Date(`${date}T00:00:00Z`))
  return formatDate(date)
}

/** What one subscription costs a month, in its own currency. */
export function perMonth(s: Pick<Subscription, "amount" | "cadence">): number {
  return Math.round((s.amount * CADENCE[s.cadence].perYear) / 12)
}

/** One expected charge: a subscription on a date. */
export type Renewal = { date: string; subscription: Subscription }

/** The active subscriptions' expected charges from `from` to `to`, inclusive, by date then name. */
export function renewalsBetween(
  subscriptions: Subscription[],
  from: string,
  to: string
): Renewal[] {
  return subscriptions
    .filter((s) => s.active)
    .flatMap((s) =>
      // From the server's next renewal on: a charge already in today is
      // not expected again.
      renewalDates(
        s.anchor,
        s.cadence,
        s.nextRenewal > from ? s.nextRenewal : from,
        to
      ).map((date) => ({
        date,
        subscription: s,
      }))
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.subscription.name.localeCompare(b.subscription.name)
    )
}

/**
 * All active subscriptions' cost as one figure: exact when they share a
 * currency, else in the budget's currency at today's rates (`approximate`);
 * null when nothing is tracked or a rate is missing, so nothing is summed
 * across currencies without one.
 */
export function combinedTotal(data: Subscriptions): {
  monthly: number
  yearly: number
  currency: string
  approximate: boolean
} | null {
  const [only, ...rest] = data.totals
  if (!only) return null
  if (!rest.length) return { ...only, approximate: false }
  let monthly = 0
  let yearly = 0
  for (const t of data.totals) {
    if (!t.converted) return null
    monthly += t.converted.monthly
    yearly += t.converted.yearly
  }
  return { monthly, yearly, currency: data.currency, approximate: true }
}

/**
 * How much one minor unit of `currency` is in the budget's currency at
 * today's rate (1 when unknown). Only for scaling the strip's marks.
 */
export function scaleOf(data: Subscriptions, currency: string): number {
  const total = data.totals.find((t) => t.currency === currency)
  return total?.converted && total.yearly
    ? total.converted.yearly / total.yearly
    : 1
}

/**
 * A day's mark on the strip: its money in the budget's currency when the
 * amounts can be compared (one currency, or every rate known), else how many
 * charges it has. Never adds up unlike currencies as if they were one.
 */
export function dayWeight(data: Subscriptions, renewals: Renewal[]): number {
  const comparable = combinedTotal(data) !== null
  return renewals.reduce(
    (sum, { subscription: s }) =>
      sum + (comparable ? s.amount * scaleOf(data, s.currency) : 1),
    0
  )
}

/** What the sheet's Currency menu offers: the likely ones first, then all. */
export function currencyChoices(
  current: string,
  budget: string,
  accounts: readonly string[]
): string[] {
  return [
    ...new Set([current, budget, ...accounts, ...CURRENCIES].filter(Boolean)),
  ]
}

/**
 * The one-glance summary of what renews: per month in the budget's currency
 * when it can be said in one (approximate across currencies), the next few
 * charges, and how many suggestions wait for review. Overview, and any other
 * place that wants a renewals entry, reads this rather than the page's parts.
 */
export type RenewalSummary = {
  /** Active subscriptions. */
  count: number
  /** Per month and year: exact in one currency, `approximate` when converted. */
  monthly: { amount: number; currency: string; approximate: boolean } | null
  /** The next charges from today, up to `limit`. */
  upcoming: {
    id: number
    date: string
    name: string
    amount: number
    currency: string
  }[]
  /** Suggestions waiting to be tracked or dismissed. */
  toReview: number
}

export function renewalSummary(data: Subscriptions, limit = 3): RenewalSummary {
  const active = data.subscriptions.filter((s) => s.active)
  const total = combinedTotal(data)
  const monthly = total
    ? {
        amount: total.monthly,
        currency: total.currency,
        approximate: total.approximate,
      }
    : null
  const upcoming = renewalsBetween(active, data.today, addDays(data.today, 400))
    .slice(0, limit)
    .map(({ date, subscription: s }) => ({
      id: s.id,
      date,
      name: s.name,
      amount: s.amount,
      currency: s.currency,
    }))
  return {
    count: active.length,
    monthly,
    upcoming,
    toReview: data.suggestions.length,
  }
}

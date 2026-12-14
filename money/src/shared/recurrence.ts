import type {
  Cadence,
  SubscriptionInput,
  SubscriptionTotal,
} from "./subscriptions"

const months = { monthly: 1, quarterly: 3, yearly: 12 }
const week = 7 * 86_400_000

/** ISO calendar days only. The caller supplies today in the person's time zone. */
export function renewalAt(
  anchor: string,
  cadence: Cadence,
  index: number
): string {
  const date = new Date(anchor)
  if (cadence === "weekly") {
    date.setUTCDate(date.getUTCDate() + 7 * index)
  } else {
    // Always count from the original day, never from a clamped February date.
    const day = date.getUTCDate()
    date.setUTCMonth(date.getUTCMonth() + months[cadence] * index + 1, 0)
    date.setUTCDate(Math.min(day, date.getUTCDate()))
  }
  return date.toISOString().split("T")[0]
}

function firstIndex(anchor: string, cadence: Cadence, from: string): number {
  if (from <= anchor) return 0
  if (cadence === "weekly")
    return Math.ceil((Date.parse(from) - Date.parse(anchor)) / week)
  const start = new Date(anchor)
  const end = new Date(from)
  const distance =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    end.getUTCMonth() -
    start.getUTCMonth()
  const index = Math.floor(distance / months[cadence])
  return renewalAt(anchor, cadence, index) < from ? index + 1 : index
}

/** First renewal on or after today, including the anchor itself. */
export function nextRenewal(
  anchor: string,
  cadence: Cadence,
  today: string
): string {
  return renewalAt(anchor, cadence, firstIndex(anchor, cadence, today))
}

/** All scheduled dates in the inclusive window, never before the anchor. */
export function renewalDates(
  anchor: string,
  cadence: Cadence,
  from: string,
  to: string
): string[] {
  const dates: string[] = []
  for (let index = firstIndex(anchor, cadence, from); ; index++) {
    const date = renewalAt(anchor, cadence, index)
    if (date > to || date.length > 10) return dates
    dates.push(date)
  }
}

const perYear = { weekly: 52, monthly: 12, quarterly: 4, yearly: 1 }

/** Annualized cost, not the actual number of payments in any given year. */
export function subscriptionTotals(
  active: readonly Pick<SubscriptionInput, "amount" | "currency" | "cadence">[]
): SubscriptionTotal[] {
  const totals = new Map<string, number>()
  for (const { amount, currency, cadence } of active) {
    totals.set(
      currency,
      (totals.get(currency) ?? 0) + amount * perYear[cadence]
    )
  }
  // Round once per currency, not once per subscription or per payment.
  return Array.from(totals, ([currency, yearly]) => ({
    currency,
    monthly: Math.round(yearly / 12),
    yearly,
  }))
}

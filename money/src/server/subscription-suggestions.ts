import { renewalAt } from "../shared/recurrence"
import {
  cadences,
  type Cadence,
  type SubscriptionSuggestion,
} from "../shared/subscriptions"

/** Cleared purchases only; the ledger query excludes transfers and opening balances. */
export type Charge = {
  date: string
  amount: number
  currency: string
  accountId: number
  accountName: string
  payeeId: number
  payeeName: string
}

export function normalizedName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase()
}

/**
 * Try each actual charge as the calendar anchor. For Jan 31, Feb 28, Mar 31
 * this favours the 31st; a single late posting doesn't shift the whole plan.
 * Rows are newest first. Small posting delays are OK, skipped cycles aren't.
 */
function schedule(rows: Charge[], cadence: Cadence) {
  const tolerance = cadence === "weekly" ? 1 : 2
  let best: { anchor: string; next: string; error: number } | undefined
  for (const [i, { date }] of rows.entries()) {
    let error = 0
    for (const [j, row] of rows.entries()) {
      const due = renewalAt(date, cadence, i - j)
      const days = Math.abs(Date.parse(row.date) - Date.parse(due)) / 86_400_000
      if (days > tolerance) {
        error = Infinity
        break
      }
      error += days
    }
    if (error < (best?.error ?? Infinity)) {
      best = { anchor: date, next: renewalAt(date, cadence, i + 1), error }
    }
  }
  return best
}

export function suggestSubscriptions(
  rows: readonly Charge[],
  today: string
): SubscriptionSuggestion[] {
  const groups = new Map<string, Charge[]>()
  for (const row of rows) {
    if (row.date > today || row.amount >= 0 || !row.payeeName.trim()) continue
    // Keep accounts separate, even when the payee and amount are identical.
    const key = `${row.accountId}:${row.payeeId}`
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }

  const suggestions = new Map<string, SubscriptionSuggestion>()
  for (const group of groups.values()) {
    if (group.length < 3) continue
    // Don't cherry-pick a regular subset of a shop's irregular purchases.
    group.sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount)
    const recent = group.filter(
      (row, i) =>
        i === 0 ||
        row.date !== group[i - 1].date ||
        row.amount !== group[i - 1].amount
    )
    const { amount, payeeId, payeeName, accountName, currency } = recent[0]
    // One review per service, even after changing cards or a price increase.
    // Never combine evidence from different accounts; show the freshest run.
    const key = `${payeeId}:${currency}`
    const previous = suggestions.get(key)
    if (previous && previous.charges[0].date >= recent[0].date) continue
    for (const cadence of cadences) {
      const count = cadence === "weekly" ? 5 : 3
      const run = recent.slice(0, count)
      if (
        run.length < count ||
        run.some((row) => row.amount !== amount || row.currency !== currency)
      )
        continue
      const match = schedule(run, cadence)
      if (!match || match.next < today) continue
      // A shorter next month must not reset the 31st to the 28th. Keep the
      // observed anchor and today's evidence so the server can skip paid dates.
      const clamped =
        cadence !== "weekly" && match.next.slice(8) !== match.anchor.slice(8)
      const anchor = clamped ? match.anchor : match.next
      suggestions.set(key, {
        key,
        name: payeeName,
        amount: -amount,
        currency,
        accountName,
        cadence,
        anchor,
        nextRenewal: match.next,
        charges: run.map((row) => ({ date: row.date, amount: -row.amount })),
      })
      break
    }
  }
  return [...suggestions.values()].sort(
    (a, b) =>
      a.nextRenewal.localeCompare(b.nextRenewal) || a.name.localeCompare(b.name)
  )
}

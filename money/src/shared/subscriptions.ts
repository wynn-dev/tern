export const cadences = ["weekly", "monthly", "quarterly", "yearly"] as const
export type Cadence = (typeof cadences)[number]

export type SubscriptionInput = {
  name: string
  /** One charge, in positive minor units of its own currency. */
  amount: number
  currency: string
  cadence: Cadence
  /** Original renewal date (YYYY-MM-DD). Keep this when editing other fields. */
  anchor: string
}

export type NewSubscription = SubscriptionInput & { suggestionKey?: string }
export type SubscriptionPatch = Partial<SubscriptionInput> & {
  active?: boolean
}

export type Subscription = SubscriptionInput & {
  id: number
  active: boolean
  source: "manual" | "suggested"
  accountName: string | null
  /** Recent matching charges in this currency, newest first. Empty for manual entries. */
  charges: { date: string; amount: number }[]
  /** First scheduled date on or after today, not necessarily the anchor. */
  nextRenewal: string
}

export type SubscriptionSuggestion = SubscriptionInput & {
  key: string
  accountName: string
  nextRenewal: string
  charges: { date: string; amount: number }[]
}

/** Active projections, never added across currencies. */
export type SubscriptionTotal = {
  currency: string
  monthly: number
  yearly: number
}

export type Subscriptions = {
  today: string
  /** Budget currency. */
  currency: string
  subscriptions: Subscription[]
  suggestions: SubscriptionSuggestion[]
  totals: (SubscriptionTotal & {
    /** In the budget currency at today's rate; null if a rate is missing. */
    converted: { monthly: number; yearly: number } | null
  })[]
}

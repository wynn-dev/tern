import {
  and,
  between,
  eq,
  isNotNull,
  isNull,
  lt,
  not,
  notInArray,
  sql,
} from "drizzle-orm"
import { db, schema } from "../db"
import {
  normalizedName,
  suggestSubscriptions,
} from "../subscription-suggestions"
import { logChange, money } from "./changes"
import { checkCurrency, convert } from "./fx"
import { getSettings } from "./settings"
import { startingBalanceRow } from "./transactions"
import {
  InvalidInput,
  addMonths,
  checkAmount,
  checkDate,
  checkName,
  checkObject,
  found,
  today,
} from "./validate"
import type { Database } from "../db"
import { nextRenewal, subscriptionTotals } from "@/shared/recurrence"
import { cadences } from "@/shared/subscriptions"
import type {
  NewSubscription,
  Subscription,
  SubscriptionInput,
  SubscriptionPatch,
  SubscriptionSuggestion,
  Subscriptions,
} from "@/shared/subscriptions"
import type { Actor } from "@/shared/types"

const {
  subscriptions,
  dismissedSubscriptions,
  transactions,
  accounts,
  payees,
  categories,
  categoryGroups,
} = schema

type Reader = Pick<Database, "select">

type Row = typeof subscriptions.$inferSelect

function shift(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86_400_000)
    .toISOString()
    .slice(0, 10)
}

function project(
  { suggestionKey, settledThrough: settled, ...row }: Row,
  date: string,
  match?: SubscriptionSuggestion
): Subscription {
  const charges = match?.currency === row.currency ? match.charges : []
  let from = settled && settled >= date ? shift(settled, 1) : date
  // Don't forecast an occurrence again once a newer charge has paid it, even
  // when the bank posted it a day or two early, or the person has since
  // relabelled the plan's currency. Keep rolling from the person's anchor,
  // so a plan on the 31st stays there.
  const paid = match?.charges[0]?.date
  if (paid && (!settled || paid > settled)) {
    const slack = row.cadence === "weekly" ? 1 : 2
    const due = nextRenewal(row.anchor, row.cadence, shift(paid, -slack))
    if (due <= shift(paid, slack) && due >= from) from = shift(due, 1)
  }
  return {
    ...row,
    nextRenewal: nextRenewal(row.anchor, row.cadence, from),
    source: suggestionKey === null ? "manual" : "suggested",
    accountName: match?.accountName ?? null,
    charges,
  }
}

// A single date-indexed slice, long enough for three annual charges. Don't
// use the paged ledger API: its running balances aren't needed here.
function matches(tx: Reader, date: string) {
  const history = tx
    .select({
      date: transactions.date,
      amount: transactions.amount,
      accountId: accounts.id,
      accountName: accounts.name,
      currency: accounts.currency,
      payeeId: payees.id,
      payeeName: payees.name,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(payees, eq(payees.id, transactions.payeeId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(categoryGroups, eq(categoryGroups.id, categories.groupId))
    .where(
      and(
        between(
          transactions.date,
          addMonths(date.slice(0, 7), -37) + "-01",
          date
        ),
        lt(transactions.amount, 0),
        eq(transactions.status, "cleared"),
        isNull(transactions.transferId),
        not(startingBalanceRow()),
        sql`coalesce(${categoryGroups.isIncome}, 0) = 0`,
        eq(accounts.closed, false),
        notInArray(accounts.type, ["investment", "loan"])
      )
    )
    .all()
  return suggestSubscriptions(history, date)
}

function available(
  tx: Reader,
  candidates: SubscriptionSuggestion[],
  tracked: Row[]
) {
  const reviewed = new Set(
    tx
      .select()
      .from(dismissedSubscriptions)
      .all()
      .map((row) => row.key)
  )
  for (const row of tracked)
    if (row.suggestionKey) reviewed.add(row.suggestionKey)
  // A manually tracked service has no bank key. Stopped ones count here too.
  const service = (s: SubscriptionInput) =>
    `${s.currency}:${normalizedName(s.name)}`
  const known = new Set(tracked.map(service))
  return candidates.filter(
    (s) => !reviewed.has(s.key) && !known.has(service(s))
  )
}

export function getSubscriptions(): Subscriptions {
  const date = today()
  const rows = db().select().from(subscriptions).all()
  const candidates = matches(db(), date)
  const byKey = new Map(candidates.map((s) => [s.key, s]))
  const items = rows
    .map((row) =>
      project(
        row,
        date,
        row.suggestionKey ? byKey.get(row.suggestionKey) : undefined
      )
    )
    .sort((a, b) => a.nextRenewal.localeCompare(b.nextRenewal) || a.id - b.id)
  const { currency } = getSettings()
  const totals = subscriptionTotals(items.filter((s) => s.active))
  totals.sort(
    (a, b) =>
      Number(b.currency === currency) - Number(a.currency === currency) ||
      a.currency.localeCompare(b.currency)
  )
  return {
    today: date,
    subscriptions: items,
    currency,
    totals: totals.map((total) => {
      // Convert once per annual total before rounding the monthly equivalent.
      const yearly = convert(total.yearly, total.currency, currency, date)
      const converted =
        yearly !== null && Number.isSafeInteger(yearly)
          ? { yearly, monthly: Math.round(yearly / 12) }
          : null
      return { ...total, converted }
    }),
    suggestions: available(db(), candidates, rows),
  }
}

function validate(input: SubscriptionInput): SubscriptionInput {
  const name = checkName(input.name)
  const currency = checkCurrency(input.currency)
  const amount = checkAmount(input.amount)
  if (amount <= 0) throw new InvalidInput("amount must be positive")
  const cadence = input.cadence
  if (!cadences.includes(cadence))
    throw new InvalidInput(`cadence must be ${cadences.join(", ")}`)
  const anchor = checkDate(input.anchor, "next renewal")
  if (
    anchor < "1000-01-01" ||
    new Date(anchor).toISOString().slice(0, 10) !== anchor
  )
    throw new InvalidInput("next renewal must be a real calendar date")
  return { name, amount, currency, cadence, anchor }
}

// Reject a write if annualising it would make the projection inexact.
function checkTotals(tx: Reader) {
  const active = tx
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.active, true))
    .all()
  if (
    subscriptionTotals(active).some(
      (total) => !Number.isSafeInteger(total.yearly)
    )
  )
    throw new InvalidInput("the yearly total is too large")
}

// Recheck the key inside the write transaction. A second tab with an old
// suggestion can't confirm it again, or track one already dismissed.
function review(tx: Reader, key: string, date: string) {
  checkName(key, "suggestion key")
  const tracked = tx.select().from(subscriptions).all()
  const suggestion = available(tx, matches(tx, date), tracked).find(
    (s) => s.key === key
  )
  if (!suggestion)
    throw new InvalidInput("this suggestion is no longer available")
  return suggestion
}

export function dismissSubscription(
  actor: Actor,
  key: string,
  dismissed = true
): void {
  checkName(key, "suggestion key")
  if (typeof dismissed !== "boolean")
    throw new InvalidInput("dismissed must be true or false")
  db().transaction((tx) => {
    let summary: string
    if (dismissed) {
      const suggestion = review(tx, key, today())
      tx.insert(dismissedSubscriptions).values({ key }).run()
      summary = `Dismissed the subscription suggestion for ${suggestion.name}`
    } else {
      const removed = tx
        .delete(dismissedSubscriptions)
        .where(eq(dismissedSubscriptions.key, key))
        .returning()
        .get()
      if (!removed) return
      summary = "Restored a subscription suggestion"
    }
    logChange(tx, actor, {
      entity: "subscription",
      action: "update",
      summary,
    })
  })
}

export function createSubscription(
  actor: Actor,
  input: NewSubscription
): Subscription {
  const values = validate(checkObject(input, "subscription"))
  const date = today()
  return db().transaction((tx) => {
    const match =
      input.suggestionKey === undefined
        ? undefined
        : review(tx, input.suggestionKey, date)
    const row = tx
      .insert(subscriptions)
      .values({ ...values, suggestionKey: match?.key })
      .returning()
      .get()
    checkTotals(tx)
    logChange(tx, actor, {
      action: "create",
      entity: "subscription",
      entityId: row.id,
      summary: `Started tracking ${row.name} at ${money(row.amount, row.currency)} ${row.cadence}`,
    })
    return project(row, date, match)
  })
}

export function updateSubscription(
  actor: Actor,
  id: number,
  patch: SubscriptionPatch
): Subscription {
  checkObject(patch, "subscription")
  if (patch.active !== undefined && typeof patch.active !== "boolean")
    throw new InvalidInput("active must be true or false")
  return db().transaction((tx) => {
    const where = eq(subscriptions.id, id)
    const old = found(
      tx.select().from(subscriptions).where(where).get(),
      `subscription ${id}`
    )
    const values = {
      ...validate({ ...old, ...patch }),
      active: patch.active ?? old.active,
    }
    const date = today()
    const match = old.suggestionKey
      ? matches(tx, date).find((s) => s.key === old.suggestionKey)
      : undefined
    if (
      Object.entries(values).every(
        ([key, value]) => old[key as keyof Row] === value
      )
    )
      return project(old, date, match)
    // A charge already in when the person picks the next renewal doesn't
    // pay it; one that arrives later does, even dated the same day.
    const settledThrough =
      patch.anchor === undefined
        ? old.settledThrough
        : (match?.charges[0]?.date ?? null)
    tx.update(subscriptions)
      .set({ ...values, settledThrough })
      .where(where)
      .run()
    const row = { ...old, ...values, settledThrough }
    checkTotals(tx)
    logChange(tx, actor, {
      action: "update",
      entity: "subscription",
      entityId: id,
      summary:
        old.active === row.active
          ? `Edited subscription ${row.name}`
          : row.active
            ? `Restored tracking for ${row.name}`
            : `Stopped tracking ${row.name}`,
    })
    return project(row, date, match)
  })
}

/** Each tracked suggestion's next renewal, as it stands. */
export function nextRenewals(tx: Reader): Map<number, string> {
  const date = today()
  const byKey = new Map(matches(tx, date).map((s) => [s.key, s]))
  return new Map(
    tx
      .select()
      .from(subscriptions)
      .where(isNotNull(subscriptions.suggestionKey))
      .all()
      .map((row) => [
        row.id,
        project(row, date, byKey.get(row.suggestionKey!)).nextRenewal,
      ])
  )
}

/**
 * After payees change, a plan whose charges moved away or no longer form a
 * run keeps the next renewal it had (`before`, from nextRenewals), rather
 * than expecting a cycle those charges paid.
 */
export function keepNextRenewals(
  tx: Pick<Database, "select" | "update">,
  before: Map<number, string>
): void {
  const date = today()
  const byKey = new Map(matches(tx, date).map((s) => [s.key, s]))
  for (const row of tx.select().from(subscriptions).all()) {
    const was = before.get(row.id)
    const match = row.suggestionKey ? byKey.get(row.suggestionKey) : undefined
    if (was && project(row, date, match).nextRenewal < was)
      tx.update(subscriptions)
        .set({ settledThrough: shift(was, -1) })
        .where(eq(subscriptions.id, row.id))
        .run()
  }
}

/**
 * Review keys name a payee by id, and SQLite reuses a deleted payee's id.
 * When payees merge, carry their tracked and dismissed reviews over to the
 * payee that now holds their charges; when one is deleted (null), drop its
 * reviews so an unrelated payee can't inherit them. `moves` maps each payee
 * whose charges moved to where they went, all at once: a review moves only
 * one step, even when its new payee's own charges moved on in the same run.
 * Follow with keepNextRenewals.
 */
export function movePayeeReviews(
  tx: Pick<Database, "select" | "insert" | "update" | "delete">,
  moves: Map<number, number | null>
): void {
  // undefined: not moving; null: dropped.
  const target = (key: string) => {
    const colon = key.indexOf(":")
    const from = Number(key.slice(0, colon))
    if (!moves.has(from)) return undefined
    const into = moves.get(from)!
    return into === null ? null : `${into}${key.slice(colon)}`
  }
  const tracked = tx
    .select()
    .from(subscriptions)
    .where(isNotNull(subscriptions.suggestionKey))
    .all()
  const moving = tracked.filter((r) => target(r.suggestionKey!) !== undefined)
  // The receiving payee's own review wins; the other plan keeps tracking.
  const taken = new Set(
    tracked
      .filter((r) => target(r.suggestionKey!) === undefined)
      .map((r) => r.suggestionKey)
  )
  for (const row of moving)
    tx.update(subscriptions)
      .set({ suggestionKey: null })
      .where(eq(subscriptions.id, row.id))
      .run()
  for (const row of moving) {
    const key = target(row.suggestionKey!)
    if (!key || taken.has(key)) continue
    taken.add(key)
    tx.update(subscriptions)
      .set({ suggestionKey: key })
      .where(eq(subscriptions.id, row.id))
      .run()
  }
  const dismissed = tx
    .select()
    .from(dismissedSubscriptions)
    .all()
    .filter(({ key }) => target(key) !== undefined)
  for (const { key } of dismissed)
    tx.delete(dismissedSubscriptions)
      .where(eq(dismissedSubscriptions.key, key))
      .run()
  for (const { key } of dismissed) {
    const moved = target(key)
    if (moved)
      tx.insert(dismissedSubscriptions)
        .values({ key: moved })
        .onConflictDoNothing()
        .run()
  }
}

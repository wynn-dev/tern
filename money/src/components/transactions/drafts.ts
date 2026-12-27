// Unsaved edits. Each is kept in this frame's memory, by entry, until it is
// saved or discarded: closing the entry, opening another or leaving for Mail
// leaves it as it was typed. Never stored; it goes when the frame goes.
import { useSyncExternalStore } from "react"
import { reportDrafts } from "@/embedded/navigation"
import { payeeText } from "./parts"
import { initialValues } from "./values"
import type { Values } from "./values"
import type { Transaction } from "@/shared/types"

export type EntryId = number | "new"
export type Draft = {
  /** The entry as it was when editing began; null for a new one. */
  base: Transaction | null
  /** `base` as form values: what the edit is measured against. */
  initial: Values
  values: Values
  /** The received amount still follows the day's rate, as nobody typed one. */
  followsRate?: boolean
  /** The entry changed elsewhere in a field this edit changes too. */
  theirs?: Transaction
  saving?: boolean
  error?: string
}
type Currency = (accountId: number | null) => string

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b)
/** A payee is its name: one just created gets an id only when it is saved. */
const sameField = (key: keyof Values, a: Values, b: Values) =>
  key === "payee" ? a.payee?.name === b.payee?.name : same(a[key], b[key])

const FIELDS = [
  "date",
  "accountId",
  "payee",
  "category",
  "budgetCategoryId",
  "amount",
  "received",
  "notes",
] as const satisfies readonly (keyof Values)[]

/** What was edited. The same number in another currency is another amount. */
const editedFields = ({ values, initial }: Draft, currency: Currency) =>
  FIELDS.filter(
    (key) =>
      !sameField(key, values, initial) ||
      (key === "amount" &&
        currency(values.accountId) !== currency(initial.accountId))
  )

/** What makes an edit a transfer: given up together, never in part. */
const TRANSFER: (keyof Values)[] = ["category", "budgetCategoryId", "received"]

/**
 * A budget category picked for a transfer that was taken off elsewhere is the
 * category of what is now an expense.
 */
function refiled(draft: Draft, now: Values): Draft {
  const { initial, values } = draft
  if (
    initial.category?.type !== "transfer" ||
    now.category?.type === "transfer" ||
    !same(values.category, initial.category) ||
    values.budgetCategoryId === initial.budgetCategoryId
  )
    return draft
  const filed = (v: Values): Values => ({
    ...v,
    category:
      v.budgetCategoryId === null
        ? null
        : { type: "category", id: v.budgetCategoryId },
    budgetCategoryId: null,
  })
  return { ...draft, initial: filed(initial), values: filed(values) }
}

/**
 * What the entry has `now` that saving this edit can clear, whatever the edit
 * holds for it, each with the edits that do it. A new transfer has no payee.
 * A moved transfer may lose its budget category: that depends on which accounts
 * are on budget when it is saved, which this frame can't be sure of. One that no
 * longer is a transfer gets the category picked for it instead. A move the
 * entry has already made clears nothing.
 */
function clears(
  { initial, values }: Draft,
  now: Values
): { [key in keyof Values]?: (keyof Values)[] } {
  const was = initial.category?.type === "transfer"
  const to = values.category
  const moves = (["category", "accountId"] as const).filter(
    (key) =>
      !same(values[key], initial[key]) && !same(values[key], now[key])
  )
  // made a transfer on both sides, it can still be moved by its account here
  const keeps = was
    ? to?.type === "category" && to.id === now.budgetCategoryId
    : !same(to, now.category)
  return {
    ...(to?.type === "transfer" &&
      !same(to, initial.category) &&
      now.category?.type !== "transfer" &&
      now.payee && { payee: TRANSFER }),
    ...(moves.length > 0 &&
      now.budgetCategoryId !== null &&
      !keeps && {
        budgetCategoryId: moves.flatMap((key) =>
          key === "category" ? TRANSFER : [key]
        ),
      }),
  }
}

/**
 * A transfer is a pair of accounts. Where one was changed here and the other
 * there, saving would join them into a transfer nobody made: the one changed
 * there.
 */
function joined({ initial, values }: Draft, now: Values) {
  const only = (here: "category" | "accountId", there: typeof here) =>
    !same(values[here], initial[here]) &&
    !same(values[here], now[here]) &&
    same(values[there], initial[there]) &&
    !same(now[there], initial[there])
  if (now.category?.type === "transfer" && only("accountId", "category"))
    return "category"
  if (values.category?.type === "transfer" && only("category", "accountId"))
    return "accountId"
}

/** What Keep mine makes of the entry as it is `now`, where `both` are in question. */
function kept(
  draft: Draft,
  now: Values,
  both: (keyof Values)[],
  currency: Currency
) {
  const values = { ...now }
  const mine = refiled(draft, now)
  for (const key of editedFields(mine, currency))
    Object.assign(values, { [key]: mine.values[key] })
  // It keeps the pair of accounts the edit shows, not the joined one,
  if (joined(draft, now)) {
    const { accountId, category, budgetCategoryId } = draft.values
    Object.assign(values, { accountId, category, budgetCategoryId })
  }
  // and the amounts in their currencies, not the entry's numbers in others.
  // Where they mean the same, they still follow the entry.
  if (currency(values.accountId) !== currency(now.accountId))
    values.amount = draft.values.amount
  if (currencies(values, currency) !== currencies(now, currency))
    values.received = draft.values.received
  // A move can be asked about a budget category nobody edited here: this then
  // keeps the one the edit shows, not the one just turned down.
  if (
    both.includes("budgetCategoryId") &&
    draft.initial.category?.type === "transfer"
  )
    values.budgetCategoryId = draft.values.budgetCategoryId
  return values
}

/** The currency a transfer arrives in, where that isn't the one it left in. */
function arrivesIn({ accountId, category }: Values, currency: Currency) {
  if (category?.type !== "transfer") return
  const into = currency(category.accountId)
  return into === currency(accountId) ? undefined : into
}

/** Whether what `a` has in a field is something else in `b`: an amount is its number and its currency. */
function differs(key: keyof Values, a: Values, b: Values, currency: Currency) {
  if (key === "amount" && currency(a.accountId) !== currency(b.accountId))
    return true
  if (key === "received" && arrivesIn(a, currency) !== arrivesIn(b, currency))
    return true
  return !sameField(key, a, b)
}

/**
 * The fields this edit and the saved entry both changed, each its own way, and
 * those changed there that saving this edit could clear or join to its own, or
 * that keeping it would put back.
 */
export function clashes(
  draft: Draft,
  fresh: Transaction,
  currency: Currency
) {
  const now = initialValues(fresh, undefined, currency)
  // An amount is in its account's currency, so an account changed elsewhere to
  // one in another currency clashes with an amount typed here.
  const moved = currencies(draft.initial, currency) !== currencies(now, currency)
  const mine = refiled(draft, now)
  const edited = editedFields(mine, currency)
  const cleared = clears(mine, now)
  const pair = joined(mine, now)
  const both = FIELDS.filter(
    (key) =>
      key === pair ||
      (!sameField(key, mine.initial, now) &&
        (cleared[key] ||
          (edited.includes(key) && !sameField(key, mine.values, now)))) ||
      (moved && edited.includes(key) && (key === "amount" || key === "received"))
  )
  // Keep mine also puts back what goes with the accounts it keeps, of what
  // both have: an expense has no budget category, and a transfer within one
  // currency no received amount of its own.
  const back = kept(draft, now, both, currency)
  const has = (key: keyof Values, v: Values) =>
    key === "received"
      ? arrivesIn(v, currency) !== undefined
      : key !== "budgetCategoryId" || v.category?.type === "transfer"
  return FIELDS.filter(
    (key) =>
      both.includes(key) ||
      (has(key, now) &&
        has(key, back) &&
        differs(key, mine.initial, now, currency) &&
        differs(key, back, now, currency))
  )
}

/**
 * What Use current gives up: each field in question, with the edits that would
 * clear it or make it mean something else.
 */
function givenUp(
  draft: Draft,
  now: Values,
  both: (keyof Values)[],
  currency: Currency
) {
  draft = refiled(draft, now)
  const { values } = draft
  const to = now.category?.type === "transfer" ? now.category.accountId : null
  const edited = editedFields(draft, currency)
  const cleared = clears(draft, now)
  const transferred =
    edited.includes("category") && !sameField("category", values, now)
  const up = new Set(
    both.flatMap((key) =>
      key === "category" || (key === "received" && transferred && to !== null)
        ? TRANSFER
        : [key, ...(cleared[key] ?? [])]
    )
  )
  const foreign =
    edited.includes("accountId") &&
    currency(values.accountId) !== currency(now.accountId)
  // The entry's amount isn't an amount in an account in another currency, and
  // a transfer within one currency has no received amount of its own.
  if (
    foreign &&
    (up.has("amount") ||
      (up.has("received") &&
        to !== null &&
        currency(values.accountId) === currency(to)))
  )
    up.add("accountId")
  // the two accounts of a transfer go together
  if (up.has("category") && to !== null) up.add("accountId")
  if (up.has("accountId") && transferred && values.category?.type === "transfer")
    TRANSFER.forEach((key) => up.add(key))
  // and so does what was typed in the currency of the account given up
  if (foreign && up.has("accountId")) up.add("amount").add("received")
  return up
}

/** What Use current puts back of the accounts and amount picked here, though it isn't in question. */
export function putBack(draft: Draft, fresh: Transaction, currency: Currency) {
  const now = initialValues(fresh, undefined, currency)
  const both = clashes(draft, fresh, currency)
  const up = givenUp(draft, now, both, currency)
  return (["accountId", "category", "amount"] as const).filter(
    (key) =>
      up.has(key) &&
      !both.includes(key) &&
      (!sameField(key, draft.values, now) ||
        (key === "amount" &&
          currency(draft.values.accountId) !== currency(now.accountId)))
  )
}

/**
 * An edit measured against the entry as it is saved now. Fields nobody edited
 * follow the entry; null when it already holds everything the edit wanted.
 * Where both changed a field, `keep` says whose stands; until the person has
 * chosen, the edit stays as it was, with `theirs`, and can't be saved.
 */
export function rebase(
  draft: Draft,
  fresh: Transaction,
  currency: Currency,
  keep?: "mine" | "saved"
): Draft | null {
  const both = clashes(draft, fresh, currency)
  if (both.length && !keep) return { ...draft, theirs: fresh }
  const initial = initialValues(fresh, undefined, currency)
  let values = { ...initial }
  if (keep === "saved") {
    const mine = refiled(draft, initial)
    const dropped = givenUp(draft, initial, both, currency)
    for (const key of editedFields(mine, currency))
      if (!dropped.has(key))
        Object.assign(values, { [key]: mine.values[key] })
    // a transfer kept from here doesn't take the number received in another currency
    if (
      !dropped.has("received") &&
      arrivesIn(values, currency) !== arrivesIn(initial, currency)
    )
      values.received = draft.values.received
  } else values = kept(draft, initial, both, currency)
  if (
    values.amount !== initial.amount &&
    currency(values.accountId) !== currency(draft.values.accountId)
  )
    values.amount = null
  if (
    values.received !== initial.received &&
    currencies(values, currency) !== currencies(draft.values, currency)
  )
    values.received = ""
  if (FIELDS.every((key) => sameField(key, values, initial))) return null
  return { ...draft, base: fresh, initial, values, theirs: undefined }
}
const currencies = (v: Values, currency: Currency) =>
  `${currency(v.accountId)} ${v.category?.type === "transfer" ? currency(v.category.accountId) : ""}`

let drafts: ReadonlyMap<EntryId, Draft> = new Map()
const listeners = new Set<() => void>()

const title = (draft: Draft) =>
  draft.values.payee?.name || (draft.base && payeeText(draft.base)) || "New entry"

export function putDraft(id: EntryId, draft: Draft | null) {
  const next = new Map(drafts)
  if (draft) next.set(id, draft)
  else if (!next.delete(id)) return
  drafts = next
  reportDrafts(
    [...drafts].map(([key, d]) => ({
      id: key === "new" ? null : key,
      title: title(d),
      // as it is saved: what tells it from another charge just like it
      ...(d.base && { date: d.base.date }),
    }))
  )
  listeners.forEach((listener) => listener())
}
export const getDraft = (id: EntryId) => drafts.get(id)
export const dropDraft = (id: EntryId) => putDraft(id, null)

/** Changes an edit's fields, starting one if there is none; typing back what the entry holds ends it. */
export function changeDraft(
  id: EntryId,
  start: () => Pick<Draft, "base" | "initial">,
  patch: Partial<Values>,
  rest: Pick<Draft, "followsRate"> = {}
) {
  const draft = drafts.get(id) ?? { ...start(), values: start().initial }
  const values = { ...draft.values, ...patch }
  putDraft(
    id,
    FIELDS.every((key) => same(values[key], draft.initial[key]))
      ? null
      : { ...draft, ...rest, values, error: undefined }
  )
}

/** Every unsaved edit, by entry. */
export function useDrafts() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    () => drafts
  )
}

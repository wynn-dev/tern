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
type OnBudget = (accountId: number | null) => boolean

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

export const editedFields = (draft: Draft) =>
  FIELDS.filter((key) => !sameField(key, draft.values, draft.initial))

/** What makes an edit a transfer: given up together, never in part. */
const TRANSFER: (keyof Values)[] = ["category", "budgetCategoryId", "received"]

/**
 * What the entry has `now` that saving this edit clears, whatever the edit
 * holds for it, each with the edits that do it. A new transfer has no payee.
 * A transfer moved to where it takes no budget category loses that one, and
 * one that no longer is a transfer gets the category picked for it instead.
 */
function clears(
  { initial, values }: Draft,
  now: Values,
  onBudget: OnBudget
): { [key in keyof Values]?: (keyof Values)[] } {
  const was = initial.category?.type === "transfer"
  const to = values.category
  const moved =
    !same(to, initial.category) || values.accountId !== initial.accountId
  const keeps =
    to?.type === "transfer"
      ? onBudget(values.accountId) && !onBudget(to.accountId)
      : to?.type === "category" && to.id === now.budgetCategoryId
  return {
    ...(to?.type === "transfer" && !was && now.payee && { payee: TRANSFER }),
    ...(was &&
      moved &&
      now.budgetCategoryId !== null &&
      !keeps && { budgetCategoryId: [...TRANSFER, "accountId"] }),
  }
}

/**
 * The fields this edit and the saved entry both changed, each its own way, and
 * those changed there that saving this edit would clear. An account nothing is
 * known of counts as on budget, which asks rather than clears.
 */
export function clashes(
  draft: Draft,
  fresh: Transaction,
  currency: Currency,
  onBudget: OnBudget = () => true
) {
  const now = initialValues(fresh, undefined, currency)
  // An amount is in its account's currency, so an account changed elsewhere to
  // one in another currency clashes with an amount typed here.
  const moved = currencies(draft.initial, currency) !== currencies(now, currency)
  const edited = editedFields(draft)
  const cleared = clears(draft, now, onBudget)
  return FIELDS.filter(
    (key) =>
      (!sameField(key, draft.initial, now) &&
        (cleared[key] ||
          (edited.includes(key) && !sameField(key, draft.values, now)))) ||
      (moved && edited.includes(key) && (key === "amount" || key === "received"))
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
  keep?: "mine" | "saved",
  onBudget: OnBudget = () => true
): Draft | null {
  const both = clashes(draft, fresh, currency, onBudget)
  if (both.length && !keep) return { ...draft, theirs: fresh }
  const initial = initialValues(fresh, undefined, currency)
  const values = { ...initial }
  const edited = editedFields(draft)
  const cleared = clears(draft, initial, onBudget)
  // Keeping a field the edit would clear means leaving out what clears it.
  const dropped =
    keep === "saved"
      ? both.flatMap((key) =>
          key === "category" ? TRANSFER : [key, ...(cleared[key] ?? [])]
        )
      : []
  for (const key of edited)
    if (!dropped.includes(key))
      Object.assign(values, { [key]: draft.values[key] })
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

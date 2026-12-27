// What an entry's fields hold while someone edits them, and the request those
// values make: only what changed, never the whole row.
import { formatAmountInput, parseAmount, today } from "@/lib/format"
import type { CategoryChoice } from "@/components/category-picker"
import type { PayeeChoice } from "@/components/payee-picker"
import type {
  NewTransaction,
  Transaction,
  TransactionPatch,
} from "@/shared/types"

export type Values = {
  date: string
  accountId: number | null
  payee: PayeeChoice | null
  category: CategoryChoice | null
  /** For a transfer out of the budget (into a tracking account): the budget category it counts against. */
  budgetCategoryId: number | null
  amount: number | null
  /** What a transfer into an account in another currency receives, unsigned. */
  received: string
  notes: string
}

export function initialValues(
  t: Transaction | null,
  defaultAccountId: number | undefined,
  currency: (accountId: number | null) => string
): Values {
  if (!t)
    return {
      date: today(),
      accountId: defaultAccountId ?? null,
      payee: null,
      category: null,
      budgetCategoryId: null,
      amount: null,
      received: "",
      notes: "",
    }
  return {
    date: t.date,
    accountId: t.accountId,
    payee:
      t.payeeId && t.payeeName ? { id: t.payeeId, name: t.payeeName } : null,
    category: t.transferAccountId
      ? { type: "transfer", accountId: t.transferAccountId }
      : t.categoryId
        ? { type: "category", id: t.categoryId }
        : null,
    budgetCategoryId: t.transferAccountId ? t.categoryId : null,
    amount: t.amount,
    received:
      t.transferAmount !== null && t.transferAccountId
        ? formatAmountInput(t.transferAmount, currency(t.transferAccountId))
        : "",
    notes: t.notes,
  }
}

/** What a transfer between currencies receives, or null when that can't be read; undefined for anything else. */
const receives = (v: Values, currency: (id: number | null) => string) =>
  v.category?.type === "transfer" &&
  currency(v.accountId) !== currency(v.category.accountId)
    ? parseAmount(v.received, currency(v.category.accountId))
    : undefined

/** What still has to be filled in before these values can be saved. */
export function missing(
  v: Values,
  currency: (id: number | null) => string
): string | undefined {
  if (v.accountId === null) return "Pick an account."
  if (!v.amount) return "Enter an amount."
  if (receives(v, currency) === null) return "Enter the amount received."
}

/** The request the form's values make: a whole new transaction, or only what changed. */
export function toInput(
  v: Values,
  t: Transaction | null,
  initial: Values,
  currency: (id: number | null) => string
):
  | { from: Transaction; patch: TransactionPatch }
  | { from?: undefined; create: NewTransaction }
  | null {
  const transfer = v.category?.type === "transfer" ? v.category : null
  const received = receives(v, currency) ?? null
  // Money that leaves one account arrives in the other.
  const transferAmount =
    received === null ? undefined : (v.amount ?? 0) < 0 ? received : -received

  if (!t) {
    return {
      create: {
        accountId: v.accountId!,
        date: v.date,
        amount: v.amount!,
        ...(v.payee && !transfer
          ? v.payee.id !== null
            ? { payeeId: v.payee.id }
            : { payeeName: v.payee.name }
          : {}),
        categoryId:
          v.category?.type === "category"
            ? v.category.id
            : transfer
              ? v.budgetCategoryId
              : null,
        notes: v.notes.trim(),
        transferAccountId: transfer?.accountId,
        transferAmount,
      },
    }
  }

  const patch: TransactionPatch = {}
  if (v.date !== initial.date) patch.date = v.date
  if (v.accountId !== initial.accountId) patch.accountId = v.accountId!
  if (v.amount !== initial.amount) patch.amount = v.amount!
  if (v.notes.trim() !== initial.notes) patch.notes = v.notes.trim()
  if (!transfer && v.payee?.name !== initial.payee?.name) {
    if (v.payee === null) patch.payeeId = null
    else if (v.payee.id !== null) patch.payeeId = v.payee.id
    else patch.payeeName = v.payee.name
  }
  const was = initial.category
  if (transfer) {
    const sourceChanged = currency(v.accountId) !== currency(initial.accountId)
    if (was?.type !== "transfer" || was.accountId !== transfer.accountId)
      patch.transferAccountId = transfer.accountId
    // Into an account in the source's currency, the other leg mirrors the
    // amount again, not what it received in the old one's.
    if (
      (patch.transferAccountId || sourceChanged) &&
      !t.transferKept &&
      currency(v.accountId) === currency(transfer.accountId) &&
      t.transferAmount !== null &&
      t.transferAmount !== -v.amount!
    )
      patch.amount = v.amount!
    if (v.budgetCategoryId !== initial.budgetCategoryId)
      patch.categoryId = v.budgetCategoryId
    if (
      transferAmount !== undefined &&
      (v.received !== initial.received ||
        (v.amount ?? 0) < 0 !== (initial.amount ?? 0) < 0 ||
        patch.transferAccountId ||
        sourceChanged)
    )
      patch.transferAmount = transferAmount
  } else {
    if (was?.type === "transfer") patch.transferAccountId = null
    const id = v.category?.type === "category" ? v.category.id : null
    if (id !== t.categoryId) patch.categoryId = id
  }
  return Object.keys(patch).length ? { from: t, patch } : null
}

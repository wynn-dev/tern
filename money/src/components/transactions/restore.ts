// What Undo of a delete can put back, decided before the entries go.
import type { NewTransaction, Transaction } from "@/shared/types"

/** Bytes: the server takes at most 65,536 in one request, with what goes around the entries. */
const MOST = 60_000

/** Nothing on it came from a bank, a file or a link: typing it again gives the same entry. */
const plain = (t: Transaction) =>
  !t.startingBalance &&
  !t.transferKept &&
  t.importedId === null &&
  t.importedPayee === null &&
  t.bookedDate === null

/** The transfer legs that go with `rows` although they aren't among them. */
export const legsToo = (rows: Transaction[]) => {
  const ids = new Set(rows.map((t) => t.id))
  return rows.flatMap((t) =>
    t.transferId && !t.transferKept && !ids.has(t.transferId)
      ? [t.transferId]
      : []
  )
}

/**
 * The entries that put `rows` back as they were, a transfer once, or null when
 * that can't be done: Tern takes no bank details from a page, so an entry that
 * has them can't come back the way it was. `legs` are those of `legsToo`.
 */
export function restorable(
  rows: Transaction[],
  legs: Transaction[]
): NewTransaction[] | null {
  const all = new Map([...rows, ...legs].map((t) => [t.id, t]))
  const seen = new Set<number>()
  const again: NewTransaction[] = []
  for (const t of rows) {
    if (seen.has(t.id)) continue
    seen.add(t.id)
    if (!plain(t)) return null
    const base = { date: t.date, notes: t.notes, status: t.status }
    if (t.transferId === null) {
      const { accountId, amount, payeeId, categoryId } = t
      again.push({ ...base, accountId, amount, payeeId, categoryId })
      continue
    }
    const other = all.get(t.transferId)
    if (
      !other ||
      !plain(other) ||
      other.transferId !== t.id ||
      other.date !== t.date ||
      other.notes !== t.notes ||
      other.status !== t.status
    )
      return null
    seen.add(other.id)
    // A leg's category is given with the leg that has it.
    const [from, to] = other.categoryId === null ? [t, other] : [other, t]
    if (to.categoryId !== null) return null
    again.push({
      ...base,
      accountId: from.accountId,
      amount: from.amount,
      categoryId: from.categoryId,
      transferAccountId: to.accountId,
      transferAmount: to.amount,
    })
  }
  const bytes = new TextEncoder().encode(JSON.stringify(again)).length
  return bytes > MOST ? null : again
}

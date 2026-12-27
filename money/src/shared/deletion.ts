// What a delete was confirmed on, so the server deletes nothing if any of it
// has changed since.
import type { Transaction } from "./types"

/** What `deletionCheck` makes. */
export const DELETION_CHECK = /^[0-9a-f]{14}$/

/**
 * A short fingerprint of the entries a delete takes: those named and each
 * transfer leg that goes with one. Their order, and one given twice, make no
 * difference. It tells an accidental change, not a forged one, and its size is
 * fixed, so it fits the request however many entries there are.
 */
export function deletionCheck(entries: Transaction[]): string {
  const byId = new Map(entries.map((t) => [t.id, t]))
  const text = JSON.stringify(
    [...byId.values()]
      .sort((a, b) => a.id - b.id)
      .map((t) => [
        t.id,
        t.accountId,
        t.date,
        t.amount,
        t.notes,
        t.status,
        t.categoryId,
        t.payeeId,
        t.transferId,
        t.transferAccountId,
        t.transferAmount,
        t.transferKept,
        t.startingBalance,
        t.importedId,
        t.importedPayee,
        t.bookedDate,
      ])
  )
  // cyrb53, as a page over plain http has no crypto.subtle
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, "0")
}

// The app's own copy of money/src/shared/deletion.ts: its bundle takes only types from outside this folder. The server
// refuses a delete whose check it would write differently, so deletion.test.ts holds the two to the same answers.
import type { Transaction } from "../../../money/src/shared/types";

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

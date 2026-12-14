import type { TransactionPage, TransactionScope } from "@/shared/types"

/** Kept, dimmed rows have left the server's uncategorised set. Don't skip
 * their replacements when loading another page of the review queue. */
export function nextOffset(
  last: TransactionPage,
  pages: TransactionPage[],
  offset: number,
  uncategorized?: boolean
) {
  if (!last.items.length || offset + last.items.length >= last.total)
    return undefined
  return pages.reduce(
    (n, p) =>
      n +
      (uncategorized
        ? p.items.filter((t) => t.categoryId === null).length
        : p.items.length),
    0
  )
}

/** Spending reports and budget activity show money out as positive. Retain the
 * sign of a net refund; cash flow and income already use the ledger's sign. */
export function scopeAmount(scope: TransactionScope, net: number) {
  return scope === "income" || scope === "cash" || net === 0 ? net : -net
}

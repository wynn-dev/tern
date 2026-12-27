import { useQuery } from "@tanstack/react-query"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { payeeText } from "./parts"
import { readEntries } from "./queries"
import { legsToo, restorable } from "./restore"
import type { NewTransaction, Transaction } from "@/shared/types"

/** A bank's own entry, which a later sync skips once it is deleted. */
const fromBank = (t: Transaction) => /^(er|h|pend):/.test(t.importedId ?? "")

export function DeleteDialog({
  rows,
  onCancel,
  onDelete,
}: {
  rows: Transaction[]
  onCancel: () => void
  /** Gets what puts the entries back, or null when nothing can, and the other legs that go. */
  onDelete: (again: NewTransaction[] | null, legs: Transaction[]) => void
}) {
  const selected = new Set(rows.map((t) => t.id))
  const other = rows.filter((t) => t.transferId && !selected.has(t.transferId))
  const extra = other.filter((t) => !t.transferKept).length
  const total = rows.length + extra
  const legIds = legsToo(rows)
  const read = useQuery({
    queryKey: ["transactions", "legs", legIds],
    queryFn: ({ signal }) => readEntries(legIds, signal),
    enabled: legIds.length > 0,
    gcTime: 0,
  })
  // What is deleted is what was read before Delete was pressed, or nothing.
  const legs = legIds.length ? read.data?.filter((leg) => leg !== null) : []
  const again = legs ? restorable(rows, legs) : null
  const facts = [
    extra > 0 &&
      `Also deletes ${extra} matching transfer ${extra === 1 ? "entry" : "entries"} in other accounts.`,
    other.length > extra &&
      "Separately recorded transfer entries will stay, unlinked.",
    rows.some(fromBank) && "Deleted bank entries won't return on sync.",
    legs && !again && "This can't be undone.",
  ].filter(Boolean)
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Delete {total === 1 ? "this transaction" : `${total} transactions`}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {rows.length === 1
              ? `${payeeText(rows[0]) || "Transaction"}, ${rows[0].accountName}`
              : `${rows.length} selected`}
            {facts.length > 0 && (
              <span className="mt-1 block">{facts.join(" ")}</span>
            )}
          </AlertDialogDescription>
          {!legs && read.isError && (
            <p role="alert" className="text-[13px] text-negative">
              Couldn’t read the matching transfer{" "}
              {legIds.length === 1 ? "entry" : "entries"}, so nothing can be
              deleted yet.{" "}
              <button
                type="button"
                disabled={read.isFetching}
                onClick={() => void read.refetch()}
                className="rounded-sm font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
              >
                Try again
              </button>
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={!legs}
            onClick={() => legs && onDelete(again, legs)}
          >
            {total === 1 ? "Delete" : `Delete ${total}`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

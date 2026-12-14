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
import type { Transaction } from "@/shared/types"

export function DeleteDialog({
  rows,
  onCancel,
  onDelete,
}: {
  rows: Transaction[]
  onCancel: () => void
  onDelete: () => void
}) {
  const selected = new Set(rows.map((t) => t.id))
  const other = rows.filter((t) => t.transferId && !selected.has(t.transferId))
  const extra = other.filter((t) => !t.transferKept).length
  const total = rows.length + extra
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
              ? `${payeeText(rows[0]) || "Transaction"} · ${rows[0].accountName}`
              : `${rows.length} selected`}
            {extra > 0 &&
              ` plus ${extra} matching transfer ${extra === 1 ? "entry" : "entries"} in other accounts.`}
            {other.length > extra &&
              " Separately recorded transfer entries will stay, unlinked."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDelete}>
            Delete {total}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

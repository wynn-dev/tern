import { useRef, useState } from "react"
import { CheckIcon, Undo2Icon } from "lucide-react"
import { CategoryList } from "@/components/category-picker"
import { Money } from "@/components/money"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { formatDate } from "@/lib/format"
import { payeeText } from "./parts"
import { entryNow, useUpdateTransactions } from "./queries"
import type { Account, Transaction } from "@/shared/types"

/** A bounded pass through the loaded matches. Keep the queue stable while
 * saving, even if an edit moves a row out of the report that led here. */
export function Review({
  queue,
  accounts,
  onClose,
}: {
  queue: Transaction[]
  accounts: Map<number, Account>
  onClose: () => void
}) {
  const [index, setIndex] = useState(0)
  const [done, setDone] = useState<{ index: number; saved: Transaction }[]>([])
  // Entries found changed on the way, as they are now.
  const [now, setNow] = useState<Record<number, Transaction>>({})
  const last = done.at(-1)
  const t = now[index] ?? queue[index]
  const account = t && accounts.get(t.accountId)
  const update = useUpdateTransactions()
  const locked = useRef(false)
  const move = (to: number) => {
    update.reset()
    setIndex(to)
  }
  const assign = (
    at: number,
    categoryId: number | null,
    from = now[at] ?? queue[at]
  ) => {
    if (locked.current) return
    locked.current = true
    update.mutate(
      { ids: [from.id], patch: { categoryId }, keep: true, from },
      {
        onSuccess: ([saved]) => {
          if (categoryId === null) {
            setDone(done.slice(0, -1))
            move(at)
          } else {
            setDone([
              ...done,
              { index: at, saved },
            ])
            move(at + 1)
          }
        },
        onError: (error) => {
          const current = entryNow(error)
          if (current) setNow({ ...now, [at]: current })
        },
        onSettled: () => {
          locked.current = false
        },
      }
    )
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !locked.current) onClose()
      }}
    >
      <DialogContent
        className="flex max-h-[92dvh] min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-md"
        onClickCapture={(e) => {
          if (e.detail > 1) e.stopPropagation()
        }}
      >
        <DialogTitle className="flex h-12 shrink-0 items-center gap-2 px-5 pr-12 text-sm">
          Review categories
          <span className="ml-auto font-normal text-muted-foreground tabular-nums">
            {Math.min(index + 1, queue.length)} of {queue.length}
          </span>
        </DialogTitle>
        <div className="h-0.5 shrink-0 bg-muted">
          <div
            className="h-full bg-ink"
            style={{ width: `${(index / queue.length) * 100}%` }}
          />
        </div>
        {t && account ? (
          <>
            <div
              aria-live="polite"
              className="flex h-28 shrink-0 flex-col gap-1 overflow-y-auto px-5 py-3"
            >
              <div className="flex shrink-0 items-baseline justify-between gap-3 text-lg font-medium tracking-tight sm:text-figure">
                <span className="truncate" title={payeeText(t)}>
                  {payeeText(t) || "No payee"}
                </span>
                <Money cents={t.amount} currency={account.currency} signed />
              </div>
              <DialogDescription className="shrink-0 truncate">
                {formatDate(t.date)} · {t.accountName}
                {t.status === "pending" && " · Pending"}
              </DialogDescription>
              {t.notes && <p className="text-sm wrap-anywhere">{t.notes}</p>}
            </div>
            <div
              className="mx-2 h-[min(21rem,47dvh)] min-h-0"
              aria-busy={update.isPending}
            >
              <CategoryList
                key={t.id}
                reviewing
                autoFocus
                value={null}
                onSelect={(choice) => {
                  if (choice.type === "category") assign(index, choice.id)
                }}
              />
            </div>
          </>
        ) : t ? (
          <DialogDescription role="alert" className="p-5">
            Account unavailable. Skip this entry or return to the ledger.
          </DialogDescription>
        ) : (
          <div className="flex flex-col items-center gap-3 py-12" role="status">
            <CheckIcon className="size-6 text-ink" />
            <DialogDescription className="text-base text-foreground">
              {done.length} categorised
              {index > done.length && ` · ${index - done.length} skipped`}
            </DialogDescription>
          </div>
        )}
        {update.error && (
          <p role="alert" className="px-5 py-2 text-negative">
            {entryNow(update.error)
              ? "This entry changed elsewhere. This is how it is now."
              : `Couldn’t save. ${update.error.message}`}
          </p>
        )}
        <div className="flex shrink-0 items-center gap-2 border-t border-rule px-3 py-2 max-md:[&>button]:h-10">
          {last && (
            <Button
              variant="ghost"
              disabled={update.isPending}
              className="min-w-0 shrink"
              onClick={() => assign(last.index, null, last.saved)}
            >
              <Undo2Icon />
              <span className="truncate">Undo {last.saved.categoryName ?? "category"}</span>
            </Button>
          )}
          {update.isPending && <Spinner />}
          {t ? (
            <Button
              disabled={update.isPending}
              variant="ghost"
              className="ml-auto"
              onClick={() => move(index + 1)}
            >
              Skip
            </Button>
          ) : (
            <Button
              disabled={update.isPending}
              className="ml-auto"
              onClick={onClose}
            >
              Done
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

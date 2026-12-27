// The editable pieces of a budget row, shared by the table and the open category.
import { useEffect, useRef, useState } from "react"
import { Link } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { entries, planText, readPlan } from "./planning"
import { useAssign } from "./queries"
import { Money } from "@/components/money"
import { PlanInput } from "@/components/amount-input"
import { Button } from "@/components/ui/button"
import { queries } from "@/lib/api"
import type { BudgetCategory, BudgetMonth } from "@/shared/types"
import { cn } from "@/lib/utils"
import { addMonths, formatMonthShort, formatMoney } from "@/lib/format"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

/**
 * A one-line text input that saves on Enter and cancels on Esc or blur. `onSave` gets the text; return false to keep editing.
 */
export function InlineInput({
  initial,
  onSave,
  onCancel,
  className,
  ...props
}: {
  initial: string
  onSave: (text: string) => boolean | void
  onCancel: () => void
  className?: string
  "aria-label": string
  inputMode?: "decimal" | "text"
  placeholder?: string
}) {
  const [text, setText] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    // After the menu that opened it has closed and let go of focus.
    const timer = setTimeout(() => {
      ref.current?.focus()
      ref.current?.select()
    }, 0)
    return () => clearTimeout(timer)
  }, [])
  const save = () => {
    if (done.current) return
    if (onSave(text) === false) return
    done.current = true
  }
  return (
    <input
      ref={ref}
      autoComplete="off"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === "Enter") {
          e.preventDefault()
          save()
        } else if (e.key === "Escape") {
          e.preventDefault()
          e.stopPropagation()
          done.current = true
          onCancel()
        }
      }}
      onBlur={() => {
        if (!done.current) {
          done.current = true
          onCancel()
        }
      }}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30",
        className
      )}
      {...props}
    />
  )
}

type CellProps = {
  month: BudgetMonth
  category: BudgetCategory
  currency: string
}

export function AssignedCell({
  symbol = false,
  ...props
}: CellProps & { symbol?: boolean }) {
  const { category, currency } = props
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-edit-plan=""
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
            const table = event.currentTarget.closest("[role=table]")
            if (!table) return
            const editors = Array.from(
              table.querySelectorAll<HTMLButtonElement>("[data-edit-plan]")
            )
            const next =
              editors[
                editors.indexOf(event.currentTarget) +
                  (event.key === "ArrowDown" ? 1 : -1)
              ]
            if (next) {
              event.preventDefault()
              next.focus()
              next.scrollIntoView({ block: "nearest" })
            }
          }}
          aria-keyshortcuts="ArrowDown ArrowUp"
          aria-label={`Planned for ${category.name}: ${formatMoney(category.budgeted, currency)}. Edit`}
          className={cn(
            "relative -mr-1.5 min-h-8 w-[calc(100%+0.375rem)] scroll-mt-12 scroll-mb-20 rounded-md pr-1.5 text-right tabular-nums underline decoration-border underline-offset-4 outline-none hover:bg-accent hover:decoration-current focus-visible:ring-2 focus-visible:ring-brand max-md:min-h-11",
            category.budgeted === 0 && "text-muted-foreground"
          )}
        >
          <Money
            cents={category.budgeted}
            currency={currency}
            symbol={symbol}
            className="whitespace-normal"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="w-[min(20rem,calc(100vw-1.5rem))] p-4"
      >
        <EditPlan {...props} onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}

function EditPlan({
  month,
  category,
  currency,
  onDone,
}: CellProps & { onDone: () => void }) {
  const assign = useAssign(month.month)
  const previous = addMonths(month.month, -1)
  const prior = useQuery({
    ...queries.budget(previous),
    enabled: !!month.firstMonth && month.firstMonth <= previous,
  })
  const last = prior.data?.groups
    .flatMap((g) => g.categories)
    .find((c) => c.id === category.id)
  const [text, setText] = useState(() =>
    category.budgeted ? planText(category.budgeted, currency) : ""
  )
  const amount = readPlan(text, currency)
  const delta = (amount ?? category.budgeted) - category.budgeted
  const money = (n: number) => <Money cents={n} currency={currency} />
  const quick = (label: string, value: number) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-9"
      onClick={() => setText(planText(value, currency))}
    >
      {label} {money(value)}
    </Button>
  )
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (amount === null || assign.isPending) return
        if (delta !== 0)
          assign.mutate({
            categoryId: category.id,
            amount,
            previous: category.budgeted,
          })
        onDone()
      }}
    >
      <label className="grid gap-2 font-medium wrap-anywhere">
        {category.name} in {formatMonthShort(month.month)}
        <PlanInput
          aria-label={`Planned for ${category.name}`}
          currency={currency}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={amount === null}
        />
      </label>
      <div className="flex flex-wrap gap-1 empty:hidden">
        {last &&
          last.budgeted !== category.budgeted &&
          quick(formatMonthShort(previous), last.budgeted)}
        {category.available < 0 &&
          quick("Break even:", category.budgeted - category.available)}
      </div>
      {amount === null ? (
        <p role="alert" className="text-negative">
          Enter a valid {currency} amount.
        </p>
      ) : (
        <dl
          aria-live="polite"
          className="grid grid-cols-[1fr_auto] gap-1 tabular-nums [&>dd]:text-right [&>dt]:text-muted-foreground"
        >
          <dt>Left in category</dt>
          <dd className={cn(category.available + delta < 0 && "text-negative")}>
            {money(category.available + delta)}
          </dd>
          <dt>Unallocated</dt>
          <dd className={cn(month.toBudget - delta < 0 && "text-negative")}>
            {money(month.toBudget - delta)}
          </dd>
          {month.goal && !category.outsideGoal && (
            <>
              <dt>Planned in goal</dt>
              <dd>{money(month.goal.planned + delta)}</dd>
            </>
          )}
        </dl>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={amount === null || assign.isPending}>
          {amount === 0 && delta ? "Clear plan" : "Save plan"}
        </Button>
      </div>
    </form>
  )
}

export function SpentLink({ month, category, currency }: CellProps) {
  const spent = 0 - category.activity
  return (
    <Link
      to="/transactions"
      search={entries(month.month, category.id)}
      aria-label={`${category.name} entries: ${formatMoney(spent, currency)} net used`}
      className={cn(
        "relative inline-flex min-h-8 drill items-center text-right",
        spent === 0 && "text-muted-foreground"
      )}
    >
      <Money
        cents={spent}
        currency={currency}
        symbol={false}
        className="whitespace-normal"
      />
    </Link>
  )
}

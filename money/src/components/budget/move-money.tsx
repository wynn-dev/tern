import { createContext, useContext, useState } from "react"
import { Slot } from "radix-ui"
import { ArrowDownUpIcon, ArrowRightIcon } from "lucide-react"
import { previewMove, useMoveMoney } from "./queries"
import type { ReactElement } from "react"
import type { BudgetCategory, BudgetMonth } from "@/shared/types"
import type { CategoryChoice } from "@/components/category-picker"
import { formatAmountInput, formatMoney, parseAmount } from "@/lib/format"
import { cn } from "@/lib/utils"
import { CategoryPicker } from "@/components/category-picker"
import { PlanInput } from "@/components/amount-input"
import { Button } from "@/components/ui/button"
import { Money } from "@/components/money"

/** Opens a move beside the table, from the button that asked for it. */
export const MoveContext = createContext<
  ((button: HTMLElement, category?: BudgetCategory) => void) | null
>(null)

export function MoveBudget({
  category,
  children,
}: {
  category?: BudgetCategory
  children: ReactElement
}) {
  const openMove = useContext(MoveContext)
  return (
    <Slot.Root onClick={(e) => openMove?.(e.currentTarget, category)}>
      {children}
    </Slot.Root>
  )
}

const unplanned = { type: "ready-to-assign" } as const
const id = (choice: CategoryChoice | null) =>
  choice?.type === "category" ? choice.id : null

function balance(month: BudgetMonth, choice: CategoryChoice | null) {
  if (choice?.type === "ready-to-assign")
    return { name: "Not planned yet", available: month.toBudget }
  return month.groups
    .flatMap((g) => g.categories)
    .find((c) => c.id === id(choice))
}

export function MoveMoney({
  month,
  category,
  currency,
  onDone,
}: {
  month: BudgetMonth
  category?: BudgetCategory
  currency: string
  onDone: () => void
}) {
  const selected = category && { type: "category" as const, id: category.id }
  const send = category && category.available > 0
  const [from, setFrom] = useState<CategoryChoice | null>(
    send && selected ? selected : unplanned
  )
  const [to, setTo] = useState<CategoryChoice | null>(
    send ? null : (selected ?? null)
  )
  const [text, setText] = useState(() =>
    category?.available ? formatAmountInput(category.available, currency) : ""
  )
  const [tried, setTried] = useState(false)
  const move = useMoveMoney(month.month)
  const money = (n: number) => (
    <Money cents={n} currency={currency} className="whitespace-normal" />
  )
  const source = balance(month, from)
  const target = balance(month, to)
  const amount = parseAmount(text, currency)
  const problem =
    !source || !target
      ? "Choose a source and destination."
      : id(from) === id(to)
        ? "Choose two different places."
        : !amount
          ? "Enter an amount above zero."
          : null
  const change = {
    fromCategoryId: id(from),
    toCategoryId: id(to),
    amount: amount ?? 0,
  }
  const after = problem ? month : previewMove(month, change)
  const remaining = balance(after, from)?.available
  const over = !problem && remaining !== undefined && remaining < 0
  const gap = Math.max(0, -(target?.available ?? 0))
  const quick = (label: string, value: number) => (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-9"
      onClick={() => setText(formatAmountInput(value, currency))}
    >
      {label} {money(value)}
    </Button>
  )
  const picker = (
    label: string,
    choice: CategoryChoice | null,
    onChange: (c: CategoryChoice) => void
  ) => (
    <div className="grid min-w-0 grid-cols-[3rem_minmax(0,1fr)] items-center gap-2">
      <label htmlFor={`move-${label}`} className="text-muted-foreground">
        {label}
      </label>
      <CategoryPicker
        id={`move-${label}`}
        value={choice}
        onChange={onChange}
        expensesOnly
        readyToAssign
        includeHidden
        recent={[]}
        placeholder="Choose category"
        className="h-10 min-w-0"
        trailing={(c) => {
          const row = balance(month, c)
          return (
            row && (
              <span className={cn(row.available < 0 && "text-negative")}>
                {money(row.available)}
              </span>
            )
          )
        }}
      />
    </div>
  )
  const preview = (choice: CategoryChoice | null) => {
    const before = balance(month, choice)
    const next = balance(after, choice)
    if (!before || !next) return null
    return (
      <>
        <dt className="min-w-0 wrap-anywhere">{before.name}</dt>
        <dd className="text-right wrap-anywhere text-muted-foreground">
          {money(before.available)}
        </dd>
        <ArrowRightIcon
          className="size-3.5 text-muted-foreground"
          aria-hidden
        />
        <dd
          className={cn(
            "text-right font-medium wrap-anywhere",
            next.available < 0 && "text-negative"
          )}
        >
          {money(next.available)}
        </dd>
      </>
    )
  }
  return (
    <form
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault()
        setTried(true)
        if (problem || !source || !target || !amount || move.isPending) return
        move.mutate({
          ...change,
          toast: `Moved ${formatMoney(amount, currency)} of budget from ${source.name} to ${target.name}`,
        })
        onDone()
      }}
    >
      <div className="relative grid gap-5">
        {picker("From", from, setFrom)}
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Swap source and destination"
          className="absolute top-1/2 left-0 size-9 -translate-y-1/2"
          onClick={() => {
            setFrom(to)
            setTo(from)
          }}
        >
          <ArrowDownUpIcon />
        </Button>
        {picker("To", to, setTo)}
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="move-amount" className="font-medium">
          Amount
        </label>
        <PlanInput
          currency={currency}
          id="move-amount"
          autoFocus={!!category}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={(text !== "" || tried) && !amount}
        />
        <div className="-mx-2 flex flex-wrap justify-end empty:hidden">
          {gap > 0 && gap !== amount && quick("Cover", gap)}
          {source &&
            source.available > 0 &&
            source.available !== amount &&
            (!gap || source.available < gap) &&
            quick("Use all", source.available)}
        </div>
      </div>
      {source && target && id(from) !== id(to) && (
        <div aria-live="polite" className="grid gap-2 border-t pt-4">
          <dl className="grid grid-cols-[minmax(25%,1fr)_auto_auto_auto] items-baseline gap-x-1.5 gap-y-2 text-[13px] tabular-nums @md:gap-x-3 @md:text-sm">
            <dt className="text-kicker">Left</dt>
            <dd className="text-right text-kicker">Now</dd>
            <span />
            <dd className="text-right text-kicker">After</dd>
            {preview(from)}
            {preview(to)}
          </dl>
          {after.goal &&
            month.goal &&
            after.goal.planned !== month.goal.planned && (
              <p className="text-[13px] text-muted-foreground">
                Planned in goal: {money(month.goal.planned)} →{" "}
                {money(after.goal.planned)}. Goal spending stays the same.
              </p>
            )}
          {over && (
            <label
              key={`${id(from)}:${id(to)}:${remaining}`}
              className="flex items-start gap-2 py-1 wrap-anywhere text-negative"
            >
              <input
                type="checkbox"
                required
                className="mt-0.5 size-4 shrink-0"
              />
              <span>
                {from?.type === "ready-to-assign" ? (
                  <>Overallocate by {money(-remaining)}</>
                ) : (
                  <>
                    Leave {source.name} {money(-remaining)} short
                  </>
                )}
              </span>
            </label>
          )}
        </div>
      )}
      {tried && problem && (
        <p role="alert" className="text-negative">
          {problem}
        </p>
      )}
      <div className="mt-2 flex items-center justify-end gap-2 border-t pt-4">
        <Button
          type="button"
          variant="ghost"
          className="max-md:h-11"
          onClick={onDone}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={move.isPending} className="max-md:h-11">
          {!problem && gap === amount ? <>Cover {money(gap)}</> : "Move budget"}
        </Button>
      </div>
    </form>
  )
}

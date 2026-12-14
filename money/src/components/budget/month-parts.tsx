import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { ChevronDownIcon, PencilIcon } from "lucide-react"
import { useCoverOverspending, useSetGoal } from "./queries"
import { carry, entries, shortfalls } from "./planning"
import { BudgetEditor } from "./budget-editor"
import { MoveBudget } from "./move-money-dialog"
import type { BudgetMonth, MonthGoal } from "@/shared/types"
import { cn } from "@/lib/utils"
import {
  addMonths,
  formatMonth,
  formatAmountInput,
  parseAmount,
} from "@/lib/format"
import { Button } from "@/components/ui/button"
import { PlanInput } from "@/components/amount-input"
import { Figure, Meter } from "@/components/page"
import { Money } from "@/components/money"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

type MonthProps = { month: BudgetMonth; currency: string }

export function MonthSummary({
  month,
  currency,
  onGoal,
}: MonthProps & { onGoal: () => void }) {
  const money = (n: number) => (
    <Money cents={n} currency={currency} className="whitespace-normal" />
  )
  const [expanded, setExpanded] = useState(false)
  const { toBudget, goal } = month
  const ids = month.groups.flatMap((g) => g.categories.map((c) => c.id))
  const figures = [
    ["Carried in", carry(month)],
    ["Planned", month.budgeted],
    ["Net used", 0 - month.activity],
    ["Left", month.available],
  ] as const
  return (
    <section
      aria-label="Monthly plan"
      className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-3 pt-2 pb-4 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @3xl:items-center @3xl:py-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="group flex max-w-full flex-col items-start gap-1 text-left"
              title="How the unallocated budget is calculated"
            >
              <span className="flex items-center gap-1 text-kicker group-hover:text-foreground">
                {toBudget < 0
                  ? "Overallocated"
                  : toBudget === 0 && month.firstMonth
                    ? "Everything planned"
                    : "Not planned yet"}{" "}
                <ChevronDownIcon className="size-3.5" />
              </span>
              <Money
                cents={Math.abs(toBudget)}
                currency={currency}
                className={cn(
                  "text-display wrap-anywhere whitespace-normal",
                  toBudget < 0 && "text-negative"
                )}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-[min(21rem,calc(100vw-2rem))] gap-3 p-4"
          >
            <h2 className="text-title">Not planned yet</h2>
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 text-sm tabular-nums [&>dd]:text-right [&>dt]:text-muted-foreground">
              <dt>Previous unallocated</dt>
              <dd>
                {money(
                  toBudget +
                    month.budgeted -
                    month.income +
                    month.lastMonthOverspent
                )}
              </dd>
              {month.lastMonthOverspent > 0 && (
                <>
                  <dt>Last month’s shortfall</dt>
                  <dd>{money(-month.lastMonthOverspent)}</dd>
                </>
              )}
              <dt>Money in</dt>
              <dd>
                <Money cents={month.income} currency={currency} signed />
              </dd>
              <dt>New allocations</dt>
              <dd>{money(0 - month.budgeted)}</dd>
              <dt>Unallocated</dt>
              <dd className="font-medium">{money(toBudget)}</dd>
            </dl>
            <p className="text-[13px] text-muted-foreground">
              This is a budget balance, not an account balance. Carryover stays
              with its category.
            </p>
          </PopoverContent>
        </Popover>
        <Button
          variant="ghost"
          className="h-10 text-[13px] text-muted-foreground @sm:hidden"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          Breakdown <ChevronDownIcon className={cn(expanded && "rotate-180")} />
        </Button>
      </div>
      <div className={cn("min-w-0 space-y-2 @sm:block", !expanded && "hidden")}>
        <div className="grid grid-cols-2 gap-3 @lg:flex @lg:flex-wrap @lg:justify-end @lg:gap-x-5 @4xl:gap-x-7">
          {figures.map(([label, amount]) => (
            <Figure
              key={label}
              align="end"
              label={label}
              className={
                label === "Left"
                  ? "[&_.text-figure]:font-semibold"
                  : "text-muted-foreground"
              }
              value={
                label === "Net used" && ids.length ? (
                  <Link
                    to="/transactions"
                    className="drill"
                    search={entries(month.month, ids)}
                  >
                    {money(amount)}
                  </Link>
                ) : (
                  money(amount)
                )
              }
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] text-muted-foreground @3xl:justify-end">
          <span>
            Money in{" "}
            <span className="text-foreground tabular-nums">
              {money(month.income)}
            </span>
          </span>
          <Popover>
            <PopoverTrigger className="flex min-h-7 items-center gap-1 hover:text-foreground">
              How it adds up <ChevronDownIcon className="size-3.5" />
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="max-h-(--radix-popover-content-available-height) w-[min(22rem,calc(100vw-2rem))] overflow-auto p-4 text-sm"
            >
              <p>
                Left = positive carryover + this month’s plan − net used,
                including hidden categories.
              </p>
              <p>
                Net used counts entries in budget categories, including
                transfers to off-budget accounts. Refunds reduce it.
              </p>
              <p>
                Shortfalls reduce next month’s unallocated budget instead of
                carrying over.
              </p>
              {goal && (
                <p>
                  Goal spending includes uncategorized entries, not transfers or
                  excluded categories. The plan in goal is {money(goal.planned)}
                  {goal.planned > goal.amount && (
                    <> ({money(goal.planned - goal.amount)} above target)</>
                  )}
                  .
                </p>
              )}
            </PopoverContent>
          </Popover>
          {!goal && (
            <button
              className="min-h-7 font-medium text-foreground underline-offset-4 hover:underline"
              onClick={onGoal}
            >
              Set monthly goal
            </button>
          )}
        </div>
      </div>
      {goal && (
        <div className="flex flex-col gap-1 pt-1 text-[13px] @sm:text-sm @3xl:col-span-2 @3xl:flex-row @3xl:items-center @3xl:gap-5">
          <div className="flex flex-wrap items-center gap-x-1 @[21rem]:gap-x-1.5">
            <button
              type="button"
              title="Edit monthly goal"
              onClick={onGoal}
              className="inline-flex min-h-9 items-center gap-1 font-medium hover:underline"
            >
              Goal {money(goal.amount)}{" "}
              <PencilIcon className="hidden size-3 text-muted-foreground @[21rem]:block" />
            </button>
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
            <Link
              to="/transactions"
              search={entries(month.month)}
              className="drill"
            >
              {goal.spent < 0 ? "net credit" : "spent"}{" "}
              {money(Math.abs(goal.spent))}
            </Link>
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
            <span
              className={cn("font-medium", goal.left < 0 && "text-negative")}
            >
              {money(Math.abs(goal.left))}{" "}
              {goal.left < 0 ? "over goal" : "left"}
            </span>
          </div>
          <Meter
            className="max-w-56 @3xl:w-44"
            value={Math.max(0, goal.spent)}
            max={goal.amount}
            label="Monthly goal used"
          />
        </div>
      )}
      {!month.firstMonth && (
        <p className="text-sm text-muted-foreground @3xl:col-span-2">
          No entries in on-budget accounts yet. You can still plan by category.
        </p>
      )}
    </section>
  )
}

export function Shortfalls({
  month,
  currency,
  over,
  onToggle,
}: MonthProps & { over: boolean; onToggle: (categoryId?: number) => void }) {
  const cover = useCoverOverspending(month.month)
  const rows = shortfalls(month)
  if (!rows.length && !over) return null
  const shortage = month.overspent - Math.max(0, month.toBudget)
  const money = (n: number) => (
    <Money cents={n} currency={currency} className="whitespace-normal" />
  )
  return (
    <section className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-rule py-3 text-sm">
      <div className="min-w-0">
        {rows.length ? (
          <>
            <p className="font-medium wrap-anywhere">
              <span className="text-negative tabular-nums">
                {money(month.overspent)} short
              </span>{" "}
              · {rows.length === 1 ? rows[0].name : `${rows.length} categories`}
            </p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              {shortage > 0 ? (
                <>{money(shortage)} more needed to cover from unallocated.</>
              ) : (
                <>
                  Uncovered, it comes out of{" "}
                  {formatMonth(addMonths(month.month, 1))}.
                </>
              )}
            </p>
          </>
        ) : (
          <p>No categories over plan.</p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="h-11 @lg:h-8"
          onClick={() =>
            onToggle(!over && rows.length === 1 ? rows[0].id : undefined)
          }
        >
          {over ? "All categories" : "Review shortfalls"}
        </Button>
        {rows.length > 0 &&
          (shortage > 0 ? (
            <MoveBudget category={rows[0]}>
              <Button variant="outline" size="sm" className="h-11 @lg:h-8">
                Choose source
              </Button>
            </MoveBudget>
          ) : (
            <Button
              size="sm"
              className="h-11 @lg:h-8"
              onClick={() => cover.mutate()}
              disabled={cover.isPending}
            >
              Cover {rows.length > 1 ? "all" : money(month.overspent)}
            </Button>
          ))}
      </div>
    </section>
  )
}

export function GoalDialog({
  open,
  onOpenChange,
  goal,
  currency,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  goal: MonthGoal | null
  currency: string
}) {
  const setGoal = useSetGoal()
  const [invalid, setInvalid] = useState(false)
  const save = (amount: number | null) => {
    if (amount !== (goal?.amount ?? null))
      setGoal.mutate({ amount, previous: goal?.amount ?? null })
    onOpenChange(false)
  }
  return (
    <BudgetEditor
      title="Monthly spending goal"
      description="One target for every month. This doesn’t change your allocations. Exclude a category in its options."
      open={open}
      onOpenChange={(next) => {
        setInvalid(false)
        onOpenChange(next)
      }}
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          const amount = parseAmount(
            String(new FormData(e.currentTarget).get("goal")),
            currency
          )
          if (!amount) setInvalid(true)
          else save(amount)
        }}
      >
        <PlanInput
          aria-label="Monthly goal"
          name="goal"
          currency={currency}
          defaultValue={goal ? formatAmountInput(goal.amount, currency) : ""}
          aria-invalid={invalid}
          onChange={() => setInvalid(false)}
        />
        {invalid && (
          <p role="alert" className="text-negative">
            Enter an amount above zero.
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rule pt-4">
          {goal && (
            <Button
              type="button"
              variant="ghost"
              className="mr-auto h-11 md:h-9"
              onClick={() => save(null)}
            >
              Remove goal
            </Button>
          )}
          <Button
            type="submit"
            className="h-11 md:h-9"
            disabled={setGoal.isPending}
          >
            Save goal
          </Button>
        </div>
      </form>
    </BudgetEditor>
  )
}

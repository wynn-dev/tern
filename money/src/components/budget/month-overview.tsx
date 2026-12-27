import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { ChevronDownIcon } from "lucide-react"
import { useCoverOverspending, useSetGoal } from "./queries"
import { carry, entries, shortfalls } from "./planning"
import { MoveBudget } from "./move-money"
import type { ReactNode } from "react"
import type { BudgetMonth, MonthGoal } from "@/shared/types"
import { cn } from "@/lib/utils"
import {
  addMonths,
  formatAmountInput,
  formatMonth,
  parseAmount,
} from "@/lib/format"
import { Button } from "@/components/ui/button"
import { PlanInput } from "@/components/amount-input"
import { Meter } from "@/components/page"
import { Money } from "@/components/money"

type MonthProps = { month: BudgetMonth; currency: string }

/**
 * What the month comes to: what is still to plan and how that adds up, what
 * went over, the four figures every category shares, and the goal. In one
 * column over the table (`stacked`) only what needs an answer stands open.
 */
export function MonthOverview({
  month,
  currency,
  over,
  onOver,
  editingGoal,
  onEditGoal,
  stacked,
}: MonthProps & {
  over: boolean
  onOver: (over: boolean) => void
  editingGoal: boolean
  onEditGoal: (editing: boolean) => void
  stacked: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const { toBudget, goal } = month
  const money = (n: number) => <Money cents={n} currency={currency} />
  const ids = month.groups.flatMap((g) => g.categories.map((c) => c.id))
  const open = !stacked || expanded
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-2 pt-5 max-md:pt-1">
        <p className="text-display wrap-anywhere">
          <span className={cn(toBudget < 0 && "text-negative")}>
            {money(Math.abs(toBudget))}
          </span>
        </p>
        <span className="text-sm text-muted-foreground">
          {toBudget < 0
            ? "planned beyond what you have"
            : toBudget === 0 && month.firstMonth
              ? "left to plan, all of it has a place"
              : "not planned yet"}
        </span>
        {stacked && (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto text-muted-foreground max-md:h-10"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            Breakdown{" "}
            <ChevronDownIcon className={cn(expanded && "rotate-180")} />
          </Button>
        )}
      </div>
      {open && (
        <>
          <dl className="mt-3 text-sm">
            <Sum label="Not planned before">
              {money(
                toBudget +
                  month.budgeted -
                  month.income +
                  month.lastMonthOverspent
              )}
            </Sum>
            {month.lastMonthOverspent > 0 && (
              <Sum
                label={`Short in ${formatMonth(addMonths(month.month, -1))}`}
              >
                {money(-month.lastMonthOverspent)}
              </Sum>
            )}
            <Sum label="Money in">
              <Money cents={month.income} currency={currency} signed />
            </Sum>
            <Sum label="Planned this month">{money(0 - month.budgeted)}</Sum>
          </dl>
          <p className="mt-2 text-[12px] leading-[18px] text-muted-foreground">
            This is a budget balance, not an account balance. What a category
            has left stays with it.
          </p>
        </>
      )}
      <Shortfalls
        month={month}
        currency={currency}
        over={over}
        onOver={onOver}
        stacked={stacked}
      />
      {open && (
        <Section title="All categories">
          <dl className="text-sm">
            <Sum label="Carried in">{money(carry(month))}</Sum>
            <Sum label="Planned">{money(month.budgeted)}</Sum>
            <Sum label="Net used">
              {ids.length ? (
                <Link
                  to="/transactions"
                  className="drill"
                  search={entries(month.month, ids)}
                >
                  {money(0 - month.activity)}
                </Link>
              ) : (
                money(0 - month.activity)
              )}
            </Sum>
            <Sum label="Left" strong>
              {money(month.available)}
            </Sum>
          </dl>
          <p className="mt-2 text-[12px] leading-[18px] text-muted-foreground">
            Left is what was carried in and planned, less net used, hidden
            categories included. Net used counts entries in these categories and
            transfers to accounts outside the budget; refunds reduce it. A
            shortfall comes out of next month’s money instead of carrying over.
          </p>
        </Section>
      )}
      {editingGoal ? (
        <Section title="Monthly goal">
          <GoalForm
            goal={goal}
            currency={currency}
            onDone={() => onEditGoal(false)}
          />
        </Section>
      ) : goal ? (
        <Section
          title="Monthly goal"
          action={
            <Quiet label="Edit monthly goal" onClick={() => onEditGoal(true)}>
              Edit
            </Quiet>
          }
        >
          <p className="text-[13px] text-muted-foreground">
            <Link
              to="/transactions"
              search={entries(month.month)}
              className="drill text-figure text-foreground"
            >
              {money(Math.abs(goal.spent))}
            </Link>{" "}
            {goal.spent < 0 ? "net credit" : "spent"} of {money(goal.amount)}
          </p>
          <Meter
            className="my-2"
            value={Math.max(0, goal.spent)}
            max={goal.amount}
            label="Monthly goal used"
          />
          <p className="flex flex-wrap justify-between gap-x-4 text-[13px] text-muted-foreground">
            <span className={cn(goal.left < 0 && "text-negative")}>
              {money(Math.abs(goal.left))}{" "}
              {goal.left < 0 ? "over goal" : "left"}
            </span>
            <span className={cn(goal.planned > goal.amount && "text-negative")}>
              {money(goal.planned)} planned
              {goal.planned > goal.amount && ", more than the goal"}
            </span>
          </p>
          {open && (
            <p className="mt-2 text-[12px] leading-[18px] text-muted-foreground">
              Counts entries without a category too, not transfers or categories
              kept out of the goal.
            </p>
          )}
        </Section>
      ) : (
        open && (
          <Section title="Monthly goal">
            <div className="flex items-center justify-between gap-4 text-[13px] text-muted-foreground">
              <p>One amount to stay under every month.</p>
              <Button
                variant="outline"
                size="sm"
                className="max-md:h-10"
                onClick={() => onEditGoal(true)}
              >
                Set a goal
              </Button>
            </div>
          </Section>
        )
      )}
      {!month.firstMonth && (
        <p className="mt-5 text-[13px] text-muted-foreground">
          No entries in the budget’s accounts yet. You can still plan by
          category.
        </p>
      )}
    </>
  )
}

function Section({
  title,
  action,
  children,
}: {
  title: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="mt-6 border-t pt-4">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <h3 className="text-title">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

function Quiet({
  label,
  onClick,
  children,
}: {
  label?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="shrink-0 rounded-sm text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand max-md:py-2"
    >
      {children}
    </button>
  )
}

function Sum({
  label,
  strong = false,
  children,
}: {
  label: string
  strong?: boolean
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "flex justify-between gap-3 py-1 tabular-nums",
        strong && "mt-1 border-t pt-2 font-medium"
      )}
    >
      <dt className={cn(!strong && "text-muted-foreground")}>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** What went over: how much, where, and the one thing that settles it. */
function Shortfalls({
  month,
  currency,
  over,
  onOver,
  stacked,
}: MonthProps & {
  over: boolean
  onOver: (over: boolean) => void
  stacked: boolean
}) {
  const cover = useCoverOverspending(month.month)
  const rows = shortfalls(month)
  if (!rows.length) return null
  const shortage = month.overspent - Math.max(0, month.toBudget)
  const money = (n: number) => <Money cents={n} currency={currency} />
  return (
    <Section
      title={
        <>
          <span className="text-negative">{money(month.overspent)} short</span>{" "}
          in {rows.length === 1 ? rows[0].name : `${rows.length} categories`}
        </>
      }
      action={
        (rows.length > 1 || over) && (
          <Quiet onClick={() => onOver(!over)}>
            {over ? "Show all" : "Show only these"}
          </Quiet>
        )
      }
    >
      {!stacked && rows.length > 1 && (
        <ul className="-mx-2">
          {rows.map((row) => (
            <li key={row.id}>
              <Link
                to="/budget/$month"
                params={{ month: month.month }}
                search={(prev) => ({ ...prev, categoryId: row.id })}
                className="flex min-h-8 items-center justify-between gap-3 rounded-md px-2 text-sm outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-brand"
              >
                <span className="truncate">{row.name}</span>
                <Money
                  cents={row.available}
                  currency={currency}
                  className="text-negative"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1.5 flex items-center justify-between gap-4 text-[13px] text-muted-foreground">
        <p>
          {shortage > 0 ? (
            <>
              What isn’t planned yet falls {money(shortage)} short of covering
              this.
            </>
          ) : (
            <>
              Left as it is, it comes out of{" "}
              {formatMonth(addMonths(month.month, 1))}.
            </>
          )}
        </p>
        {shortage > 0 ? (
          <MoveBudget category={rows[0]}>
            <Button variant="outline" size="sm" className="max-md:h-10">
              Choose source
            </Button>
          </MoveBudget>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="max-md:h-10"
            onClick={() => cover.mutate()}
            disabled={cover.isPending}
          >
            {rows.length > 1 ? "Cover all" : "Cover it"}
          </Button>
        )}
      </div>
    </Section>
  )
}

function GoalForm({
  goal,
  currency,
  onDone,
}: {
  goal: MonthGoal | null
  currency: string
  onDone: () => void
}) {
  const setGoal = useSetGoal()
  const [invalid, setInvalid] = useState(false)
  const save = (amount: number | null) => {
    if (amount !== (goal?.amount ?? null))
      setGoal.mutate({ amount, previous: goal?.amount ?? null })
    onDone()
  }
  return (
    <form
      className="grid gap-3 text-[13px]"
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
      <p className="text-muted-foreground">
        One target for every month. It doesn’t change what is planned. A
        category’s options can leave it out.
      </p>
      <PlanInput
        aria-label="Monthly goal"
        name="goal"
        autoFocus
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
      <div className="flex justify-end gap-2">
        {goal && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mr-auto text-muted-foreground max-md:h-10"
            onClick={() => save(null)}
          >
            Remove goal
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="max-md:h-10"
          onClick={onDone}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          size="sm"
          className="max-md:h-10"
          disabled={setGoal.isPending}
        >
          Save goal
        </Button>
      </div>
    </form>
  )
}

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { AssignedCell, InlineInput } from "./cells"
import { CategoryMenu, useCategoryActions, useDelete } from "./manage"
import { MoveBudget } from "./move-money"
import { budgetQueries } from "./queries"
import { carry, entries } from "./planning"
import type { BudgetCategoryDetail } from "@/shared/budget"
import type { BudgetCategory, BudgetGroup, BudgetMonth } from "@/shared/types"
import { queries } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  addMonths,
  formatDate,
  formatDateTime,
  formatMoney,
  formatMonth,
  formatMonthShort,
} from "@/lib/format"
import { Part } from "@/components/detail"
import { Money } from "@/components/money"
import { sourceName } from "@/components/source-label"
import { OpenName, Pane, QuietLink } from "@/components/split"
import { QueryState, SkeletonChart } from "@/components/states"
import { Button } from "@/components/ui/button"

/**
 * One category in a month, beside the table: what is left, how that adds up
 * next to the month before, a year of what it used, and who changed it last.
 */
export function CategoryPane({
  month,
  group,
  category,
  currency,
  onClose,
}: {
  month: BudgetMonth
  group: BudgetGroup
  category: BudgetCategory
  currency: string
  onClose: () => void
}) {
  const [renaming, setRenaming] = useState(false)
  const { rename } = useCategoryActions()
  const del = useDelete()
  const detail = useQuery(budgetQueries.category(month.month, category.id))
  const previous = addMonths(month.month, -1)
  const comparable = !!month.firstMonth && month.firstMonth <= previous
  const prior = useQuery({ ...queries.budget(previous), enabled: comparable })
  const last = prior.data?.groups
    .flatMap((g) => g.categories)
    .find((c) => c.id === category.id)
  const money = (n: number) => <Money cents={n} currency={currency} />
  const used = (m: string, row: BudgetCategory) => (
    <Link to="/transactions" className="drill" search={entries(m, category.id)}>
      {money(0 - row.activity)}
    </Link>
  )
  const lines = [
    ["Carried in", last && money(carry(last)), money(carry(category))],
    [
      "Planned",
      last && money(last.budgeted),
      <AssignedCell
        key="plan"
        month={month}
        category={category}
        currency={currency}
        symbol
      />,
    ],
    ["Net used", last && used(previous, last), used(month.month, category)],
    ["Left", last && money(last.available), money(category.available)],
  ] as const
  const marks = [
    category.hidden && "hidden",
    month.goal && (category.outsideGoal ? "outside the goal" : "in the goal"),
  ].filter(Boolean)
  return (
    <Pane
      label={`Category: ${category.name}`}
      onClose={onClose}
      bar={
        <>
          <span aria-hidden className="mx-1 h-4 w-px bg-border" />
          <MoveBudget category={category}>
            <Button
              variant="ghost"
              size="sm"
              className="text-[13px] max-md:h-10"
            >
              {category.available < 0 ? "Cover shortfall" : "Move budget"}
            </Button>
          </MoveBudget>
          <span className="flex-1" />
          <CategoryMenu
            category={category}
            groups={month.groups}
            groupId={group.id}
            goalSet={!!month.goal}
            className="max-md:size-10"
            onRename={() => setRenaming(true)}
            onDelete={() =>
              void del.start({ kind: "category", category, groupId: group.id })
            }
          />
        </>
      }
    >
      <div className="flex items-start justify-between gap-4 text-[22px] leading-tight font-semibold tracking-[-0.02em]">
        {renaming ? (
          <InlineInput
            aria-label="Category name"
            initial={category.name}
            onSave={(name) => {
              setRenaming(false)
              if (name.trim() && name.trim() !== category.name)
                rename.mutate({ id: category.id, name: name.trim() })
            }}
            onCancel={() => setRenaming(false)}
          />
        ) : (
          <OpenName className="min-w-0 wrap-anywhere">{category.name}</OpenName>
        )}
        <span className={cn(category.available < 0 && "text-negative")}>
          {money(category.available)}
        </span>
      </div>
      <p className="mt-1 flex justify-between gap-4 text-[13px] text-muted-foreground">
        <span>{[`In ${group.name}`, ...marks].join(", ")}</span>
        <span className="shrink-0">
          {category.available < 0 ? "short" : "left"} in{" "}
          {formatMonth(month.month)}
        </span>
      </p>
      <table className="mt-6 w-full border-t text-right text-[13px] tabular-nums">
        <thead className="text-[12px] text-muted-foreground">
          <tr className="h-9 [&>th]:font-medium">
            <td />
            <th className="pt-1.5">
              {last && (
                <Link
                  to="/budget/$month"
                  params={{ month: previous }}
                  search={(prev) => prev}
                  className="drill"
                >
                  {formatMonthShort(previous)}
                </Link>
              )}
            </th>
            <th className="pt-1.5">{formatMonthShort(month.month)}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(([label, then, now], i) => (
            <tr
              key={label}
              className={cn("h-9", i === 3 && "border-t font-medium")}
            >
              <th className="text-left font-normal text-muted-foreground">
                {label}
              </th>
              <td className="font-normal text-muted-foreground">{then}</td>
              <td className="w-2/5 pl-4">{now}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {comparable && prior.isError && (
        <button
          type="button"
          className="text-[12px] text-muted-foreground underline"
          onClick={() => void prior.refetch()}
        >
          Retry {formatMonth(previous)}
        </button>
      )}
      <QuietLink
        to="/transactions"
        search={entries(month.month, category.id)}
        className="mt-2 inline-block"
      >
        See entries
      </QuietLink>
      <QueryState
        query={detail}
        skeleton={<SkeletonChart height={160} />}
        error="Couldn’t load its history."
      >
        {(data) => (
          <>
            <History detail={data} month={month} currency={currency} />
            <Part title="Last change">
              {data.lastChange ? (
                <p className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <Link
                    to="/activity"
                    search={{ entry: data.lastChange.entry }}
                    className="wrap-anywhere underline-offset-4 hover:underline"
                  >
                    {describeChange(data.lastChange, month.month)}
                  </Link>
                  <time
                    dateTime={data.lastChange.at}
                    title={formatDateTime(data.lastChange.at)}
                    className="text-muted-foreground tabular-nums"
                  >
                    {formatDate(data.lastChange.at.slice(0, 10))}
                  </time>
                </p>
              ) : (
                <p className="text-muted-foreground">
                  Nothing has changed it yet.
                </p>
              )}
            </Part>
          </>
        )}
      </QueryState>
      {del.dialog}
    </Pane>
  )
}

/** Each column is a real link. Credits extend below zero; months before the
 * first entry are gaps, not evidence that the category used nothing. */
function History({
  detail,
  month,
  currency,
}: {
  detail: BudgetCategoryDetail
  month: BudgetMonth
  currency: string
}) {
  const [hover, setHover] = useState<string>()
  const history = detail.history.filter(
    (row) => month.firstMonth && row.month >= month.firstMonth
  )
  const active = history.find((row) => row.month === hover) ?? history.at(-1)
  if (!active || history.length < 2) return null
  const max = Math.max(0, ...history.map((r) => r.spent))
  const min = Math.min(0, ...history.map((r) => r.spent))
  const span = max - min || 1
  const baseline = (max / span) * 100
  return (
    <Part title="Net used, month by month">
      <p className="mb-2 flex justify-between gap-3 tabular-nums">
        <span className="text-muted-foreground">
          {formatMonth(active.month)}
        </span>
        <Money
          cents={active.spent}
          currency={currency}
          className="font-medium"
        />
      </p>
      <div className="flex" onMouseLeave={() => setHover(undefined)}>
        {history.map(({ month: m, spent }) => (
          <Link
            key={m}
            to="/budget/$month"
            params={{ month: m }}
            search={(prev) => prev}
            aria-label={`${formatMonth(m)}: ${formatMoney(spent, currency)} net used`}
            aria-current={month.month === m ? "date" : undefined}
            onMouseEnter={() => setHover(m)}
            onFocus={() => setHover(m)}
            onBlur={() => setHover(undefined)}
            className="flex min-w-0 flex-1 flex-col items-center gap-1 pb-1 rounded-sm text-[11px] text-muted-foreground outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-brand"
          >
            <span className="relative h-20 w-3/5 max-w-7">
              <span
                className={cn(
                  "absolute inset-x-0 min-h-px",
                  active.month === m ? "bg-chart-ink" : "bg-chart-muted"
                )}
                style={{
                  top: `${baseline - (Math.max(spent, 0) / span) * 100}%`,
                  height: `${(Math.abs(spent) / span) * 100}%`,
                }}
              />
            </span>
            {formatMonthShort(m).slice(0, 1)}
          </Link>
        ))}
      </div>
    </Part>
  )
}

/**
 * "Claude Desktop planned €400.00", "You moved CHF 40.00 to Groceries", from
 * a change's summary. Whether money came in or went out is the server's
 * answer (by category id), not a guess from names; the amount is whatever
 * comes before " for " or " from ", spaces and all. Reads the older wording
 * (Budgeted, Ready to assign) the same way.
 */
function describeChange(
  change: NonNullable<BudgetCategoryDetail["lastChange"]>,
  month: string
): string {
  const inMonth = (m: string) => (m === month ? "" : ` in ${formatMonth(m)}`)
  const planned =
    /^(?:Planned|Budgeted) (.+?)( more| less)? for .+ in (\d{4}-\d{2})( to cover what went over)?$/.exec(
      change.summary
    )
  const moved = /^Moved (.+?) from (.+) to (.+) in (\d{4}-\d{2})$/.exec(
    change.summary
  )
  const unplanned = "Ready to assign"
  const what = planned
    ? planned[4]
      ? `covered ${planned[1]} over${inMonth(planned[3])}`
      : `planned ${planned[1]}${planned[2] ?? ""}${inMonth(planned[3])}`
    : moved && (moved[2] === unplanned || moved[3] === unplanned)
      ? `planned ${moved[1]} ${moved[2] === unplanned ? "more" : "less"}${inMonth(moved[4])}`
      : moved
        ? `moved ${moved[1]} ${change.into ? `from ${moved[2]}` : `to ${moved[3]}`}${inMonth(moved[4])}`
        : change.summary.charAt(0).toLowerCase() + change.summary.slice(1)
  return `${sourceName(change.actor)} ${what}`
}

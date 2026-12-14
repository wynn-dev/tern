import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Money } from "@/components/money"
import { ArrowRightIcon, XIcon } from "lucide-react"
import { budgetQueries } from "./queries"
import { carry, entries } from "./planning"
import { MoveBudget } from "./move-money-dialog"
import { AssignedCell } from "./cells"
import { MoveMoney } from "./move-money"
import type { ReactNode } from "react"
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerDescription,
  DrawerClose,
} from "@/components/ui/drawer"
import type { BudgetCategoryDetail } from "@/shared/budget"
import type { BudgetCategory, BudgetMonth } from "@/shared/types"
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
import { sourceName } from "@/components/source-label"
import { QueryState, SkeletonChart } from "@/components/states"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/**
 * "Claude Desktop planned €400.00", "You moved CHF 40.00 to Groceries", from
 * a change's summary. Whether money came in or went out is the server's
 * answer (by category id), not a guess from names; the amount is whatever
 * comes before " for " or " from ", spaces and all. Reads the older wording
 * (Budgeted, Ready to assign) the same way.
 */
export function describeChange(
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

export function LastChange({
  detail,
  month,
}: {
  detail: BudgetCategoryDetail | undefined
  month: string
}) {
  if (!detail) return <div className="h-5" />
  const change = detail.lastChange
  if (!change)
    return <p className="text-[13px] text-muted-foreground">No changes yet</p>
  return (
    <p className="text-[13px] text-muted-foreground">
      <Link
        to="/activity"
        search={{ entry: change.entry }}
        className="text-foreground underline-offset-4 hover:underline"
      >
        {describeChange(change, month)}
      </Link>
      {" · "}
      <Tooltip>
        <TooltipTrigger asChild>
          <time dateTime={change.at} className="tabular-nums">
            {formatDate(change.at.slice(0, 10))}
          </time>
        </TooltipTrigger>
        <TooltipContent>{formatDateTime(change.at)}</TooltipContent>
      </Tooltip>
    </p>
  )
}

/** Each column is a real link. Credits extend below zero; months before the
 * first entry are gaps, not evidence that the category used nothing. */
function SpendingHistory({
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
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] text-muted-foreground">
        <span>{formatMonth(active.month)} · Net used</span>
        <strong className="text-sm font-medium text-foreground tabular-nums">
          <Money cents={active.spent} currency={currency} />
        </strong>
      </div>
      <div className="flex" onMouseLeave={() => setHover(undefined)}>
        {history.map(({ month: m, spent }) => (
          <Link
            key={m}
            to="/budget/$month"
            resetScroll={false}
            params={{ month: m }}
            search={{ categoryId: detail.categoryId }}
            aria-label={`${formatMonth(m)}: ${formatMoney(spent, currency)} net used`}
            aria-current={month.month === m ? "date" : undefined}
            onMouseEnter={() => setHover(m)}
            onFocus={() => setHover(m)}
            onBlur={() => setHover(undefined)}
            className="flex min-w-0 flex-1 flex-col items-center gap-1 pb-1 text-[10px] text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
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
            <span>
              <span className="@3xl:hidden">
                {formatMonthShort(m).slice(0, 1)}
              </span>
              <span className="hidden @3xl:inline">{formatMonthShort(m)}</span>
            </span>
          </Link>
        ))}
      </div>
    </div>
  )
}

export function CategoryInspector({
  month,
  category,
  currency,
  drawer,
}: {
  month: BudgetMonth
  category: BudgetCategory
  currency: string
  drawer?: { menu: ReactNode; rename: ReactNode; close: () => void }
}) {
  const [moving, setMoving] = useState(false)
  const inDrawer = !!drawer
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (inDrawer) return
    // Route scroll restoration can run after mount on a month change.
    const frame = requestAnimationFrame(() =>
      ref.current?.scrollIntoView({ block: "nearest" })
    )
    return () => cancelAnimationFrame(frame)
  }, [inDrawer])
  const detail = useQuery(budgetQueries.category(month.month, category.id))
  const previous = addMonths(month.month, -1)
  const comparable = !!month.firstMonth && month.firstMonth <= previous
  const prior = useQuery({ ...queries.budget(previous), enabled: comparable })
  const last = comparable
    ? prior.data?.groups
        .flatMap((g) => g.categories)
        .find((c) => c.id === category.id)
    : undefined
  const money = (n: number) => (
    <Money cents={n} currency={currency} className="whitespace-normal" />
  )
  const figures = (row: BudgetCategory) => [
    carry(row),
    row.budgeted,
    0 - row.activity,
    row.available,
  ]
  const action = category.available < 0 ? "Cover shortfall" : "Move budget"
  const content = (
    <div
      ref={ref}
      className={cn(
        "grid gap-x-10 gap-y-4 text-sm",
        !drawer &&
          "scroll-mt-24 scroll-mb-24 border-b border-rule bg-selected/60 px-3 py-4 @2xl:grid-cols-2 @2xl:px-6 @2xl:py-5"
      )}
    >
      <div className="min-w-0 space-y-3">
        {!drawer && (
          <h3 className="text-title wrap-anywhere">
            {category.name}
            {month.goal && (
              <span className="font-normal text-muted-foreground">
                {" "}
                · {category.outsideGoal ? "Outside goal" : "In goal"}
              </span>
            )}
          </h3>
        )}
        <table className="w-full text-right wrap-anywhere tabular-nums">
          <thead className="text-[13px] text-muted-foreground">
            <tr>
              <th />
              <th className="font-normal">
                {last && (
                  <Link
                    to="/budget/$month"
                    resetScroll={false}
                    params={{ month: previous }}
                    search={{ categoryId: category.id }}
                    className="underline underline-offset-4"
                  >
                    {formatMonthShort(previous)}
                  </Link>
                )}
              </th>
              <th className="font-normal">{formatMonthShort(month.month)}</th>
            </tr>
          </thead>
          <tbody>
            {["Carried in", "Planned", "Net used", "Left"].map((label, i) => (
              <tr key={label} className={cn(i === 3 && "border-t font-medium")}>
                <th className="py-1 text-left font-normal text-muted-foreground">
                  {label}
                </th>
                <td className="text-muted-foreground">
                  {last &&
                    (i === 2 ? (
                      <Link
                        to="/transactions"
                        className="drill"
                        search={entries(previous, category.id)}
                      >
                        {money(figures(last)[i])}
                      </Link>
                    ) : (
                      money(figures(last)[i])
                    ))}
                </td>
                <td>
                  {drawer && i === 1 ? (
                    <AssignedCell
                      month={month}
                      category={category}
                      currency={currency}
                      symbol
                    />
                  ) : i === 2 ? (
                    <Link
                      to="/transactions"
                      className="drill"
                      search={entries(month.month, category.id)}
                    >
                      {money(figures(category)[i])}
                    </Link>
                  ) : (
                    money(figures(category)[i])
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {comparable && prior.isError && (
          <button
            className="text-xs underline"
            onClick={() => void prior.refetch()}
          >
            Retry previous month
          </button>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            to="/transactions"
            search={entries(month.month, category.id)}
            className="inline-flex min-h-11 drill items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground md:min-h-9"
          >
            View entries <ArrowRightIcon className="size-3.5" />
          </Link>
          {drawer ? (
            <Button className="h-11" onClick={() => setMoving(true)}>
              {action}
            </Button>
          ) : (
            <MoveBudget category={category}>
              <Button variant="outline" className="h-9">
                {action}
              </Button>
            </MoveBudget>
          )}
        </div>
      </div>
      <QueryState
        query={detail}
        skeleton={<SkeletonChart height={160} />}
        error="Couldn't load history."
      >
        {(data) => (
          <div className="flex min-w-0 flex-col justify-center gap-4 wrap-anywhere">
            <SpendingHistory detail={data} month={month} currency={currency} />
            <LastChange detail={data} month={month.month} />
          </div>
        )}
      </QueryState>
    </div>
  )

  if (!drawer) return content
  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) drawer.close()
      }}
    >
      <DrawerContent
        onEscapeKeyDown={(event) => {
          if (drawer.rename || moving) event.preventDefault()
          if (moving) setMoving(false)
        }}
        className="data-[vaul-drawer-direction=bottom]:max-h-[92dvh] data-[vaul-drawer-direction=bottom]:rounded-t-md"
      >
        <div className="min-h-0 overflow-y-auto px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <div className="mb-4 flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <DrawerTitle className="text-title wrap-anywhere">
                {moving
                  ? `Move budget · ${formatMonth(month.month)}`
                  : category.name}
              </DrawerTitle>
              <DrawerDescription className="mt-1 text-[13px]">
                {moving ? (
                  "Only the plan changes. No bank transfer."
                ) : (
                  <>
                    {formatMonth(month.month)}
                    {month.goal &&
                      (category.outsideGoal ? " · Outside goal" : " · In goal")}
                  </>
                )}
              </DrawerDescription>
            </div>
            {!moving && drawer.menu}
            <DrawerClose asChild>
              <Button variant="ghost" size="icon" aria-label="Close category">
                <XIcon />
              </Button>
            </DrawerClose>
          </div>
          {!moving && drawer.rename}
          {moving ? (
            <MoveMoney
              month={month}
              category={category}
              currency={currency}
              onDone={drawer.close}
              onCancel={() => setMoving(false)}
            />
          ) : (
            content
          )}
        </div>
      </DrawerContent>
    </Drawer>
  )
}

import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowUpRightIcon } from "lucide-react"
import { live } from "./live"
import { NeedsAttention } from "./needs-attention"
import { planProgress } from "./month-review"
import { Money } from "@/components/money"
import { QueryState, SkeletonFigure } from "@/components/states"
import { queries } from "@/lib/api"
import { formatLeft, lastDay } from "@/lib/format"
import { cn } from "@/lib/utils"

// A whole-month plan, independent of the selected date. Budget activity can
// include transfers to tracking accounts and omits uncategorised spending.
export function ThisMonth({
  currency,
  month,
  elapsed,
}: {
  currency: string
  month: string
  elapsed?: number
}) {
  const query = useQuery({ ...queries.budget(month), ...live })
  return (
    <>
      <NeedsAttention currency={currency} budget={query.data} />
      <section className="space-y-3 text-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-title">{query.data?.goal ? "Goal" : "Budget"}</h2>
          <Link
            to="/budget/$month"
            params={{ month }}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground md:min-h-9"
          >
            Edit plan <ArrowUpRightIcon className="size-3.5" />
          </Link>
        </div>
        <QueryState
          query={query}
          skeleton={<SkeletonFigure />}
          error="Couldn’t load the budget."
        >
          {(budget) => {
            const { goal, toBudget } = budget
            const { target, used, search } = planProgress(budget)
            return (
              <>
                {target > 0 ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-baseline gap-x-1.5">
                      <Link
                        to="/transactions"
                        search={search}
                        title={
                          goal
                            ? "Spending that counts towards the goal"
                            : "Category activity, including transfers to accounts outside the budget"
                        }
                        className="inline-flex min-h-11 drill items-center md:min-h-9"
                      >
                        <Money
                          cents={used}
                          currency={currency}
                          className="text-figure"
                        />
                      </Link>
                      <span className="text-[13px] text-muted-foreground">
                        of <Money cents={target} currency={currency} />{" "}
                        {goal ? "" : "planned"}
                      </span>
                    </div>
                    <div
                      role="meter"
                      aria-label={
                        goal ? "Spending towards goal" : "Budget used"
                      }
                      aria-valuemin={0}
                      aria-valuemax={target}
                      aria-valuenow={Math.max(0, Math.min(used, target))}
                      className="relative h-[3px] bg-rule"
                    >
                      <div
                        className={cn(
                          "h-full",
                          used > target ? "bg-negative" : "bg-chart-ink"
                        )}
                        style={{
                          width: `${Math.max(0, Math.min(1, used / target)) * 100}%`,
                        }}
                      />
                      {elapsed && (
                        <span
                          aria-hidden
                          className="absolute -top-1 h-[11px] w-px bg-foreground/60"
                          style={{
                            left: `${(elapsed / Number(lastDay(month).slice(8))) * 100}%`,
                          }}
                        />
                      )}
                    </div>
                    {goal && (
                      <div className="text-[13px] text-muted-foreground">
                        <span className={cn(goal.left < 0 && "text-negative")}>
                          {formatLeft(goal.left, currency)}
                          {goal.left >= 0 && " left"}
                        </span>
                        {budget.groups.some((g) =>
                          g.categories.some((c) => c.outsideGoal)
                        ) && " · some categories excluded"}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-[13px] text-muted-foreground">
                    No money planned this month.
                  </p>
                )}
                <div className="flex flex-col">
                  {toBudget !== 0 && (
                    <Link
                      to="/budget/$month"
                      params={{ month }}
                      className={cn(
                        "-mx-2 flex min-h-11 items-center justify-between gap-2 rounded-md px-2 hover:bg-muted/60 md:min-h-10",
                        toBudget < 0 && "text-negative"
                      )}
                    >
                      <span>
                        {toBudget > 0 ? "Ready to assign" : "Over-assigned"}
                      </span>
                      <Money cents={Math.abs(toBudget)} currency={currency} />
                    </Link>
                  )}
                </div>
              </>
            )
          }}
        </QueryState>
      </section>
    </>
  )
}

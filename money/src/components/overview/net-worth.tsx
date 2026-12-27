import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { live } from "./live"
import { composition } from "./month-review"
import { completeTotal } from "@/components/reports/comparison"
import type { NetWorthReport } from "@/shared/reports"
import type { Account } from "@/shared/types"
import { Money } from "@/components/money"
import { QuietLink } from "@/components/split"
import { QueryState, SkeletonFigure } from "@/components/states"
import { queries } from "@/lib/api"
import { formatDate, formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"

const useWorth = () =>
  useQuery({ ...queries.netWorth({ step: "week" }), ...live })

/** The change Reports states: each account's from its opening balance on the
    first day, not from that day's closing point. Null when it can't be told. */
function changeOf(report: NetWorthReport) {
  const first = report.points[0]
  const moved = !report.missingRates && first !== report.points.at(-1)
  return moved ? completeTotal(report.accounts.map((a) => a.change)) : null
}

/** The figure alone, to stand beside what is spent at the head of the page. */
export function WorthNow({ currency }: { currency: string }) {
  const { data: report, isError } = useWorth()
  const last = report?.dataFrom ? report.points.at(-1) : undefined
  const change = report && last ? changeOf(report) : null
  return (
    <div className="min-w-0">
      <h3 className="text-kicker">Net worth</h3>
      {last ? (
        <Link
          to="/reports/$report"
          params={{ report: "net-worth" }}
          className="mt-1.5 block w-fit max-w-full drill"
        >
          <Money
            cents={last.netWorth}
            currency={currency}
            className="text-[22px] leading-[1.1] font-semibold tracking-tight whitespace-normal"
          />
          <span className="mt-1.5 block text-[13px] text-muted-foreground tabular-nums">
            {report!.leftOut.length ? (
              <span className="text-warning">
                Without {report!.leftOut.join(", ")}
              </span>
            ) : (
              change !== null && (
                <>
                  <span className="font-medium text-foreground">
                    {formatMoney(change, currency, { signed: true })}
                  </span>{" "}
                  since {formatDate(report!.from)}
                </>
              )
            )}
          </span>
        </Link>
      ) : (
        (report || isError) && (
          <p className="mt-1.5 text-[13px] text-muted-foreground">
            {report ? "No valuations yet." : "Couldn’t load."}
          </p>
        )
      )}
    </div>
  )
}

export function NetWorth({
  currency,
  accounts,
  stacked = false,
}: {
  currency: string
  accounts: Account[]
  /** The page's head already has the figure: only how it moved and what makes it. */
  stacked?: boolean
}) {
  const query = useWorth()
  return (
    <section className="space-y-2 text-sm">
      <div className="flex items-center justify-between">
        <h3 className="text-title">Net worth</h3>
        <QuietLink to="/accounts">Accounts</QuietLink>
      </div>
      <QueryState
        query={query}
        skeleton={<SkeletonFigure />}
        error="Couldn’t load net worth."
      >
        {(report) => {
          const last = report.points.at(-1)
          if (!last || !report.dataFrom)
            return <p className="text-muted-foreground">No valuations yet.</p>
          const trend = !report.missingRates && report.points.length > 1
          const change = changeOf(report)
          const parts = composition(report.accounts, accounts)
          return (
            <>
              {(!stacked || trend) && (
                <Link
                  to="/reports/$report"
                  params={{ report: "net-worth" }}
                  aria-label={stacked ? "Net worth report" : undefined}
                  className="group flex min-h-11 items-center justify-between gap-3"
                >
                  {!stacked && (
                    <span className="min-w-0">
                      <Money
                        cents={last.netWorth}
                        currency={currency}
                        className="text-figure decoration-dotted underline-offset-4 group-hover:underline group-focus-visible:underline"
                      />
                      {change !== null && (
                        <span className="mt-1 block text-[13px] text-muted-foreground">
                          {formatMoney(change, currency, { signed: true })}{" "}
                          since {formatDate(report.from)}
                        </span>
                      )}
                    </span>
                  )}
                  {trend && (
                    <Trend
                      values={report.points.map((p) => p.netWorth)}
                      className={stacked ? "w-full" : "w-1/3"}
                    />
                  )}
                </Link>
              )}
              {report.leftOut.length > 0 ? (
                <p className="text-warning">
                  Missing rates: excludes {report.leftOut.join(", ")}
                </p>
              ) : (
                <Link
                  to="/accounts"
                  className="flex drill flex-wrap items-center gap-x-3 text-[13px] max-md:py-2"
                >
                  {parts.map(({ label, value }) => (
                    <span
                      key={label}
                      title={`${label} ${formatMoney(value, currency)}`}
                    >
                      <span className="text-muted-foreground">{label}</span>{" "}
                      <Money cents={value} currency={currency} compact />
                    </span>
                  ))}
                </Link>
              )}
            </>
          )
        }}
      </QueryState>
    </section>
  )
}

// Weekly report points, never a return or forecast. No line across FX gaps.
function Trend({ values, className }: { values: number[]; className: string }) {
  const low = Math.min(...values)
  const span = Math.max(...values) - low
  const points = values
    .map(
      (v, i) =>
        `${(i * 100) / (values.length - 1)},${span ? 36 - ((v - low) * 32) / span : 20}`
    )
    .join(" ")
  return (
    <svg
      aria-hidden
      className={cn("h-10 shrink-0", className)}
      viewBox="0 0 100 40"
      preserveAspectRatio="none"
    >
      <polyline
        points={points}
        fill="none"
        stroke="var(--chart-ink)"
        strokeWidth="1.75"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

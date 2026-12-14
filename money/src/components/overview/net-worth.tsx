import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowRightIcon } from "lucide-react"
import { live } from "./live"
import { composition } from "./month-review"
import { completeTotal } from "@/components/reports/comparison"
import type { Account } from "@/shared/types"
import { Money } from "@/components/money"
import { QueryState, SkeletonFigure } from "@/components/states"
import { queries } from "@/lib/api"
import { formatDate, formatMoney } from "@/lib/format"

export function NetWorth({
  currency,
  accounts,
}: {
  currency: string
  accounts: Account[]
}) {
  const query = useQuery({ ...queries.netWorth({ step: "week" }), ...live })
  return (
    <section className="space-y-2 border-t border-rule pt-5 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="text-title">Net worth</h2>
        <Link
          to="/accounts"
          className="inline-flex min-h-11 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground md:min-h-9"
        >
          Accounts <ArrowRightIcon className="size-3.5" />
        </Link>
      </div>
      <QueryState
        query={query}
        skeleton={<SkeletonFigure />}
        error="Couldn’t load net worth."
      >
        {(report) => {
          const first = report.points[0]
          const last = report.points.at(-1)
          if (!last || !report.dataFrom)
            return <p className="text-muted-foreground">No valuations yet.</p>
          const trend = !report.missingRates && first !== last
          // The same change Reports states: each account's from its opening
          // balance on the first day, not from that day's closing point.
          const change = completeTotal(report.accounts.map((a) => a.change))
          const parts = composition(report.accounts, accounts)
          return (
            <>
              <Link
                to="/reports/$report"
                params={{ report: "net-worth" }}
                className="group block min-h-11 space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <Money
                      cents={last.netWorth}
                      currency={currency}
                      className="text-figure decoration-dotted underline-offset-4 group-hover:underline group-focus-visible:underline"
                    />
                    {trend && change !== null && (
                      <p className="mt-1 text-[13px] text-muted-foreground">
                        {formatMoney(change, currency, { signed: true })} since{" "}
                        {formatDate(report.from)}
                      </p>
                    )}
                  </div>
                  {trend && (
                    <Trend values={report.points.map((p) => p.netWorth)} />
                  )}
                </div>
              </Link>
              {report.leftOut.length > 0 ? (
                <p className="text-warning">
                  Missing rates: excludes {report.leftOut.join(", ")}
                </p>
              ) : (
                <Link
                  to="/accounts"
                  className="flex min-h-11 drill flex-wrap items-center gap-x-2 text-[13px] md:min-h-9"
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
function Trend({ values }: { values: number[] }) {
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
      className="h-10 w-1/3 shrink-0"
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

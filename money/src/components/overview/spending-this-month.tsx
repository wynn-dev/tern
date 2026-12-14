import type { UseQueryResult } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  ArrowUpRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "lucide-react"
import { MonthChart } from "./month-chart"
import { canCompare, drivers, entries } from "./month-review"
import type { SpendingByDay, SpendingReport } from "@/shared/reports"
import { Money } from "@/components/money"
import { QueryState, SkeletonRows } from "@/components/states"
import {
  addDays,
  firstDay,
  formatDate,
  formatMoney,
  formatMonthShort,
} from "@/lib/format"

export function SpendingThisMonth({
  data,
  currency,
  day,
  preview,
  setPreview,
  report,
  onChange,
}: {
  data: SpendingByDay
  currency: string
  day: number
  preview: number | null
  setPreview: (day: number | null) => void
  report: UseQueryResult<SpendingReport>
  onChange: (through?: string) => void
}) {
  const { current, previous } = data
  const from = firstDay(current.month)
  const to = addDays(from, day - 1)
  const spent = current.days[day - 1]
  const daily = spent - (current.days[day - 2] ?? 0)
  const prior = previous.days[day - 1]
  const history = report.data?.dataFrom
  const compare = !!history && history <= firstDay(previous.month)
  const delta = spent - prior
  const money = (v: number) => formatMoney(v, currency)
  const headline = money(spent)
  const select = (next: number) => {
    setPreview(null)
    onChange(next === current.days.length ? undefined : addDays(from, next - 1))
  }
  return (
    <section className="@container min-w-0 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-kicker">
          {spent < 0 ? "Net spending" : "Spent so far"}
        </h2>
        <Link
          to="/transactions"
          search={entries(from, to)}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground md:min-h-9"
        >
          Entries <ArrowUpRightIcon className="size-3.5" />
        </Link>
      </div>
      <Link
        to="/transactions"
        search={entries(from, to)}
        className="mt-2 block w-fit max-w-full drill text-display"
        style={{
          fontSize:
            headline.length > 10
              ? `min(2.25rem, ${150 / headline.length}cqi)`
              : undefined,
        }}
      >
        <Money cents={spent} currency={currency} />
      </Link>
      <div className="mt-1.5 flex min-h-6 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {compare && prior !== undefined ? (
          <>
            <Link
              to="/reports/$report"
              params={{ report: "spending" }}
              search={{ range: "custom", from, to }}
              className="inline-flex min-h-11 drill items-center gap-1 md:min-h-9"
            >
              <span className="font-medium tabular-nums">
                {delta === 0
                  ? "Same"
                  : `${money(Math.abs(delta))} ${delta > 0 ? "more" : "less"}`}
              </span>
              <span className="text-muted-foreground">
                {" "}
                {delta === 0 ? "as" : "than"} this time last month
              </span>
            </Link>
            <Link
              to="/transactions"
              search={entries(
                firstDay(previous.month),
                addDays(firstDay(previous.month), day - 1)
              )}
              className="inline-flex min-h-11 drill items-center gap-1.5 text-[13px] text-muted-foreground tabular-nums hover:text-foreground md:min-h-9"
            >
              <span className="w-4 border-t-2 border-dashed border-chart-muted" />
              {formatMonthShort(previous.month)}{" "}
              <Money cents={prior} currency={currency} />
            </Link>
          </>
        ) : (
          report.data && (
            <p className="text-muted-foreground">
              {!history
                ? "No entries in your budget accounts yet."
                : compare
                  ? `Only ${previous.days.length} days last month.`
                  : `History starts ${formatDate(history)}. No full comparison yet.`}
            </p>
          )
        )}
      </div>
      <MonthChart
        data={data}
        day={day}
        currency={currency}
        compare={compare}
        onPreview={setPreview}
        onSelect={select}
      />
      {current.days.length > 1 && (history || day !== current.days.length) && (
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
          <div className="-ml-2 flex items-center">
            <button
              type="button"
              aria-label="Previous day"
              className="grid size-11 place-items-center rounded-md hover:bg-muted disabled:opacity-30 md:size-9"
              disabled={day === 1}
              onClick={() => select(day - 1)}
            >
              <ChevronLeftIcon className="size-4" />
            </button>
            <span className="min-w-14 text-center font-medium tabular-nums">
              {formatDate(to)}
            </span>
            <button
              type="button"
              aria-label="Next day"
              className="grid size-11 place-items-center rounded-md hover:bg-muted disabled:opacity-30 md:size-9"
              disabled={day === current.days.length}
              onClick={() => select(day + 1)}
            >
              <ChevronRightIcon className="size-4" />
            </button>
            {day !== current.days.length && (
              <button
                type="button"
                className="min-h-11 px-1 text-muted-foreground hover:text-foreground md:min-h-9"
                onClick={() => select(current.days.length)}
              >
                Today
              </button>
            )}
          </div>
          <Link
            to="/transactions"
            search={entries(to, to)}
            className="inline-flex min-h-11 drill items-center gap-1 tabular-nums md:min-h-9"
            aria-label={`Net spending on ${formatDate(to)}: ${money(daily)}. Open entries`}
          >
            <span className="mr-1 hidden text-muted-foreground @sm:inline">
              That day
            </span>
            <Money cents={daily} currency={currency} />
            <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
          </Link>
        </div>
      )}
      <div className="mt-6 border-t border-rule pt-5">
        {report.isPlaceholderData || preview !== null ? (
          <SkeletonRows rows={4} />
        ) : (
          <QueryState
            query={report}
            skeleton={<SkeletonRows rows={4} />}
            error="Couldn’t load the breakdown."
          >
            {(details) => <Breakdown report={details} currency={currency} />}
          </QueryState>
        )}
      </div>
    </section>
  )
}

function Breakdown({
  report,
  currency,
}: {
  report: SpendingReport
  currency: string
}) {
  const { from, to, previousFrom, previousTo } = report
  const compare = canCompare(report)
  const rows = drivers(report)
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-title">
          {compare ? "Biggest changes" : "By category"}
        </h3>
        <Link
          to="/reports/$report"
          params={{ report: "spending" }}
          search={{ range: "custom", from, to }}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground md:min-h-9"
        >
          Full report <ArrowUpRightIcon className="size-3.5" />
        </Link>
      </div>
      {rows.length ? (
        <div className="mt-2 tabular-nums">
          <div className="hidden items-center justify-between pt-1 pb-2 text-kicker @md:flex">
            <span>Category · {currency}</span>
            {compare && (
              <span>
                {formatMonthShort(previousFrom)} → {formatMonthShort(from)}
              </span>
            )}
          </div>
          {rows.map(({ categoryId, name, amount, previous, change }) => {
            const before = compare && !amount
            return (
              <Link
                key={categoryId}
                to="/transactions"
                aria-label={`${name}, ${formatMoney(change, currency, { signed: compare })}. Open ${formatMonthShort(before ? previousFrom : from)} entries`}
                search={entries(
                  before ? previousFrom : from,
                  before ? previousTo : to,
                  categoryId ?? undefined
                )}
                className="group -mx-2 flex min-h-11 items-center gap-3 rounded-md px-2 py-2 hover:bg-muted/60 md:min-h-10"
              >
                <span className="flex min-w-0 flex-1 flex-col @md:flex-row @md:items-center @md:justify-between @md:gap-3">
                  <span
                    className="truncate font-medium group-hover:underline"
                    title={name}
                  >
                    {name}
                  </span>
                  {compare && (
                    <span className="truncate text-[13px] text-muted-foreground @md:shrink-0">
                      <span className="@md:hidden">
                        {formatMonthShort(previousFrom)}{" "}
                      </span>
                      <Money
                        cents={previous}
                        currency={currency}
                        symbol={false}
                      />{" "}
                      →{" "}
                      <span className="@md:hidden">
                        {formatMonthShort(from)}{" "}
                      </span>
                      <Money
                        cents={amount}
                        currency={currency}
                        symbol={false}
                      />
                    </span>
                  )}
                </span>
                <Money
                  cents={change}
                  currency={currency}
                  signed={compare}
                  className="min-w-16 text-right font-medium text-foreground @md:min-w-20"
                />
                {compare && (
                  <span aria-hidden className="hidden w-16 @md:block">
                    <span
                      className="block h-0.5 rounded-full bg-chart-ink"
                      style={{
                        width: `${100 * Math.abs(change / rows[0].change)}%`,
                      }}
                    />
                  </span>
                )}
              </Link>
            )
          })}
        </div>
      ) : (
        <p className="py-4 text-muted-foreground">
          {compare
            ? "No changes in categorised spending."
            : "No categorised spending in this period."}
        </p>
      )}
    </>
  )
}

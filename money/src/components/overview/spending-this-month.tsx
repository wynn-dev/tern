import type { UseQueryResult } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { MonthChart } from "./month-chart"
import { canCompare, drivers, entries } from "./month-review"
import type { SpendingByDay, SpendingReport } from "@/shared/reports"
import { Money } from "@/components/money"
import { QuietLink } from "@/components/split"
import { QueryState, SkeletonRows } from "@/components/states"
import { Button } from "@/components/ui/button"
import {
  addDays,
  firstDay,
  formatDate,
  formatMoney,
  formatMonthShort,
} from "@/lib/format"

/** Which day of the month the figures run through, and the way to another. */
export function DayStepper({
  data,
  day,
  onSelect,
}: {
  data: SpendingByDay
  day: number
  onSelect: (day: number) => void
}) {
  const { month, days } = data.current
  if (days.length < 2) return null
  return (
    <div className="-mr-2 flex items-center text-[13px]">
      {day !== days.length && (
        <Button variant="ghost" size="sm" onClick={() => onSelect(days.length)}>
          Today
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        className="max-md:size-10"
        aria-label="Previous day"
        disabled={day === 1}
        onClick={() => onSelect(day - 1)}
      >
        <ChevronLeftIcon />
      </Button>
      <span className="min-w-13 text-center font-medium tabular-nums">
        {formatDate(addDays(firstDay(month), day - 1))}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        className="max-md:size-10"
        aria-label="Next day"
        disabled={day === days.length}
        onClick={() => onSelect(day + 1)}
      >
        <ChevronRightIcon />
      </Button>
    </div>
  )
}

/** Both months have the days that the chart and the figures set side by side. */
const comparable = ({ previous }: SpendingByDay, history?: string | null) =>
  !!history && history <= firstDay(previous.month)

/** What has gone out of the budget accounts by `day`, against last month. */
export function Spent({
  data,
  currency,
  day,
  history,
}: {
  data: SpendingByDay
  currency: string
  day: number
  /** The first entry's date; undefined until it is known. */
  history?: string | null
}) {
  const { current, previous } = data
  const from = firstDay(current.month)
  const to = addDays(from, day - 1)
  const spent = current.days[day - 1]
  const prior = previous.days[day - 1]
  const compare = comparable(data, history)
  const delta = spent - prior
  const money = (v: number) => formatMoney(v, currency)
  const headline = money(spent)
  return (
    <div className="@container min-w-0">
      <h3 className="text-kicker">
        {spent < 0 ? "Net spending" : "Spent so far"}
      </h3>
      <Link
        to="/transactions"
        search={entries(from, to)}
        className="mt-1.5 block w-fit max-w-full drill text-display @max-[15rem]:text-[22px]"
        style={{
          fontSize:
            headline.length > 10
              ? `min(2.25rem, ${150 / headline.length}cqi)`
              : undefined,
        }}
      >
        <Money cents={spent} currency={currency} />
      </Link>
      {compare && prior !== undefined ? (
        <Link
          to="/reports/$report"
          params={{ report: "spending" }}
          search={{ range: "custom", from, to }}
          className="mt-1.5 block w-fit drill @max-[15rem]:text-[13px]"
        >
          <span className="font-medium tabular-nums">
            {delta === 0
              ? "Same"
              : `${money(Math.abs(delta))} ${delta > 0 ? "more" : "less"}`}
          </span>{" "}
          <span className="text-muted-foreground">
            {delta === 0 ? "as" : "than"}{" "}
            <span className="@max-[15rem]:hidden">this time last month</span>
            <span className="hidden @max-[15rem]:inline">
              {formatMonthShort(previous.month)}
            </span>
          </span>
        </Link>
      ) : (
        history !== undefined && (
          <p className="mt-1.5 text-muted-foreground @max-[15rem]:text-[13px]">
            {!history
              ? "No entries in your budget accounts yet."
              : compare
                ? `Only ${previous.days.length} days last month.`
                : `History starts ${formatDate(history)}. No full comparison yet.`}
          </p>
        )
      )}
    </div>
  )
}

/** The month day by day, and what makes it differ from the last. */
export function SpendingThisMonth({
  data,
  currency,
  day,
  preview,
  setPreview,
  report,
  onSelect,
  stacked = false,
}: {
  data: SpendingByDay
  currency: string
  day: number
  preview: number | null
  setPreview: (day: number | null) => void
  report: UseQueryResult<SpendingReport>
  onSelect: (day: number) => void
  /** The page's head already says what is spent so far. */
  stacked?: boolean
}) {
  const { current, previous } = data
  const from = firstDay(current.month)
  const to = addDays(from, day - 1)
  const last = day === current.days.length
  const daily = current.days[day - 1] - (current.days[day - 2] ?? 0)
  const prior = previous.days[day - 1]
  const history = report.data?.dataFrom
  const compare = comparable(data, history)
  const before = compare && prior !== undefined && (
    <Link
      to="/transactions"
      search={entries(
        firstDay(previous.month),
        addDays(firstDay(previous.month), day - 1)
      )}
      className="inline-flex shrink-0 drill items-center gap-1.5 text-[13px] text-muted-foreground tabular-nums hover:text-foreground max-md:py-2"
    >
      <span className="w-4 border-t-2 border-dashed border-chart-muted" />
      {formatMonthShort(previous.month)}{" "}
      <Money cents={prior} currency={currency} />
    </Link>
  )
  return (
    <div className="min-w-0 pt-5 text-sm">
      {stacked ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-title">Day by day</h3>
            <DayStepper data={data} day={day} onSelect={onSelect} />
          </div>
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4">
            {before}
            {!last && (
              <Link
                to="/transactions"
                search={entries(from, to)}
                className="inline-flex drill items-center gap-1.5 text-[13px] tabular-nums max-md:py-2"
              >
                <span className="w-4 border-t-2 border-chart-ink" />
                {formatMonthShort(current.month)}{" "}
                <Money
                  cents={current.days[day - 1]}
                  currency={currency}
                  className="font-medium"
                />
              </Link>
            )}
          </div>
        </>
      ) : (
        <div className="relative">
          <Spent data={data} currency={currency} day={day} history={history} />
          <QuietLink
            to="/transactions"
            search={entries(from, to)}
            className="absolute top-0 right-0"
          >
            Entries
          </QuietLink>
          <div className="absolute right-0 bottom-0 max-w-full bg-background pl-4 @max-md:static @max-md:mt-1 @max-md:pl-0">
            {before}
          </div>
        </div>
      )}
      <MonthChart
        data={data}
        day={day}
        currency={currency}
        compare={compare}
        onPreview={setPreview}
        onSelect={onSelect}
      />
      {current.days.length > 1 && (history || !last) && (
        <Link
          to="/transactions"
          search={entries(to, to)}
          className="-mt-1 flex w-fit drill items-center gap-1.5 tabular-nums max-md:py-2"
          aria-label={`Net spending on ${formatDate(to)}: ${formatMoney(daily, currency)}. Open entries`}
        >
          <Money cents={daily} currency={currency} className="font-medium" />
          <span className="text-muted-foreground">on {formatDate(to)}</span>
        </Link>
      )}
      <div className="mt-7 border-t pt-5">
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
    </div>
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
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-title">
          {compare ? "Biggest changes" : "By category"}
        </h3>
        <QuietLink
          to="/reports/$report"
          params={{ report: "spending" }}
          search={{ range: "custom", from, to }}
        >
          Full report
        </QuietLink>
      </div>
      {rows.length ? (
        <div className="mt-2 tabular-nums">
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
                className="group -mx-2 flex min-h-11 items-center gap-3 rounded-md px-2 py-2 outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-brand"
              >
                <span className="flex min-w-0 flex-1 flex-col @md:flex-row @md:items-center @md:justify-between @md:gap-3">
                  <span
                    className="truncate text-[14px] font-[525]"
                    title={name}
                  >
                    {name}
                  </span>
                  {compare && (
                    <span className="truncate text-[13px] text-muted-foreground @md:shrink-0">
                      {formatMonthShort(previousFrom)}{" "}
                      <Money
                        cents={previous}
                        currency={currency}
                        symbol={false}
                      />{" "}
                      → {formatMonthShort(from)}{" "}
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

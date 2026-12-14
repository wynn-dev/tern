import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowUpRightIcon } from "lucide-react"
import { dates, entrySearch, monthPeriod, previousPeriod } from "./comparison"
import { EntryAmount, Explorer, Headline, useChartHeight } from "./report-frame"
import { ReportTable } from "./report-table"
import type { ExplorerProps } from "./report-frame"
import type { ReportColumn } from "./report-table"
import type {
  CashFlowMonth,
  IncomeExpenseMonth,
  ReportBase,
} from "@/shared/reports"
import { Bars } from "@/components/charts"
import { SectionError } from "@/components/states"
import { queries } from "@/lib/api"
import { formatDate, formatMoney, formatPercent, today } from "@/lib/format"
import { cn } from "@/lib/utils"

type Flow = CashFlowMonth | IncomeExpenseMonth

type FlowProps<T extends Flow> = ExplorerProps & {
  report: ReportBase & { months: T[] }
  columns: ReportColumn<T>[]
}

export function FlowExplorer<T extends Flow>({
  report,
  columns,
  currency,
  point,
  onPoint,
  query,
}: FlowProps<T>) {
  const height = useChartHeight()
  // Months filled with zeros before the first record are not observations.
  const months = report.months.filter(
    (m) => !report.dataFrom || m.month >= report.dataFrom.slice(0, 7)
  )
  const row = months.find((m) => m.month === point) ?? months[months.length - 1]
  const index = months.indexOf(row)
  const period = monthPeriod(report, row.month)
  const prior = previousPeriod(report, row.month)
  // Reuse a complete prior month from this report; a clipped month needs its own query.
  const local = months[index - 1]
  const cached =
    prior && local && period.full && monthPeriod(report, local.month).full
      ? local
      : undefined
  const previousQuery = {
    from: prior?.from,
    to: prior?.to,
    accountIds: query.accountIds,
  }
  const cash = "inflow" in row
  const priorCash = useQuery({
    ...queries.cashFlow(previousQuery),
    enabled: cash && !!prior && !cached,
  })
  const priorIncome = useQuery({
    ...queries.incomeExpenses(previousQuery),
    enabled: !cash && !!prior && !cached,
  })
  const previous = cash ? priorCash : priorIncome
  const before = prior ? (cached ?? previous.data?.months[0]) : undefined
  const net = months.reduce((s, m) => s + m.net, 0)
  const income = months.reduce((s, m) => s + ("income" in m ? m.income : 0), 0)
  const money = (n: number, signed = false) =>
    formatMoney(n, currency, { signed })
  const first = months[0]
  const last = months[months.length - 1]
  const residual =
    "starting" in first && "ending" in last
      ? last.ending - first.starting - net
      : 0
  const amount = (
    scope: "cash" | "income" | "spending",
    value: React.ReactNode,
    range: Pick<ReportBase, "from" | "to"> = report
  ) => (
    <EntryAmount search={entrySearch(scope, range, query.accountIds)}>
      {value}
    </EntryAmount>
  )
  const detail =
    "starting" in first && "ending" in last ? (
      `${money(first.starting)} opening cash → ${money(last.ending)} closing cash${residual ? ` · ${money(residual, true)} outside flow` : ""}`
    ) : (
      <>
        {amount("income", `${money(income)} income`)} ·{" "}
        {amount("spending", `${money(income - net)} net expenses`)}
        {income > 0 &&
          ` · ${formatPercent(net / income, { digits: 1 })} savings rate`}
      </>
    )
  const link = (scope: "spending" | "income" | "cash", label: string) => (
    <Link
      to="/transactions"
      search={entrySearch(scope, period, query.accountIds)}
      className="inline-flex min-h-11 drill scroll-mb-28 items-center gap-1 font-medium md:min-h-10"
      aria-label={`${label} transactions, ${period.label}`}
    >
      {scope !== "cash" && (
        <span
          aria-hidden
          className={cn(
            "mr-0.5 size-2 shrink-0",
            scope === "income" ? "bg-chart-ink" : "bg-chart-muted"
          )}
        />
      )}
      {label}
      <ArrowUpRightIcon className="size-3.5" />
    </Link>
  )
  const line = (
    label: React.ReactNode,
    value: number,
    old?: number,
    signed = false
  ) => (
    <div className="[grid-column:1/-1] grid min-h-8 grid-cols-subgrid items-center gap-x-2 border-b border-border/70">
      <span>{label}</span>
      <span className="text-right">{money(value, signed)}</span>
      {before && (
        <span className="text-right text-muted-foreground">
          {old === undefined ? "—" : money(value - old, true)}
        </span>
      )}
    </div>
  )
  const prevCash = before && "inflow" in before ? before : undefined
  const prevIE = before && "income" in before ? before : undefined
  const opening = cash ? row.ending - row.starting - row.net : 0
  const selectedStartsLate = report.dataFrom && period.from < report.dataFrom
  return (
    <>
      <Headline
        label={`${cash ? "Net cash flow" : "Income less expenses"} · ${dates(report)}`}
        value={cash ? amount("cash", money(net, true)) : money(net, true)}
        detail={
          report.dataFrom && report.from < report.dataFrom ? (
            <>
              {detail} · Records start {formatDate(report.dataFrom)}
            </>
          ) : (
            detail
          )
        }
      />
      <Explorer
        label={
          !period.full && period.to === today()
            ? `${period.label} (so far)`
            : period.label
        }
        index={index}
        length={months.length}
        select={(i) => onPoint(months[i].month)}
        plot={
          <Bars
            data={months.map((m) => ({
              month: m.month,
              net: m.net,
              income: "income" in m ? m.income : null,
              expenses: "expenses" in m ? m.expenses : null,
            }))}
            category="month"
            currency={currency}
            height={height}
            showLegend={false}
            variant={cash ? "diverging" : "columns"}
            series={
              cash
                ? [{ key: "net", label: "Net cash flow" }]
                : [
                    {
                      key: "income",
                      label: "Income",
                      color: "var(--chart-ink)",
                    },
                    {
                      key: "expenses",
                      label: "Net expenses",
                      color: "var(--chart-muted)",
                    },
                  ]
            }
            divergingColors={["var(--chart-ink)", "var(--muted-foreground)"]}
            tooltipLabel={(value) => monthPeriod(report, String(value)).label}
            selectedIndex={index}
            onBarClick={(m) => onPoint(m.month)}
          />
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm">
          <span className="text-figure">
            {cash
              ? amount("cash", money(row.net, true), period)
              : money(row.net, true)}{" "}
            <span className="font-sans text-sm font-normal tracking-normal text-muted-foreground">
              net
            </span>
          </span>
          {cash && link("cash", "Cash entries")}
        </div>
        <div
          className="mt-1 min-h-5 text-xs text-muted-foreground"
          aria-live="polite"
        >
          {before && prior
            ? `${money(row.net - before.net, true)} vs ${prior.label}`
            : selectedStartsLate
              ? `Records start ${formatDate(report.dataFrom!)}`
              : prior && previous.isFetching
                ? "Comparing…"
                : !prior
                  ? "No matching earlier period"
                  : null}
        </div>
        <div
          className={cn(
            "mt-3 grid text-sm [overflow-wrap:anywhere] tabular-nums",
            before ? "grid-cols-[1fr_auto_auto]" : "grid-cols-[1fr_auto]"
          )}
        >
          {before && (
            <div className="[grid-column:1/-1] grid grid-cols-subgrid gap-x-2 text-right text-kicker">
              <span />
              <span>Amount</span>
              <span>Change</span>
            </div>
          )}
          {cash ? (
            <>
              {line("In", row.inflow, prevCash?.inflow)}
              {line("Out", row.outflow, prevCash?.outflow)}
              {line("Transfers", row.transfers, prevCash?.transfers, true)}
            </>
          ) : (
            <>
              {line(link("income", "Income"), row.income, prevIE?.income)}
              {line(
                link("spending", "Expenses"),
                row.expenses,
                prevIE?.expenses
              )}
            </>
          )}
        </div>
        {cash ? (
          <div className="text-sm">
            <div className="mt-2 text-xs text-muted-foreground">
              {money(row.starting)} → {money(row.ending)} cash
              {opening !== 0 && ` · ${money(opening, true)} outside flow`}
            </div>
          </div>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">
            After refunds, excluding transfers.
          </p>
        )}
        {prior && !cached && previous.isError && (
          <SectionError
            message="Comparison unavailable."
            onRetry={() => void previous.refetch()}
          />
        )}
      </Explorer>
      <ReportTable
        rows={months}
        rowKey={(m) => m.month}
        selectedKey={row.month}
        defaultSort={{ id: "month", desc: true }}
        columns={[
          {
            id: "month",
            header: "Period",
            value: (m) => m.month,
            cell: (m) => monthPeriod(report, m.month).label,
          },
          ...columns.map((column) => {
            const scope =
              cash && column.id === "net"
                ? "cash"
                : !cash && column.id === "income"
                  ? "income"
                  : !cash && column.id === "expenses"
                    ? "spending"
                    : undefined
            if (!scope) return column
            return {
              ...column,
              cell: (m: T) =>
                amount(scope, column.cell?.(m), monthPeriod(report, m.month)),
              total: () => amount(scope, column.total?.(months)),
            }
          }),
        ]}
        onRowClick={(m) => {
          onPoint(m.month)
          document.getElementById("report-detail")?.focus()
        }}
        rowLabel={(m) => `Explain ${monthPeriod(report, m.month).label}`}
      />
    </>
  )
}

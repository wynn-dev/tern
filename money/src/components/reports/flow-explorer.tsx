import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowUpRightIcon } from "lucide-react"
import { dates, entrySearch, monthPeriod, previousPeriod } from "./comparison"
import {
  EntryAmount,
  Explorer,
  Figures,
  Headline,
  useChartHeight,
} from "./report-frame"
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
import {
  formatDate,
  formatMoney,
  formatMonthShort,
  formatPercent,
  today,
} from "@/lib/format"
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
      `${money(first.starting)} opening cash → ${money(last.ending)} closing cash${residual ? `, ${money(residual, true)} outside flow` : ""}`
    ) : (
      <>
        {amount("income", `${money(income)} income`)},{" "}
        {amount("spending", `${money(income - net)} net expenses`)}
        {income > 0 &&
          `, ${formatPercent(net / income, { digits: 1 })} savings rate`}
      </>
    )
  const link = (scope: "spending" | "income" | "cash", label: string) => (
    <Link
      to="/transactions"
      search={entrySearch(scope, period, query.accountIds)}
      className="inline-flex drill scroll-mb-28 items-center gap-1 max-md:min-h-10"
      aria-label={`${label} transactions, ${period.label}`}
    >
      {scope !== "cash" && (
        <span
          aria-hidden
          className={cn(
            "mr-0.5 size-2 shrink-0 rounded-[2px]",
            scope === "income" ? "bg-chart-ink" : "bg-chart-muted"
          )}
        />
      )}
      {label}
      <ArrowUpRightIcon className="size-3.5 @max-[15rem]:hidden" />
    </Link>
  )
  const line = (
    label: React.ReactNode,
    value: number,
    old?: number,
    signed = false,
    shown: React.ReactNode = money(value, signed)
  ) => (
    <div className="[grid-column:1/-1] grid min-h-8 grid-cols-subgrid items-center gap-x-2.5 @max-[15rem]:gap-x-1.5 last:border-t last:font-medium max-md:min-h-10">
      <span>{label}</span>
      <span className="text-right whitespace-nowrap">{shown}</span>
      {before && (
        <span className="text-right whitespace-nowrap text-muted-foreground">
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
        label={`${cash ? "Net cash flow" : "Income less expenses"}, ${dates(report)}`}
        value={cash ? amount("cash", money(net, true)) : money(net, true)}
        detail={
          report.dataFrom && report.from < report.dataFrom ? (
            <>
              {detail}. Records start {formatDate(report.dataFrom)}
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
        table={
          <Figures title="By month" note={`In ${currency}`}>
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
                  cell: (m) => {
                    const period = monthPeriod(report, m.month)
                    return (
                      <span className="whitespace-nowrap">
                        {period.full ? (
                          <>
                            <span className="@4xl:hidden">
                              {formatMonthShort(m.month)} {m.month.slice(0, 4)}
                            </span>
                            <span className="hidden @4xl:inline">
                              {period.label}
                            </span>
                          </>
                        ) : (
                          period.label
                        )}
                      </span>
                    )
                  },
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
                      amount(
                        scope,
                        column.cell?.(m),
                        monthPeriod(report, m.month)
                      ),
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
          </Figures>
        }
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
        <div
          className={cn(
            "grid",
            before ? "grid-cols-[1fr_auto_auto]" : "grid-cols-[1fr_auto]"
          )}
        >
          {before && prior && (
            <p className="[grid-column:1/-1] text-right text-[12px] text-muted-foreground">
              vs {prior.label}
            </p>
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
          {line(
            cash ? link("cash", "Net") : "Net",
            row.net,
            before?.net,
            true,
            cash ? amount("cash", money(row.net, true), period) : undefined
          )}
        </div>
        <p
          className="mt-2 text-[12px] text-muted-foreground empty:hidden"
          aria-live="polite"
        >
          {before
            ? null
            : selectedStartsLate
              ? `Records start ${formatDate(report.dataFrom!)}.`
              : prior && previous.isFetching
                ? "Comparing…"
                : !prior
                  ? "No matching earlier period."
                  : null}
        </p>
        <p className="mt-2 text-[12px] text-muted-foreground">
          {cash
            ? `${money(row.starting)} → ${money(row.ending)} cash${opening !== 0 ? `, ${money(opening, true)} outside flow` : ""}`
            : "After refunds, without transfers."}
        </p>
        {prior && !cached && previous.isError && (
          <SectionError
            message="Comparison unavailable."
            onRetry={() => void previous.refetch()}
          />
        )}
      </Explorer>
    </>
  )
}

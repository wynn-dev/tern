import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { completeTotal, dates } from "./comparison"
import {
  Explorer,
  FACT,
  Figures,
  Headline,
  ReportFrame,
  useChartHeight,
} from "./report-frame"
import { ReportTable } from "./report-table"
import type { ExplorerProps } from "./report-frame"
import type { ReportColumn } from "./report-table"
import type {
  Conversion,
  NetWorthAccount,
  NetWorthReport as Report,
} from "@/shared/reports"
import { AreaTrend } from "@/components/charts"
import { Money } from "@/components/money"
import { SectionError } from "@/components/states"
import { queries } from "@/lib/api"
import {
  addDays,
  formatDate,
  formatMoney,
  formatPercent,
  formatQuantity,
} from "@/lib/format"
import { cn } from "@/lib/utils"

const SECTIONS = [
  { label: "Cash", rows: (a: NetWorthAccount) => a.group === "cash" },
  { label: "Credit", rows: (a: NetWorthAccount) => a.group === "credit" },
  {
    label: "Investments",
    rows: (a: NetWorthAccount) => a.group === "investments",
  },
]

export function NetWorthReport(props: ExplorerProps) {
  const result = useQuery(queries.netWorth(props.query))
  return (
    <ReportFrame query={result}>
      {(report) => <Worth {...props} report={report} />}
    </ReportFrame>
  )
}

function Worth({
  report,
  query,
  point,
  onPoint,
  currency,
}: ExplorerProps & { report: Report }) {
  const height = useChartHeight()
  const { points, accounts } = report
  const last = points[points.length - 1]
  const start = completeTotal(accounts.map((a) => a.start))
  const change = completeTotal(accounts.map((a) => a.change))
  const selected = points.find((p) => p.date === point) ?? last
  const index = points.indexOf(selected)
  const prior = points[index - 1]
  const from = prior ? addDays(prior.date, 1) : report.from
  const detail = useQuery(
    queries.netWorth({
      from,
      to: selected.date,
      accountIds: query.accountIds,
      step: "month",
    })
  )
  const rows = detail.data?.accounts ?? []
  const delta = completeTotal(rows.map((a) => a.change))
  const matches =
    detail.data &&
    completeTotal(rows.map((a) => a.end)) === selected.netWorth &&
    completeTotal(rows.map((a) => a.start)) === (prior?.netWorth ?? start)
  const drivers = rows
    .filter((a) => a.change)
    .sort((a, b) => Math.abs(b.change!) - Math.abs(a.change!))
    .slice(0, 2)
  const money = (amount: number, signed = false) =>
    formatMoney(amount, currency, { signed })
  return (
    <>
      <Headline
        label={`${report.leftOut.length ? "Partial net worth" : "Net worth"} on ${formatDate(last.date)}`}
        value={money(last.netWorth)}
        detail={
          change === null
            ? "Change unavailable without both exchange rates"
            : `${money(change, true)}${start && start > 0 ? ` (${formatPercent(change / start, { signed: true, digits: 1 })})` : ""} since opening on ${formatDate(report.from)}`
        }
      />
      {(report.missingRates || change === null) && (
        <p className="text-sm text-warning" role="status">
          Missing exchange rates.{" "}
          {report.leftOut.length
            ? `Latest value excludes ${report.leftOut.join(", ")}.`
            : "Some earlier balances are incomplete."}
        </p>
      )}
      <Explorer
        index={index}
        length={points.length}
        label={formatDate(selected.date)}
        select={(i) => onPoint(points[i].date)}
        table={
          <Figures
            title="All movements"
            note={`${dates(report)}, in ${currency}`}
          >
            <ReportTable
              rows={accounts}
              rowKey={(a) => a.id}
              sections={SECTIONS}
              defaultSort={{ id: "end", desc: true }}
              columns={columns(currency)}
            />
          </Figures>
        }
        plot={
          <AreaTrend
            data={points.map((p) => ({
              ...p,
              x: report.step === "month" ? p.date.slice(0, 7) : p.date,
            }))}
            x="x"
            baseline="auto"
            curve="linear"
            xFormat={
              report.step === "day" && points.length < 45 ? "date" : "month"
            }
            series={[
              {
                key: "netWorth",
                label: report.missingRates
                  ? "Net worth, known balances"
                  : "Net worth",
              },
            ]}
            tooltipLabel={(value) =>
              formatDate(
                points.find((p) => p.date.startsWith(String(value)))!.date
              )
            }
            currency={currency}
            height={height}
            selectedIndex={index}
            onPointClick={(row) => onPoint(row.date)}
          />
        }
      >
        {[
          ["Assets", selected.assets],
          ["Debt", -selected.liabilities],
        ].map(([name, value]) => (
          <div key={name} className={FACT}>
            <span>{name}</span>
            <span>{money(value as number)}</span>
          </div>
        ))}
        <div className={cn(FACT, "border-t font-medium")}>
          <span>
            {report.missingRates ? "Net worth, known balances" : "Net worth"}
          </span>
          <span>{money(selected.netWorth)}</span>
        </div>
        <div className="mt-4 border-t pt-1.5" aria-live="polite">
          {detail.isError ? (
            <SectionError
              message="Couldn’t load movements."
              onRetry={() => void detail.refetch()}
            />
          ) : !detail.data ? (
            <p className="py-1.5 text-muted-foreground">Loading movements…</p>
          ) : delta === null || !matches ? (
            <p className="py-1.5 text-muted-foreground">
              Not enough comparable balances for this period.
            </p>
          ) : (
            <>
              <div className={cn(FACT, "font-medium")}>
                <span>Since {formatDate(addDays(from, -1))}</span>
                <span>{money(delta, true)}</span>
              </div>
              {drivers.length > 0 && (
                <p className="pt-1 text-[12px] text-muted-foreground">
                  Largest movements
                </p>
              )}
              {drivers.map((a) => (
                <Link
                  className={cn(FACT, "group scroll-mb-28 outline-none")}
                  key={a.id}
                  to="/accounts/$id"
                  params={{ id: String(a.id) }}
                  // The account's entries for the same dates as this change.
                  search={{ register: { from, to: selected.date } }}
                >
                  <span className="truncate underline decoration-border underline-offset-4 group-hover:decoration-current group-focus-visible:decoration-current group-focus-visible:decoration-2">
                    {a.name}
                  </span>
                  <span>{money(a.change!, true)}</span>
                </Link>
              ))}
            </>
          )}
        </div>
        <p className="mt-2 text-[12px] text-muted-foreground">
          Changes include deposits, valuations and exchange rates, not just
          returns.
        </p>
      </Explorer>
    </>
  )
}

function columns(currency: string): ReportColumn<NetWorthAccount>[] {
  const total = (pick: (a: NetWorthAccount) => number | null) =>
    function Total(rows: NetWorthAccount[]) {
      const value = completeTotal(rows.map(pick))
      return value === null ? (
        "—"
      ) : (
        <Money cents={value} currency={currency} symbol={false} />
      )
    }
  return [
    {
      id: "name",
      header: "Account",
      value: (a) => a.name,
      cell: (a) => (
        <>
          <Link
            className="drill scroll-mb-28 underline decoration-border underline-offset-4 hover:decoration-current"
            to="/accounts/$id"
            params={{ id: String(a.id) }}
          >
            {a.name}
          </Link>
          {a.currency !== currency && (
            <span className="text-muted-foreground"> {a.currency}</span>
          )}
        </>
      ),
    },
    {
      id: "start",
      header: "Start",
      value: (a) => a.start,
      cell: (a) => (
        <Converted
          value={a.start}
          conversion={a.startConversion}
          currency={currency}
          own={a.currency}
        />
      ),
      total: total((a) => a.start),
    },
    {
      id: "end",
      header: "End",
      value: (a) => a.end,
      cell: (a) => (
        <Converted
          value={a.end}
          conversion={a.endConversion}
          currency={currency}
          own={a.currency}
        />
      ),
      total: total((a) => a.end),
    },
    {
      id: "change",
      header: "Change",
      value: (a) => a.change,
      cell: (a) =>
        a.change === null ? (
          <span className="text-muted-foreground">–</span>
        ) : (
          formatMoney(a.change, currency, { signed: true, symbol: false })
        ),
      total: (rows) => {
        const value = completeTotal(rows.map((r) => r.change))
        return value === null
          ? "—"
          : formatMoney(value, currency, { signed: true, symbol: false })
      },
    },
  ]
}

/** A budget-currency cell; for another currency, its own amount and rate on demand. */
function Converted({
  value,
  conversion,
  currency,
  own,
}: {
  value: number | null
  conversion: Conversion | null
  currency: string
  own: string
}) {
  if (value === null)
    return <span className="text-muted-foreground">No rate yet</span>
  const text = <Money cents={value} currency={currency} symbol={false} />
  if (!conversion) return text
  return (
    <details>
      <summary className="cursor-pointer list-none rounded-sm underline [&::-webkit-details-marker]:hidden decoration-muted-foreground/50 decoration-dotted underline-offset-4">
        {text}
      </summary>
      <div className="mt-1 text-xs text-muted-foreground">
        {formatMoney(conversion.amount, own)} ×{" "}
        {formatQuantity(conversion.rate, 6)}
        <br />
        ECB, {formatDate(conversion.rateDate)}
      </div>
    </details>
  )
}

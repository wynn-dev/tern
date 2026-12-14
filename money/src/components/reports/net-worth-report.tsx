import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { completeTotal, dates } from "./comparison"
import { Explorer, Headline, ReportFrame, useChartHeight } from "./report-frame"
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
        label={`${report.leftOut.length ? "Partial net worth" : "Net worth"} · ${formatDate(last.date)}`}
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
        {points.length > 1 && (
          <p className="text-figure">{money(selected.netWorth)}</p>
        )}
        <p className="mt-1 text-xs text-muted-foreground">
          {report.missingRates && "Known balances · "}
          {money(selected.assets)} assets − {money(selected.liabilities)} debt
        </p>
        <div
          className="mt-4 border-t pt-3 text-sm tabular-nums"
          aria-live="polite"
        >
          {detail.isError ? (
            <SectionError
              message="Couldn't load movements."
              onRetry={() => void detail.refetch()}
            />
          ) : !detail.data ? (
            "Loading movements…"
          ) : delta === null || !matches ? (
            "Not enough comparable balances for this period."
          ) : (
            <>
              <div className="mb-1 flex flex-wrap justify-between gap-1 font-medium">
                <span>Since {formatDate(addDays(from, -1))}</span>
                <span>{money(delta, true)}</span>
              </div>
              {drivers.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Largest movements
                </p>
              )}
              {drivers.map((a) => (
                <Link
                  className="flex min-h-9 scroll-mb-28 items-center justify-between gap-2 hover:underline"
                  key={a.id}
                  to="/accounts/$id"
                  params={{ id: String(a.id) }}
                  // The account's entries for the same dates as this change.
                  search={{ register: { from, to: selected.date } }}
                >
                  <span className="truncate underline decoration-border underline-offset-4">
                    {a.name}
                  </span>
                  <span>{money(a.change!, true)}</span>
                </Link>
              ))}
            </>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Balance changes include deposits, valuations and exchange rates, not
          just returns.
        </p>
      </Explorer>
      <div className="min-w-0 space-y-2">
        <h3 className="text-title">
          All movements{" "}
          <span className="font-sans text-[13px] font-normal text-muted-foreground">
            · {dates(report)}
          </span>
        </h3>
        <ReportTable
          rows={accounts}
          rowKey={(a) => a.id}
          sections={SECTIONS}
          defaultSort={{ id: "end", desc: true }}
          columns={columns(currency)}
        />
      </div>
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
            <span className="text-muted-foreground"> · {a.currency}</span>
          )}
        </>
      ),
    },
    {
      id: "start",
      header: `Start · ${currency}`,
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
      header: `End · ${currency}`,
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
      header: `Change · ${currency}`,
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
      <summary className="cursor-pointer underline decoration-muted-foreground/50 decoration-dotted underline-offset-4">
        {text}
      </summary>
      <div className="mt-1 text-xs text-muted-foreground">
        {formatMoney(conversion.amount, own)} ×{" "}
        {formatQuantity(conversion.rate, 6)}
        <br />
        ECB · {formatDate(conversion.rateDate)}
      </div>
    </details>
  )
}

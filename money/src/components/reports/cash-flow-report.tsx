import { useQuery } from "@tanstack/react-query"
import { ReportFrame } from "./report-frame"
import { FlowExplorer } from "./flow-explorer"
import type { ExplorerProps } from "./report-frame"
import type { ReportColumn } from "./report-table"
import type { CashFlowMonth } from "@/shared/reports"
import { Money } from "@/components/money"
import { queries } from "@/lib/api"
import { formatMoney } from "@/lib/format"

export function CashFlowReport(props: ExplorerProps) {
  const result = useQuery(queries.cashFlow(props.query))
  return (
    <ReportFrame query={result}>
      {(report) => (
        <FlowExplorer
          {...props}
          report={report}
          columns={columns(props.currency)}
        />
      )}
    </ReportFrame>
  )
}

function columns(currency: string): ReportColumn<CashFlowMonth>[] {
  const money = (
    id: keyof CashFlowMonth,
    header: string,
    total?: (rows: CashFlowMonth[]) => number,
    signed = false
  ): ReportColumn<CashFlowMonth> => ({
    id,
    header: `${header} · ${currency}`,
    value: (m) => m[id],
    cell: (m) =>
      signed ? (
        formatMoney(m[id] as number, currency, { signed, symbol: false })
      ) : (
        <Money cents={m[id] as number} currency={currency} symbol={false} />
      ),
    total:
      total &&
      ((rows) => formatMoney(total(rows), currency, { signed, symbol: false })),
  })
  // Totals: the first month's start, the flows summed, the last month's end.
  const byMonth = (rows: CashFlowMonth[]) =>
    [...rows].sort((a, b) => a.month.localeCompare(b.month))
  return [
    money("starting", "Starting", (rows) => byMonth(rows)[0].starting),
    money("inflow", "In", (rows) => sum(rows.map((r) => r.inflow))),
    money("outflow", "Out", (rows) => sum(rows.map((r) => r.outflow))),
    money(
      "transfers",
      "Transfers",
      (rows) => sum(rows.map((r) => r.transfers)),
      true
    ),
    money("net", "Net", (rows) => sum(rows.map((r) => r.net)), true),
    money("ending", "Ending", (rows) => byMonth(rows).at(-1)!.ending),
  ]
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0)
}

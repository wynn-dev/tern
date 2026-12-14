import { useQuery } from "@tanstack/react-query"
import { ReportFrame } from "./report-frame"
import { FlowExplorer } from "./flow-explorer"
import type { ExplorerProps } from "./report-frame"
import type { ReportColumn } from "./report-table"
import type { IncomeExpenseMonth } from "@/shared/reports"
import { Money } from "@/components/money"
import { queries } from "@/lib/api"
import { formatMoney, formatPercent } from "@/lib/format"

export function IncomeExpensesReport(props: ExplorerProps) {
  const result = useQuery(queries.incomeExpenses(props.query))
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

function columns(currency: string): ReportColumn<IncomeExpenseMonth>[] {
  const money = (pick: (m: IncomeExpenseMonth) => number, signed = false) => ({
    value: pick,
    cell: (m: IncomeExpenseMonth) =>
      signed ? (
        formatMoney(pick(m), currency, { signed, symbol: false })
      ) : (
        <Money cents={pick(m)} currency={currency} symbol={false} />
      ),
    total: (rows: IncomeExpenseMonth[]) =>
      formatMoney(sum(rows.map(pick)), currency, { signed, symbol: false }),
  })
  return [
    { id: "income", header: `Income · ${currency}`, ...money((m) => m.income) },
    {
      id: "expenses",
      header: `Expenses · ${currency}`,
      ...money((m) => m.expenses),
    },
    { id: "net", header: `Net · ${currency}`, ...money((m) => m.net, true) },
    {
      id: "savingsRate",
      header: "Savings rate",
      value: (m) => m.savingsRate,
      cell: (m) =>
        m.savingsRate === null ? (
          <span className="text-muted-foreground">–</span>
        ) : (
          formatPercent(m.savingsRate)
        ),
      total: (rows) => {
        const income = sum(rows.map((r) => r.income))
        return income > 0
          ? formatPercent(sum(rows.map((r) => r.net)) / income)
          : ""
      },
    },
  ]
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0)
}

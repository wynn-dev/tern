import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowLeftIcon, ArrowUpRightIcon, ChevronRightIcon } from "lucide-react"
import { useEffect, useRef } from "react"
import { dates, entrySearch, spendingComparison } from "./comparison"
import { EntryAmount, Headline, ReportFrame } from "./report-frame"
import { ReportTable } from "./report-table"
import type { ReportColumn } from "./report-table"
import type { ReportQuery, SpendingReport as Report } from "@/shared/reports"
import { EmptyState } from "@/components/states"
import { queries } from "@/lib/api"
import {
  firstDay,
  formatDate,
  formatMoney,
  formatPercent,
  lastDay,
  monthOf,
} from "@/lib/format"

export function SpendingReport({
  query,
  currency,
  group,
}: {
  query: ReportQuery
  currency: string
  group?: number
}) {
  const result = useQuery(queries.spending(query))
  return (
    <ReportFrame query={result}>
      {(report) => (
        <Spending
          report={report}
          currency={currency}
          group={group}
          accountIds={query.accountIds}
        />
      )}
    </ReportFrame>
  )
}

type Row = { id: number | null; name: string; amount: number; previous: number }

function Spending({
  report,
  currency,
  group,
  accountIds,
}: {
  report: Report
  currency: string
  group?: number
  accountIds?: number[]
}) {
  const selected = report.groups.find((g) => (g.groupId ?? 0) === group)
  const previous = spendingComparison(report)
  const rows: Row[] = selected
    ? selected.categories
        .filter((c) => previous || c.amount)
        .map((c) => ({ ...c, id: c.categoryId }))
    : report.groups
        .filter((g) => previous || g.categories.some((c) => c.amount))
        .map((g) => ({ ...g, id: g.groupId }))
  const entryAmount = (
    value: string,
    period: Pick<Report, "from" | "to">,
    row?: Row
  ) => {
    const groupRow = row
      ? selected
        ? undefined
        : report.groups.find((g) => g.groupId === row.id)
      : selected
    const categories = groupRow?.groupId
      ? groupRow.categories.flatMap((c) =>
          c.categoryId === null ? [] : [c.categoryId]
        )
      : row
        ? row.id
        : groupRow?.groupId
    return (
      <EntryAmount
        search={entrySearch("spending", period, accountIds, categories)}
      >
        {value}
      </EntryAmount>
    )
  }
  const total = selected?.amount ?? report.total
  const before = selected?.previous ?? report.previousTotal
  const biggest = [...rows].sort(
    (a, b) => Math.abs(b.amount - b.previous) - Math.abs(a.amount - a.previous)
  )[0]
  const money = (n: number, signed = false) =>
    formatMoney(n, currency, { signed })
  const cell = (n: number, signed = false) =>
    formatMoney(n, currency, { symbol: false, signed })
  const average = (n: number) => cell(Math.round(n / report.months))
  const share = (n: number) =>
    report.total > 0 ? formatPercent(n / report.total, { digits: 1 }) : "—"
  const partial =
    report.from !== firstDay(monthOf(report.from)) ||
    report.to !== lastDay(monthOf(report.to))
  const covered = report.dataFrom && report.dataFrom <= report.from
  const amounts = rows.flatMap((r) =>
    previous ? [r.amount, r.previous] : [r.amount]
  )
  const min = Math.min(0, ...amounts)
  const span = Math.max(0, ...amounts) - min || 1
  const position = (n: number) => `${(100 * (n - min)) / span}%`
  const root = useRef<HTMLDivElement>(null)
  const lastGroup = useRef(group)
  useEffect(() => {
    if (lastGroup.current !== group) root.current?.focus()
    lastGroup.current = group
  }, [group])
  const columns: ReportColumn<Row>[] = [
    {
      id: "name",
      header: selected ? "Category" : "Group",
      value: (r) => r.name,
      cell: (r) => {
        const content = (
          <>
            <span className="flex items-center justify-between gap-1 group-hover:underline">
              {r.name}
              {selected || r.id === null ? (
                <ArrowUpRightIcon className="size-3.5 shrink-0" />
              ) : (
                <ChevronRightIcon className="size-3.5 shrink-0" />
              )}
            </span>
            <span aria-hidden className="relative my-1.5 block h-1.5">
              <span
                className="absolute inset-y-0 rounded-[1px] bg-chart-ink"
                style={{
                  left: position(Math.min(0, r.amount)),
                  width: `${(Math.abs(r.amount) * 100) / span}%`,
                }}
              />
              {min < 0 && (
                <span
                  className="absolute -inset-y-0.5 w-px bg-muted-foreground"
                  style={{ left: position(0) }}
                />
              )}
              {previous && (
                <span
                  className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground ring-2 ring-background"
                  style={{ left: position(r.previous) }}
                />
              )}
            </span>
          </>
        )
        const className =
          "group block w-full scroll-mb-28 min-w-[clamp(7.5rem,27vw,24rem)] py-1"
        if (!selected && r.id !== null)
          return (
            <Link
              className={className}
              aria-label={`Categories in ${r.name}`}
              to="/reports/$report"
              params={{ report: "spending" }}
              search={(prev) => ({ ...prev, group: r.id ?? 0 })}
            >
              {content}
            </Link>
          )
        return (
          <Link
            className={className}
            to="/transactions"
            aria-label={`${r.name} entries, ${dates(report)}`}
            search={entrySearch("spending", report, accountIds, r.id)}
          >
            {content}
          </Link>
        )
      },
    },
    {
      id: "amount",
      header: "Net",
      value: (r) => r.amount,
      cell: (r) => entryAmount(cell(r.amount), report, r),
      total: () => entryAmount(cell(total), report),
    },
  ]
  if (previous)
    columns.push(
      {
        id: "change",
        header: "Change",
        value: (r) => r.amount - r.previous,
        cell: (r) => cell(r.amount - r.previous, true),
        total: () => cell(total - before, true),
      },
      {
        id: "previous",
        header: "Before",
        value: (r) => r.previous,
        cell: (r) =>
          r.previous ? entryAmount(cell(r.previous), previous, r) : cell(0),
        total: () => entryAmount(cell(before), previous),
      }
    )
  columns.push({
    id: "share",
    header: "Of total",
    value: (r) => (report.total > 0 ? r.amount / report.total : null),
    cell: (r) => share(r.amount),
    total: () => share(total),
  })
  if (covered)
    columns.push({
      id: "perMonth",
      header: "Per month",
      value: (r) => r.amount / report.months,
      cell: (r) => average(r.amount),
      total: () => average(total),
    })
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="flex min-w-0 flex-col gap-5 outline-none"
    >
      {group !== undefined && (
        <Link
          className="-my-1 inline-flex w-fit items-center gap-1.5 rounded-sm text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand max-md:min-h-10"
          to="/reports/$report"
          params={{ report: "spending" }}
          search={(prev) => ({ ...prev, group: undefined })}
        >
          <ArrowLeftIcon className="size-4" />
          All groups
        </Link>
      )}
      {!rows.length || (group !== undefined && !selected) ? (
        <EmptyState
          title="No net spending for this selection"
          description="Transfers and opening balances aren't spending."
        />
      ) : (
        <>
          <Headline
            label={`${selected?.name ?? "Net spending"}, ${dates(report)}`}
            value={entryAmount(money(total), report)}
            detail={
              previous
                ? `${money(total - before, true)} vs ${dates(previous)}`
                : !covered && report.dataFrom
                  ? `Records start ${formatDate(report.dataFrom)}`
                  : "No matching earlier period"
            }
          >
            {previous && biggest && biggest.amount !== biggest.previous && (
              <div className="text-sm">
                <p className="text-kicker">Largest change</p>
                <p className="text-figure [overflow-wrap:anywhere]">
                  {biggest.name}{" "}
                  <span className="tabular-nums">
                    {money(biggest.amount - biggest.previous, true)}
                  </span>
                </p>
              </div>
            )}
          </Headline>
          <div className="space-y-2">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-4 rounded-[1px] bg-chart-ink" />
                After refunds, without transfers, in {currency}
              </span>
              {previous && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-0.5 bg-foreground" />
                  Before, {dates(previous)}
                </span>
              )}
            </div>
            <div className="-mx-2">
              <ReportTable
                rows={rows}
                rowKey={(r) => r.id ?? 0}
                columns={columns}
                defaultSort={{ id: "amount", desc: true }}
              />
            </div>
            {partial && covered && (
              <p className="text-xs text-muted-foreground">
                Averages count partial months as one month.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  )
}

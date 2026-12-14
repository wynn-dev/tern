import { useQuery } from "@tanstack/react-query"
import { Link, createFileRoute, notFound } from "@tanstack/react-router"
import { useEffect, useRef } from "react"
import { CashFlowReport } from "@/components/reports/cash-flow-report"
import { ReportFilters } from "@/components/reports/filters"
import { IncomeExpensesReport } from "@/components/reports/income-expenses-report"
import { NetWorthReport } from "@/components/reports/net-worth-report"
import {
  REPORTS,
  reportQuery,
  validateReportSearch,
} from "@/components/reports/search"
import { SpendingReport } from "@/components/reports/spending-report"
import { Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { EmptyState, SectionError, SkeletonChart } from "@/components/states"
import type { ReportId, ReportSearch } from "@/components/reports/search"
import { queries } from "@/lib/api"
import { cn } from "@/lib/utils"

export const Route = createFileRoute("/_app/reports/$report")({
  validateSearch: validateReportSearch,
  beforeLoad: ({ params }) => {
    if (!REPORTS.some((r) => r.id === params.report)) throw notFound()
  },
  component: Reports,
})

function Reports() {
  const report = Route.useParams().report as ReportId
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const settings = useQuery(queries.settings())
  const accounts = useQuery(queries.accounts())
  const currency = settings.data?.currency
  const offered = accounts.data?.filter(
    (a) =>
      report === "net-worth" ||
      (a.onBudget &&
        (report !== "cash-flow" ||
          ["checking", "savings", "cash"].includes(a.type)))
  )
  const ignored = search.accounts?.filter(
    (id) => !offered?.some((a) => a.id === id)
  )
  const update = (next: Partial<ReportSearch>) =>
    void navigate({
      search: (prev) =>
        validateReportSearch({ ...prev, point: undefined, ...next }),
      replace: true,
      resetScroll: false,
    })
  const query = reportQuery(search)
  const explorer = {
    query,
    point: search.point,
    onPoint: (point: string) => update({ point }),
  }
  const strip = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = strip.current
    const active = nav?.querySelector<HTMLElement>("[aria-current=page]")
    if (nav && active)
      nav.scrollLeft =
        active.offsetLeft + (active.offsetWidth - nav.clientWidth) / 2
  }, [report])

  return (
    <Page title="Reports">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <nav
          ref={strip}
          aria-label="Reports"
          className="relative flex w-full max-w-full [scrollbar-width:none] justify-between gap-2 overflow-x-auto text-sm whitespace-nowrap sm:w-auto sm:gap-5"
        >
          {REPORTS.map((r) => (
            <Link
              key={r.id}
              to="/reports/$report"
              params={{ report: r.id }}
              search={
                r.id === report
                  ? search
                  : { ...search, group: undefined, point: undefined }
              }
              aria-current={r.id === report ? "page" : undefined}
              className={cn(
                "inline-flex min-h-10 items-center border-b-2 outline-offset-[-2px]",
                r.id === report
                  ? "border-current font-medium"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              {r.id === "income-expenses" ? (
                <>
                  Income
                  <span className="sr-only sm:not-sr-only">
                    &nbsp;&amp; expenses
                  </span>
                </>
              ) : (
                r.label
              )}
            </Link>
          ))}
        </nav>
        <ReportFilters
          search={search}
          onChange={(next) => update({ ...next, group: undefined })}
          accounts={offered ?? []}
        />
      </div>
      {(!accounts.data && accounts.isError) ||
      (!currency && settings.isError) ? (
        <SectionError
          message="Couldn't load report settings."
          onRetry={() => {
            void accounts.refetch()
            void settings.refetch()
          }}
        />
      ) : !currency || !offered ? (
        <SkeletonChart height={280} />
      ) : ignored?.length ? (
        <EmptyState
          title="Some selected accounts aren't covered"
          description={
            report === "cash-flow"
              ? "Cash flow covers on-budget checking, savings and cash accounts."
              : "Choose accounts covered by this report."
          }
        >
          <Button
            variant="outline"
            onClick={() => update({ accounts: undefined })}
          >
            Show all eligible accounts
          </Button>
        </EmptyState>
      ) : report === "net-worth" ? (
        <NetWorthReport {...explorer} currency={currency} />
      ) : report === "spending" ? (
        <SpendingReport
          query={query}
          currency={currency}
          group={search.group}
        />
      ) : report === "income-expenses" ? (
        <IncomeExpensesReport {...explorer} currency={currency} />
      ) : (
        <CashFlowReport {...explorer} currency={currency} />
      )}
    </Page>
  )
}

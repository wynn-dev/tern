import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Link, createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { ConnectBankDialog } from "@/components/connections/enable-banking/connect-bank-dialog"
import { live } from "@/components/overview/live"
import { period, dateline } from "@/components/overview/month-review"
import { NeedsAttention } from "@/components/overview/needs-attention"
import { NetWorth } from "@/components/overview/net-worth"
import { SpendingThisMonth } from "@/components/overview/spending-this-month"
import { ThisMonth } from "@/components/overview/this-month"
import { Page } from "@/components/page"
import { EmptyState, QueryState, SkeletonChart } from "@/components/states"
import { RenewalsEntry } from "@/components/subscriptions/renewals-entry"
import { Button } from "@/components/ui/button"
import { queries } from "@/lib/api"
import { canManage, embedded } from "@/lib/platform"
import { currentMonth, formatMonth } from "@/lib/format"

export const Route = createFileRoute("/_app/")({
  validateSearch: (raw: Record<string, unknown>): { through?: string } => ({
    through:
      typeof raw.through === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.through)
        ? raw.through
        : undefined,
  }),
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(queries.settings())
    void queryClient.prefetchQuery(queries.accounts())
    if (embedded && queryClient.getQueryData(queries.accounts().queryKey)?.length) {
      void queryClient.prefetchQuery(queries.spendingByDay())
      void queryClient.prefetchQuery(queries.netWorth({ step: "week" }))
    }
  },
  component: Overview,
})

function Overview() {
  const settings = useQuery(queries.settings())
  const accounts = useQuery({ ...queries.accounts(), ...live })
  // Share the server's changing day boundary with the plan, even when the
  // page stays open across midnight and no account balance changes.
  const daily = useQuery({
    ...queries.spendingByDay(),
    ...live,
    enabled: !!accounts.data?.length,
  })
  const month = daily.data?.current.month ?? currentMonth()
  const { through } = Route.useSearch()
  const [scrub, setScrub] = useState<{ month: string; day: number } | null>(
    null
  )
  const preview = scrub?.month === month ? scrub.day : null
  const range = daily.data ? period(daily.data, through) : undefined
  const report = useQuery({
    ...queries.spending(range),
    ...live,
    enabled: !!range && !!accounts.data?.length,
    placeholderData: keepPreviousData,
  })
  const day = preview ?? Number(range?.to.slice(8))
  const header = {
    title: formatMonth(month).replace(/\s*\d{4}$/, ""),
    dateline:
      daily.data && accounts.data?.length
        ? dateline(daily.data, day, report.data?.dataFrom)
        : undefined,
  }
  const navigate = Route.useNavigate()
  // The same query ThisMonth reads, so Needs you can stand on its own.
  const budget = useQuery({ ...queries.budget(month), ...live })
  const renewals = (
    <div className="md:col-span-2 lg:col-span-1 [&_a.flex]:min-h-11 [&_a.flex]:items-center md:[&_a.flex]:min-h-9 [&_h2]:text-title">
      <RenewalsEntry />
    </div>
  )
  return (
    <Page {...header}>
      <QueryState
        query={accounts}
        skeleton={<SkeletonChart />}
        error="Couldn’t load accounts."
      >
        {(all) =>
          all.length === 0 ? (
            <div className="mx-auto flex w-full max-w-xl flex-col gap-8">
              <EmptyState
                title="Add your first account"
                description="Money starts from your accounts: add one by hand, import a file or connect a bank."
              >
                <div className="flex flex-wrap gap-2">
                  {embedded && canManage() && (
                    <Button asChild>
                      <Link to="/setup">Set up Money</Link>
                    </Button>
                  )}
                  <Button
                    asChild
                    variant={embedded && canManage() ? "outline" : "default"}
                  >
                    <Link to="/accounts" search={{ add: "choose" }}>
                      Add account
                    </Link>
                  </Button>
                  {canManage() && (
                    <Button asChild variant="outline">
                      <Link to="/accounts" search={{ add: "bank" }}>
                        Connect a bank
                      </Link>
                    </Button>
                  )}
                </div>
              </EmptyState>
              <div className="border-t border-rule pt-5">{renewals}</div>
            </div>
          ) : (
            <QueryState
              query={settings}
              skeleton={<SkeletonChart />}
              error="Couldn’t load currency settings."
            >
              {({ currency }) => (
                <div className="grid w-full lg:[&:not(:has([data-needs]))_aside>:first-child]:pt-0 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr] lg:gap-x-8 xl:gap-x-10">
                  {/* What needs the person leads a single column, and heads
                      the side column when there is one. */}
                  <div className="mb-6 hidden border-b border-rule pb-5 has-[[data-needs]]:block lg:col-start-2 lg:row-start-1 lg:mb-0 lg:border-b-0 lg:border-l lg:pb-0 lg:pl-8 xl:pl-10">
                    <div className="lg:border-b lg:border-rule lg:pb-5">
                      <NeedsAttention
                        currency={currency}
                        budget={budget.data}
                      />
                    </div>
                  </div>
                  <div className="min-w-0 lg:col-start-1 lg:row-span-2 lg:row-start-1">
                    <QueryState
                      query={daily}
                      skeleton={<SkeletonChart height={360} />}
                      error="Couldn’t load daily spending."
                    >
                      {(data) => (
                        <SpendingThisMonth
                          key={data.current.month}
                          data={data}
                          currency={currency}
                          day={day}
                          preview={preview}
                          setPreview={(value) =>
                            setScrub(
                              value === null ? null : { month, day: value }
                            )
                          }
                          report={report}
                          onChange={(date) =>
                            void navigate({
                              search: { through: date },
                              replace: true,
                              resetScroll: false,
                            })
                          }
                        />
                      )}
                    </QueryState>
                  </div>
                  {/* One rhythm for the side column: hairlines between its
                      parts. Two parts a row when Home is too narrow for a
                      side column, so the space beside each part isn't lost. */}
                  <aside className="mt-2 grid min-w-0 content-start gap-x-8 border-t border-rule md:grid-cols-2 lg:col-start-2 lg:row-start-2 lg:mt-0 lg:grid-cols-1 lg:border-t-0 lg:border-l lg:pl-8 xl:pl-10 [&>*]:border-b [&>*]:border-rule [&>*]:py-5 [&>*:last-child]:border-b-0">
                    <ThisMonth
                      currency={currency}
                      month={month}
                      elapsed={daily.data?.current.days.length}
                    />
                    <NetWorth currency={currency} accounts={all} />
                    {renewals}
                  </aside>
                </div>
              )}
            </QueryState>
          )
        }
      </QueryState>
      {canManage() && (
        <ConnectBankDialog open={false} onOpenChange={() => {}} />
      )}
    </Page>
  )
}

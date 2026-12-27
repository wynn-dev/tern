import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Link, createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { ConnectBankDialog } from "@/components/connections/enable-banking/connect-bank-dialog"
import { ComingUp, Latest } from "@/components/overview/latest"
import { live } from "@/components/overview/live"
import { period, dateline } from "@/components/overview/month-review"
import { NeedsAttention } from "@/components/overview/needs-attention"
import { NetWorth, WorthNow } from "@/components/overview/net-worth"
import {
  DayStepper,
  Spent,
  SpendingThisMonth,
} from "@/components/overview/spending-this-month"
import { ThisMonth } from "@/components/overview/this-month"
import { ListHeader, Pane, Split } from "@/components/split"
import {
  EmptyState,
  QueryState,
  SectionError,
  SkeletonChart,
} from "@/components/states"
import { Button } from "@/components/ui/button"
import { queries } from "@/lib/api"
import { canManage, embedded } from "@/lib/platform"
import { addDays, currentMonth, firstDay, formatMonth } from "@/lib/format"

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
    if (
      embedded &&
      queryClient.getQueryData(queries.accounts().queryKey)?.length
    ) {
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
  const navigate = Route.useNavigate()
  const select = (next: number) => {
    setScrub(null)
    const last = daily.data!.current.days.length
    void navigate({
      search: {
        through: next === last ? undefined : addDays(firstDay(month), next - 1),
      },
      replace: true,
      resetScroll: false,
    })
  }
  // The same query ThisMonth reads, so Needs you can stand on its own.
  const budget = useQuery({ ...queries.budget(month), ...live })

  if (accounts.data?.length === 0) return <Start />
  const currency = settings.data?.currency
  const failed = [accounts, settings].find((q) => q.isError && !q.data)
  const needs = currency && (
    <NeedsAttention currency={currency} budget={budget.data} />
  )
  const name = formatMonth(month).replace(/\s*\d{4}$/, "")
  const history = report.data?.dataFrom
  const today = daily.data?.current.days.length
  const pane = (stacked: boolean) => (
    <Pane
      stacked={stacked}
      label="This month"
      bar={
        !stacked && (
          <>
            <h2 className="truncate text-headline">{name}</h2>
            <span className="fit-or-drop min-w-0 text-[12px] text-muted-foreground tabular-nums">
              {daily.data && dateline(daily.data, day, history)}
            </span>
            {daily.data && (
              <DayStepper data={daily.data} day={day} onSelect={select} />
            )}
          </>
        )
      }
    >
      {failed ? (
        <SectionError
          message="Couldn’t load Money."
          onRetry={() => void failed.refetch()}
          retrying={failed.isFetching}
        />
      ) : !currency || !accounts.data ? (
        <SkeletonChart className="mt-5" height={360} />
      ) : (
        <>
          <QueryState
            query={daily}
            skeleton={<SkeletonChart className="mt-5" height={360} />}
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
                  setScrub(value === null ? null : { month, day: value })
                }
                report={report}
                onSelect={select}
                stacked={stacked}
              />
            )}
          </QueryState>
          <div className="mt-7 grid gap-x-10 gap-y-7 border-t pt-5 @xl:grid-cols-2">
            <ThisMonth currency={currency} month={month} elapsed={today} />
            <NetWorth
              currency={currency}
              accounts={accounts.data}
              stacked={stacked}
            />
          </div>
        </>
      )}
    </Pane>
  )
  return (
    <>
      <Split
        title="Money"
        list={
          <>
            {needs}
            <ComingUp />
            <Latest accounts={accounts.data} />
          </>
        }
        pane={pane(false)}
        // One column: the month and what it comes to, then what to do about it.
        stackHead={
          <ListHeader
            title={name}
            note={daily.data && dateline(daily.data, today!, history)}
          />
        }
        stack={
          <>
            {currency && !failed && (
              <section
                aria-label="At a glance"
                className="grid min-h-24 grid-cols-2 gap-x-5 px-5 pt-1 pb-4 text-sm"
              >
                <div className="min-w-0">
                  {daily.data && (
                    <Spent
                      data={daily.data}
                      currency={currency}
                      day={today!}
                      history={history}
                    />
                  )}
                </div>
                <WorthNow currency={currency} />
              </section>
            )}
            {needs}
            {pane(true)}
            <ComingUp />
            <Latest accounts={accounts.data} />
          </>
        }
      />
      {canManage() && (
        <ConnectBankDialog open={false} onOpenChange={() => {}} />
      )}
    </>
  )
}

/** Money before it has an account: what it needs, and the ways to give it. */
function Start() {
  return (
    <div className="flex flex-1 flex-col">
      <ListHeader title="Money" />
      <div className="m-auto flex w-full max-w-xl flex-col px-5">
        <EmptyState
          title="Add your first account"
          description="Money starts from your accounts: add one by hand, import a file or connect a bank."
        >
          <div className="flex flex-wrap justify-center gap-2">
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
        <ComingUp />
      </div>
    </div>
  )
}

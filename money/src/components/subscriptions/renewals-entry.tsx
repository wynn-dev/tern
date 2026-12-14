import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { renewalSummary, shortDate } from "./parts"
import { live } from "@/components/overview/live"
import { Money } from "@/components/money"
import { QueryState } from "@/components/states"
import { Skeleton } from "@/components/ui/skeleton"
import { queries } from "@/lib/api"

/** The subscriptions query and its one-glance summary, for any entry point. */
export function useRenewalSummary() {
  const query = useQuery({ ...queries.subscriptions(), ...live })
  return {
    query,
    summary: query.data ? renewalSummary(query.data) : undefined,
  }
}

const row =
  "-mx-2 flex items-baseline gap-3 rounded-md px-2 py-1 hover:bg-muted/60"

/**
 * Subscriptions on Home: what they cost a month and the next three
 * renewals, each opening on the Subscriptions page; with nothing tracked, one
 * line into it. No frame of its own: the place it sits in draws that.
 */
export function RenewalsEntry() {
  const { query } = useRenewalSummary()
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium">Subscriptions</h2>
        <Link
          to="/subscriptions"
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          View all
        </Link>
      </div>
      <QueryState
        query={query}
        error="Couldn't load subscriptions."
        skeleton={
          <div className="flex flex-col gap-2.5 py-1" aria-hidden>
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
          </div>
        }
      >
        {(data) => {
          const summary = renewalSummary(data)
          if (!summary.count)
            return (
              <Link
                to="/subscriptions"
                search={summary.toReview ? {} : { s: "new" }}
                className={`${row} text-sm text-muted-foreground hover:text-foreground`}
              >
                {summary.toReview
                  ? `${summary.toReview} repeating ${summary.toReview === 1 ? "charge" : "charges"} to review`
                  : "Track what renews each month"}
              </Link>
            )
          return (
            <div className="flex flex-col text-sm">
              {summary.monthly && (
                <p className="pb-1 text-muted-foreground">
                  {summary.monthly.approximate && "≈ "}
                  <Money
                    cents={summary.monthly.amount}
                    currency={summary.monthly.currency}
                    className="text-foreground"
                  />{" "}
                  a month
                  {summary.toReview > 0 && (
                    <>
                      {" · "}
                      <Link
                        to="/subscriptions"
                        className="hover:text-foreground"
                      >
                        {summary.toReview} to review
                      </Link>
                    </>
                  )}
                </p>
              )}
              {summary.upcoming.map((r) => (
                <Link
                  key={`${r.id}-${r.date}`}
                  to="/subscriptions"
                  search={{ s: r.id }}
                  className={row}
                >
                  <span className="w-14 shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">
                    {shortDate(r.date, data.today)}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  <Money cents={r.amount} currency={r.currency} />
                </Link>
              ))}
            </div>
          )
        }}
      </QueryState>
    </section>
  )
}

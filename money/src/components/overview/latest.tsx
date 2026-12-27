import { useQuery } from "@tanstack/react-query"
import { live } from "./live"
import { Money } from "@/components/money"
import { Group, QuietLink, RowLink } from "@/components/split"
import { QueryState, SkeletonRows } from "@/components/states"
import {
  payeeText,
  takesCategory,
  transferText,
} from "@/components/transactions/parts"
import { renewalSummary, shortDate } from "@/components/subscriptions/parts"
import { queries } from "@/lib/api"
import type { Account } from "@/shared/types"
import { formatDayHeading } from "@/lib/format"

/** The next charges of what's subscribed to, and what it all costs a month. */
export function ComingUp() {
  const query = useQuery({ ...queries.subscriptions(), ...live })
  const summary = query.data && renewalSummary(query.data)
  return (
    <Group
      title="Coming up"
      action={
        summary?.monthly && (
          <QuietLink to="/subscriptions" className="text-[12px]">
            {summary.monthly.approximate && "≈ "}
            <Money
              cents={summary.monthly.amount}
              currency={summary.monthly.currency}
            />{" "}
            a month
          </QuietLink>
        )
      }
    >
      <QueryState
        query={query}
        skeleton={<SkeletonRows rows={3} className="pr-5 pl-8" />}
        error="Couldn’t load subscriptions."
      >
        {({ today }) =>
          summary?.count ? (
            summary.upcoming.map((r) => (
              <RowLink
                key={`${r.id}-${r.date}`}
                to="/subscriptions"
                search={{ s: r.id }}
                name={r.name}
                value={<Money cents={r.amount} currency={r.currency} />}
                sub={shortDate(r.date, today)}
              />
            ))
          ) : (
            <RowLink
              to="/subscriptions"
              search={summary?.toReview ? {} : { s: "new" }}
              name="Track a subscription"
              sub="See what renews before it does"
            />
          )
        }
      </QueryState>
    </Group>
  )
}

/** The newest entries, each opening beside the whole list. */
export function Latest({ accounts }: { accounts: Account[] | undefined }) {
  const query = useQuery({ ...queries.transactions({ limit: 8 }), ...live })
  const byId = new Map(accounts?.map((a) => [a.id, a]))
  return (
    <Group
      title="Latest"
      action={
        <QuietLink to="/transactions" className="text-[12px]">
          All entries
        </QuietLink>
      }
    >
      <QueryState
        query={query}
        skeleton={<SkeletonRows rows={5} className="pr-5 pl-8" />}
        error="Couldn’t load the latest entries."
      >
        {({ items }) =>
          !accounts ? null : items.length ? (
            items.map((t) => (
              <RowLink
                key={t.id}
                to="/transactions"
                search={{ open: t.id }}
                name={payeeText(t) || "No payee"}
                value={
                  <Money
                    cents={t.amount}
                    currency={byId.get(t.accountId)!.currency}
                    signed
                  />
                }
                sub={
                  t.categoryName ??
                  transferText(t) ??
                  (takesCategory(t, byId) ? (
                    <span className="font-medium text-warning">
                      Uncategorised
                    </span>
                  ) : (
                    t.accountName
                  ))
                }
                meta={formatDayHeading(t.date)}
              />
            ))
          ) : (
            <p className="pl-8 text-[13px] text-muted-foreground">
              No entries yet.
            </p>
          )
        }
      </QueryState>
    </Group>
  )
}

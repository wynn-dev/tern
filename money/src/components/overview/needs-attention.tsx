import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowRightIcon } from "lucide-react"
import { toast } from "sonner"
import { live } from "./live"
import type { AttentionItem } from "@/shared/attention"
import type { BudgetMonth } from "@/shared/types"
import { ConnectionList, useConnections } from "@/components/sync-status"
import { Money } from "@/components/money"
import { QueryState } from "@/components/states"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { api, queries } from "@/lib/api"
import { followBank } from "@/components/connections/enable-banking/api"
import { canManage } from "@/lib/platform"

// Keep the bank and IBKR recovery actions from Attention. The ledger count
// includes recent entries too, even during the agent's 24-hour grace period.
export function NeedsAttention({
  budget,
  currency,
}: {
  budget?: BudgetMonth
  currency: string
}) {
  const query = useQuery({ ...queries.attention(), ...live })
  const connections = useConnections()
  // The endpoint returns sums for every matching entry even with limit 1.
  const review = useQuery({
    ...queries.transactions({ uncategorized: true, limit: 1 }),
    ...live,
  })
  const person = query.data?.items.filter((item) => item.who === "person")
  const problems = connections.filter(
    (c) =>
      c.problem &&
      !person?.some((item) => item.id === c.key.replace(/^bank-/, "bank:"))
  )
  const over =
    budget?.groups
      .flatMap((g) => g.categories)
      .filter((c) => c.available < 0)
      .sort((a, b) => a.available - b.available) ?? []
  if (
    person?.length === 0 &&
    !problems.length &&
    review.data?.total === 0 &&
    !over.length
  )
    return null
  return (
    <section className="flex flex-col gap-2 border-b border-rule pb-5 text-sm">
      <h2 className="text-title">Needs you</h2>
      <QueryState
        query={query}
        skeleton={<Skeleton className="h-5 w-full" />}
        error="Couldn’t load connection alerts."
      >
        {() =>
          person?.length ? (
            <ul className="-mx-2">
              {person.map((item) => (
                <Row key={item.id} item={item} />
              ))}
            </ul>
          ) : null
        }
      </QueryState>
      {problems.length > 0 && <ConnectionList connections={problems} />}
      <QueryState
        query={review}
        skeleton={<Skeleton className="h-5 w-full" />}
        error="Couldn’t count uncategorised entries."
      >
        {({ total: count, sums }) =>
          count > 0 && (
            <Link
              to="/transactions"
              search={{ uncategorized: true }}
              className="-mx-2 flex min-h-11 items-center justify-between gap-2 rounded-md px-2 hover:bg-muted/60 md:min-h-10"
            >
              <span>
                {sums.length === 1 && sums[0].amount < 0 ? (
                  <>
                    <Money
                      cents={-sums[0].amount}
                      currency={sums[0].currency}
                    />{" "}
                    uncategorised in {count} {count === 1 ? "entry" : "entries"}
                  </>
                ) : (
                  <>
                    {count} {count === 1 ? "entry needs" : "entries need"} a
                    category
                  </>
                )}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-[13px] text-muted-foreground">
                Review <ArrowRightIcon className="size-3.5" />
              </span>
            </Link>
          )
        }
      </QueryState>
      {budget &&
        over.slice(0, 3).map((c) => (
          <Link
            key={c.id}
            to="/budget/$month"
            params={{ month: budget.month }}
            search={{ categoryId: c.id }}
            className="-mx-2 flex min-h-11 items-center gap-2 rounded-md px-2 hover:bg-muted/60 md:min-h-10"
          >
            <span className="truncate">{c.name}</span>
            <span className="shrink-0 text-negative">
              over by <Money cents={-c.available} currency={currency} />
            </span>
            <span className="ml-auto text-[13px]">Cover</span>
          </Link>
        ))}
      {budget && over.length > 3 && (
        <Link
          to="/budget/$month"
          params={{ month: budget.month }}
          search={{ over: true }}
          className="inline-flex min-h-11 items-center text-muted-foreground hover:text-foreground md:min-h-9"
        >
          {over.length - 3} more over plan
        </Link>
      )}
    </section>
  )
}

function Row({ item }: { item: AttentionItem }) {
  return (
    <li className="flex min-h-11 items-center gap-3 rounded-md px-2 py-1.5 text-sm md:min-h-10">
      {item.who === "person" && (
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full bg-negative"
        />
      )}
      <span className="min-w-0 flex-1 text-pretty">{item.text}</span>
      {"post" in item.action && !canManage() ? (
        <span className="text-muted-foreground">Owner only</span>
      ) : (
        <Action item={item} />
      )}
    </li>
  )
}

function Action({ item }: { item: AttentionItem }) {
  const client = useQueryClient()
  const { action } = item
  const run = useMutation({
    mutationFn: (path: string) =>
      api<{ url?: string; flow?: string; error?: string | null } | undefined>(
        path.replace(/^\/api/, ""),
        { method: "POST", body: "post" in action ? action.body : undefined }
      ),
    onSuccess: (answer, path) => {
      if (!answer || typeof answer !== "object") return
      if (answer.url) followBank(answer)
      else if (answer.error)
        toast.error(`${action.label} failed: ${answer.error}`, {
          action: { label: "Retry", onClick: () => run.mutate(path) },
        })
    },
    onError: (error, path) =>
      toast.error(`${action.label} failed: ${error.message}`, {
        action: { label: "Retry", onClick: () => run.mutate(path) },
      }),
    onSettled: () => client.invalidateQueries(),
  })

  if ("post" in action)
    return (
      <Button
        variant="outline"
        size="sm"
        className="h-11 shrink-0 md:h-9"
        disabled={run.isPending}
        onClick={() => run.mutate(action.post)}
      >
        {run.isPending && <Spinner />}
        {action.label}
      </Button>
    )
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-11 shrink-0 md:h-9"
      asChild
    >
      <Link
        to={action.to as never}
        search={action.search as never}
        hash={action.hash}
      >
        {action.label}
      </Link>
    </Button>
  )
}

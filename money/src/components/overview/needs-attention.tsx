import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowRightIcon, ChevronDownIcon } from "lucide-react"
import { useId, useState } from "react"
import type { ReactNode } from "react"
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
    <section data-needs className="flex flex-col gap-1 text-sm">
      {/* At lg it heads the side column: the same row height as Spent so
          far's heading keeps both columns on one line. */}
      <h2 className="mb-1 text-title lg:mb-0 lg:flex lg:min-h-9 lg:items-center">
        Needs you
      </h2>
      <QueryState
        query={query}
        skeleton={<Skeleton className="h-5 w-full" />}
        error="Couldn’t load connection alerts."
      >
        {() =>
          person?.length ? (
            <ul className="-mx-2 flex flex-col">
              {groups(person).map((items) =>
                items.length === 1 ? (
                  <Row key={items[0].id} item={items[0]} />
                ) : (
                  <Group key={items[0].id} items={items} names={connections} />
                )
              )}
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
              className="-mx-2 flex min-h-11 items-center justify-between gap-3 rounded-md px-2 hover:bg-muted/60 md:min-h-9"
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
      {budget && over.length > 0 && (
        <ul className="-mx-2 flex flex-col">
          {over.slice(0, 3).map((c) => (
            <li key={c.id}>
              <Link
                to="/budget/$month"
                params={{ month: budget.month }}
                search={{ categoryId: c.id }}
                className="group flex min-h-11 items-center gap-3 rounded-md px-2 hover:bg-muted/60 md:min-h-9"
              >
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className="shrink-0 tabular-nums">
                  <span className="text-muted-foreground">over by </span>
                  <Money
                    cents={-c.available}
                    currency={currency}
                    className="text-negative"
                  />
                </span>
                <span className="w-12 shrink-0 text-right text-[13px] font-medium text-muted-foreground group-hover:text-foreground">
                  Cover
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {budget && over.length > 3 && (
        <Link
          to="/budget/$month"
          params={{ month: budget.month }}
          search={{ over: true }}
          className="inline-flex min-h-11 w-fit items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground md:min-h-8"
        >
          {over.length - 3} more over plan{" "}
          <ArrowRightIcon className="size-3.5" />
        </Link>
      )}
    </section>
  )
}

// Several links failing the same way read as one line with each link's own
// action under it, not the same sentence repeated.
function groups(items: AttentionItem[]): AttentionItem[][] {
  const byKey = new Map<string, AttentionItem[]>()
  for (const item of items) {
    const key = `${item.text}\u0000${item.action.label}`
    byKey.set(key, [...(byKey.get(key) ?? []), item])
  }
  return [...byKey.values()]
}

function Dot() {
  return (
    <span
      aria-hidden
      className="mt-[7px] size-1.5 shrink-0 rounded-full bg-negative"
    />
  )
}

// "Bank sync failed: the session has expired" reads as a short headline
// and its reason; a reason that runs long stays one line in the narrow side
// column, with the whole of it in the title.
function split(text: string): [string, string | undefined] {
  const at = text.indexOf(": ")
  return at > 0 ? [text.slice(0, at), text.slice(at + 2)] : [text, undefined]
}

function Text({
  head,
  reason,
  count,
  open,
}: {
  head: ReactNode
  reason?: string
  count?: number
  open?: boolean
}) {
  return (
    <span className="flex min-w-0 flex-1 items-start gap-3">
      <Dot />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-pretty">{head}</span>
        {!!(reason || count) && (
          <span
            title={reason}
            className={
              open
                ? "text-[13px] text-pretty text-muted-foreground"
                : "text-[13px] text-pretty text-muted-foreground lg:truncate"
            }
          >
            {!!count && (
              <span className="tabular-nums">{count} connections · </span>
            )}
            {reason && reason[0].toUpperCase() + reason.slice(1)}
          </span>
        )}
      </span>
    </span>
  )
}

function Row({ item }: { item: AttentionItem }) {
  const [head, reason] = split(item.text)
  return (
    <li className="flex min-h-11 items-center gap-3 rounded-md px-2 py-1.5 md:min-h-10">
      <Text head={head} reason={reason} />
      {"post" in item.action && !canManage() ? (
        <OwnerOnly />
      ) : (
        <Action item={item} />
      )}
    </li>
  )
}

function OwnerOnly() {
  return (
    <span className="shrink-0 text-[13px] text-muted-foreground">
      Owner only
    </span>
  )
}

// One line and one control for links failing the same way; each link's own
// action is one step away, named, under the line.
function Group({
  items,
  names,
}: {
  items: AttentionItem[]
  names: { key: string; name: string }[]
}) {
  const [first] = items
  const [open, setOpen] = useState(false)
  const list = useId()
  const restricted = "post" in first.action && !canManage()
  const [head, reason] = split(first.text)
  const name = (item: AttentionItem, index: number) =>
    names.find((c) => c.key.replace(/^bank-/, "bank:") === item.id)?.name ??
    `Connection ${index + 1}`
  return (
    <li className="flex flex-col rounded-md px-2 py-1.5">
      <div className="flex min-h-8 items-center gap-3">
        <Text open={open} reason={reason} count={items.length} head={head} />
        {restricted ? (
          <OwnerOnly />
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="h-11 shrink-0 md:h-8"
            aria-expanded={open}
            aria-controls={list}
            onClick={() => setOpen(!open)}
          >
            {first.action.label}
            <ChevronDownIcon
              className={
                open
                  ? "rotate-180 transition-transform"
                  : "transition-transform"
              }
            />
          </Button>
        )}
      </div>
      {!restricted && open && (
        <ul
          id={list}
          aria-label={`${head}, each connection`}
          className="mt-1 ml-[1.125rem] flex flex-col border-l border-rule"
        >
          {items.map((item, index) => (
            <li
              key={item.id}
              className="flex min-h-11 items-center gap-3 pl-3 md:min-h-10"
            >
              <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
                {name(item, index)}
              </span>
              <Action item={item} />
            </li>
          ))}
        </ul>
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
        className="h-11 shrink-0 md:h-8"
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
      className="h-11 shrink-0 md:h-8"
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

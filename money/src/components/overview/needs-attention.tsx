import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronDownIcon } from "lucide-react"
import { useId, useState } from "react"
import type { ReactNode } from "react"
import { toast } from "sonner"
import { live } from "./live"
import type { AttentionItem } from "@/shared/attention"
import type { BudgetMonth } from "@/shared/types"
import { ConnectionList, useConnections } from "@/components/sync-status"
import { Money } from "@/components/money"
import { Group, ROW, RowLink } from "@/components/split"
import { QueryState } from "@/components/states"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { api, queries } from "@/lib/api"
import { followBank } from "@/components/connections/enable-banking/api"
import { formatQuantity } from "@/lib/format"
import { canManage } from "@/lib/platform"
import { cn } from "@/lib/utils"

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
  const possible =
    useQuery({ ...queries.subscriptions(), ...live }).data?.suggestions
      .length ?? 0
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
  // "And one more" would take the row that the one itself fits in.
  const shown = over.length > 4 ? 3 : 4
  const rest = over.slice(shown)
  if (
    person?.length === 0 &&
    !problems.length &&
    review.data?.total === 0 &&
    !over.length &&
    !possible
  )
    return null
  return (
    <Group title="Needs you">
      <QueryState
        query={query}
        skeleton={<SkeletonRow />}
        error="Couldn’t load connection alerts."
      >
        {() =>
          person?.length ? (
            <ul className="flex flex-col">
              {groups(person).map((items) =>
                items.length === 1 ? (
                  <Problem key={items[0].id} item={items[0]} />
                ) : (
                  <Problems
                    key={items[0].id}
                    items={items}
                    names={connections}
                  />
                )
              )}
            </ul>
          ) : null
        }
      </QueryState>
      {problems.length > 0 && (
        <div className="pr-5 pl-8">
          <ConnectionList connections={problems} />
        </div>
      )}
      <QueryState
        query={review}
        skeleton={<SkeletonRow />}
        error="Couldn’t count uncategorised entries."
      >
        {({ total: count, sums }) =>
          count > 0 && (
            <RowLink
              to="/transactions"
              search={{ uncategorized: true }}
              name="Uncategorised"
              value={
                sums.length === 1 && (
                  <Money cents={sums[0].amount} currency={sums[0].currency} />
                )
              }
              sub={`${formatQuantity(count)} ${count === 1 ? "entry" : "entries"}`}
              meta="Review"
            />
          )
        }
      </QueryState>
      {budget &&
        over
          .slice(0, shown)
          .map((c) => (
            <RowLink
              key={c.id}
              to="/budget/$month"
              params={{ month: budget.month }}
              search={{ categoryId: c.id }}
              name={c.name}
              value={
                <Money
                  cents={-c.available}
                  currency={currency}
                  className="text-negative"
                />
              }
              sub="Over plan"
              meta="Cover"
            />
          ))}
      {budget && rest.length > 0 && (
        <RowLink
          to="/budget/$month"
          params={{ month: budget.month }}
          search={{ over: true }}
          name={`${rest.length} more over plan`}
          value={
            <Money
              cents={-rest.reduce((sum, c) => sum + c.available, 0)}
              currency={currency}
              className="text-negative"
            />
          }
          sub={rest.map((c) => c.name).join(", ")}
          meta="Show"
        />
      )}
      {possible > 0 && (
        <RowLink
          to="/subscriptions"
          name={
            possible === 1
              ? "A possible subscription"
              : `${possible} possible subscriptions`
          }
          sub="Charges that repeat"
          meta="Review"
        />
      )}
    </Group>
  )
}

function SkeletonRow() {
  return (
    <div className={ROW}>
      <Skeleton className="h-3.5 w-2/5" />
    </div>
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
      className="absolute top-1/2 left-2 size-2 -translate-y-1/2 rounded-full bg-negative"
    />
  )
}

// "Bank sync failed: the session has expired" reads as a short headline
// and its reason under it, wrapping rather than cut: on touch, or for someone
// who can't retry, the line itself is the only place the reason shows.
function split(text: string): [string, string | undefined] {
  const at = text.indexOf(": ")
  return at > 0 ? [text.slice(0, at), text.slice(at + 2)] : [text, undefined]
}

function Text({
  head,
  reason,
  count,
}: {
  head: ReactNode
  reason?: string
  count?: number
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="text-[14px] leading-5 font-[525] text-pretty">
        {head}
      </span>
      {!!(reason || count) && (
        <span className="text-[12px] leading-[18px] text-pretty text-muted-foreground tabular-nums">
          {!!count && `${count} connections`}
          {!!count && reason && ", "}
          {reason &&
            (count ? reason : reason[0].toUpperCase() + reason.slice(1))}
        </span>
      )}
    </span>
  )
}

function Problem({ item }: { item: AttentionItem }) {
  const [head, reason] = split(item.text)
  return (
    <li className={cn(ROW, "flex-row items-center justify-start gap-3")}>
      <Dot />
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
function Problems({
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
    <li className="mx-2 flex flex-col rounded-md py-1 pr-3 pl-6">
      <div className="relative flex min-h-9 items-center gap-3 [&>[aria-hidden]:first-child]:-left-4">
        <Dot />
        <Text reason={reason} count={items.length} head={head} />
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
          className="mt-1 flex flex-col border-l border-rule"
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

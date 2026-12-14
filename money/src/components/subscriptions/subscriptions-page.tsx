import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { PlusIcon } from "lucide-react"
import { toast } from "sonner"
import { CADENCE, combinedTotal, perMonth, shortDate } from "./parts"
import {
  useCreateSubscription,
  useDismissSuggestion,
  useUpdateSubscription,
} from "./queries"
import { RenewalStrip } from "./renewal-strip"
import { SubscriptionSheet } from "./subscription-sheet"
import type {
  Subscription,
  SubscriptionSuggestion,
  Subscriptions,
} from "@/shared/subscriptions"
import { Money } from "@/components/money"
import { Page } from "@/components/page"
import { EmptyState, QueryState } from "@/components/states"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { queries } from "@/lib/api"
import { useCommand } from "@/lib/commands"
import { formatDate, formatMoney, today as localToday } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Which subscription the sheet shows: one by id, a new one, or none. */
export type Open = number | "new" | undefined

/**
 * Subscriptions: what they cost a month and a year, what renews when (the
 * strip), the charges Florin found that look like subscriptions, and the
 * list to change them. Tracking is Florin's alone: nothing here touches the
 * ledger or the provider.
 */
export function SubscriptionsPage({
  open,
  onOpenChange,
}: {
  open: Open
  onOpenChange: (open: Open) => void
}) {
  const query = useQuery(queries.subscriptions())
  const update = useUpdateSubscription()
  useCommand("add-subscription", () => onOpenChange("new"))

  const subscription =
    typeof open === "number"
      ? (query.data?.subscriptions.find((s) => s.id === open) ?? null)
      : null

  function setActive(s: Subscription, active: boolean) {
    update.mutate(
      { id: s.id, patch: { active } },
      {
        onSuccess: () =>
          toast.success(
            active ? `Tracking ${s.name} again` : `Stopped tracking ${s.name}`,
            {
              action: {
                label: "Undo",
                onClick: () =>
                  update.mutate({ id: s.id, patch: { active: !active } }),
              },
            }
          ),
        onError: (e) => toast.error(e.message),
      }
    )
  }

  return (
    <Page
      title="Subscriptions"
      parent={{ label: "Home", to: "/" }}
      actions={
        <Button size="sm" onClick={() => onOpenChange("new")}>
          <PlusIcon />
          <span className="sm:hidden">Add</span>
          <span className="hidden sm:inline">Add subscription</span>
        </Button>
      }
    >
      <QueryState
        query={query}
        error="Couldn't load subscriptions."
        skeleton={<PageSkeleton />}
      >
        {(data) => (
          <Content
            data={data}
            onOpen={(s) => onOpenChange(s.id)}
            onAdd={() => onOpenChange("new")}
            onRestore={(s) => setActive(s, true)}
          />
        )}
      </QueryState>
      {/* Adding needs no list: if it failed to load, use this device's date. */}
      {(query.data || query.isError) && (
        <SubscriptionSheet
          open={open === "new" || subscription !== null}
          onOpenChange={(o) => !o && onOpenChange(undefined)}
          subscription={subscription}
          today={query.data?.today ?? localToday()}
          onStop={(s) => setActive(s, false)}
          onRestore={(s) => setActive(s, true)}
        />
      )}
    </Page>
  )
}

function Content({
  data,
  onOpen,
  onAdd,
  onRestore,
}: {
  data: Subscriptions
  onOpen: (s: Subscription) => void
  onAdd: () => void
  onRestore: (s: Subscription) => void
}) {
  const active = data.subscriptions
    .filter((s) => s.active)
    .sort(
      (a, b) =>
        a.nextRenewal.localeCompare(b.nextRenewal) ||
        a.name.localeCompare(b.name)
    )
  const stopped = data.subscriptions
    .filter((s) => !s.active)
    .sort((a, b) => a.name.localeCompare(b.name))

  if (!active.length && !stopped.length && !data.suggestions.length)
    return (
      <EmptyState
        title="No subscriptions yet"
        description="Add what you pay for regularly. Florin also looks for repeating charges as transactions come in."
        className="py-24"
      >
        <Button onClick={onAdd}>Add subscription</Button>
      </EmptyState>
    )

  return (
    <div className="flex flex-col gap-10 md:gap-12">
      {active.length > 0 ? (
        <>
          <Summary data={data} count={active.length} />
          <RenewalStrip data={data} onOpen={onOpen} />
        </>
      ) : (
        <div className="flex flex-col gap-1 pt-2">
          <p className="text-headline">Nothing tracked yet</p>
          <p className="text-sm text-muted-foreground">
            {data.suggestions.length
              ? "Start with what Florin found in your transactions, or add one."
              : "Add what you pay for regularly."}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-10 lg:grid lg:grid-cols-12 lg:items-start lg:gap-12">
        {data.suggestions.length > 0 && (
          <Suggestions
            suggestions={data.suggestions}
            onOpen={onOpen}
            className={cn(
              // Beside what's tracked; first when nothing is yet.
              active.length ? "order-2 lg:col-span-4" : "lg:col-span-8"
            )}
          />
        )}
        <div
          className={cn(
            "order-1 flex flex-col gap-10 lg:col-span-8",
            !active.length && !stopped.length && "hidden"
          )}
        >
          {active.length > 0 && (
            <List subscriptions={active} today={data.today} onOpen={onOpen} />
          )}
          {stopped.length > 0 && (
            <Stopped
              subscriptions={stopped}
              onOpen={onOpen}
              onRestore={onRestore}
            />
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * The lead: per month, large, then per year and how many. Across currencies
 * the large figure is the estimate in the budget's currency, marked ≈, and
 * each currency's own total is spelled out under it.
 */
function Summary({ data, count }: { data: Subscriptions; count: number }) {
  const total = combinedTotal(data)
  const mixed = data.totals.length > 1
  const lead = total ?? { ...data.totals[0], approximate: false }
  return (
    <section className="flex flex-col gap-1.5 pt-2" aria-label="Cost">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-display">
          {lead.approximate && (
            <span className="mr-1 font-normal text-muted-foreground">≈</span>
          )}
          {formatMoney(lead.monthly, lead.currency)}
        </span>
        {!total &&
          data.totals.slice(1).map((t) => (
            <span key={t.currency} className="text-figure">
              <span className="mr-1 font-normal text-muted-foreground">+</span>
              {formatMoney(t.monthly, t.currency)}
            </span>
          ))}
        <span className="text-muted-foreground">a month</span>
      </p>
      <p className="text-sm text-muted-foreground">
        {total ? (
          <>
            {total.approximate && "≈ "}
            <Money
              cents={total.yearly}
              currency={total.currency}
              className="text-foreground"
            />{" "}
            a year
          </>
        ) : (
          <>
            {data.totals.map((t, i) => (
              <span key={t.currency}>
                {i > 0 && " + "}
                <Money
                  cents={t.yearly}
                  currency={t.currency}
                  className="text-foreground"
                />
              </span>
            ))}{" "}
            a year
          </>
        )}
        {" · "}
        {count} {count === 1 ? "subscription" : "subscriptions"}
      </p>
      {mixed && total && (
        <p className="text-sm text-muted-foreground">
          {data.totals.map((t, i) => (
            <span key={t.currency}>
              {i > 0 && " + "}
              <Money cents={t.monthly} currency={t.currency} />
            </span>
          ))}{" "}
          a month at today's rates
        </p>
      )}
    </section>
  )
}

/** What's tracked, soonest renewal first. Click one to open it beside the list. */
function List({
  subscriptions,
  today,
  onOpen,
}: {
  subscriptions: Subscription[]
  today: string
  onOpen: (s: Subscription) => void
}) {
  return (
    <section className="flex flex-col" aria-labelledby="tracking">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-6 border-b pb-2 text-xs text-muted-foreground md:grid-cols-[minmax(0,1fr)_5.5rem_4rem_6.5rem_6.5rem]">
        <h2 id="tracking" className="text-sm font-medium text-foreground">
          Tracking
        </h2>
        <span className="hidden md:block">Every</span>
        <span className="hidden md:block">Next</span>
        <span className="hidden text-right md:block">Charge</span>
        <span className="text-right">Per month</span>
      </div>
      <ul>
        {subscriptions.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onOpen(s)}
              className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-6 border-b border-border/60 py-2.5 text-left text-sm transition-colors outline-none hover:bg-muted/40 focus-visible:bg-muted/60 md:grid-cols-[minmax(0,1fr)_5.5rem_4rem_6.5rem_6.5rem] md:py-2"
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{s.name}</span>
                <span className="truncate text-xs text-muted-foreground md:hidden">
                  {CADENCE[s.cadence].label} · next{" "}
                  {shortDate(s.nextRenewal, today)}
                </span>
              </span>
              <span className="hidden text-muted-foreground md:block">
                {CADENCE[s.cadence].label}
              </span>
              <span className="hidden whitespace-nowrap tabular-nums md:block">
                {shortDate(s.nextRenewal, today)}
              </span>
              <Money
                cents={s.amount}
                currency={s.currency}
                className="hidden text-right md:block"
              />
              <span className="flex flex-col items-end">
                <Money
                  cents={perMonth(s)}
                  currency={s.currency}
                  className="text-right text-muted-foreground max-md:text-foreground"
                />
                {s.cadence !== "monthly" && (
                  <span className="text-xs text-muted-foreground md:hidden">
                    {formatMoney(s.amount, s.currency)}{" "}
                    {CADENCE[s.cadence].label.toLowerCase()}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * Repeating charges that look like subscriptions, each with the charges
 * behind it. Track adds it as found; Dismiss hides it for good (Undo in the
 * toast). Neither touches the transactions.
 */
function Suggestions({
  suggestions,
  onOpen,
  className,
}: {
  suggestions: SubscriptionSuggestion[]
  onOpen: (s: Subscription) => void
  className?: string
}) {
  const create = useCreateSubscription()
  const dismiss = useDismissSuggestion()
  const [busy, setBusy] = useState<string | null>(null)

  function track(s: SubscriptionSuggestion) {
    setBusy(s.key)
    create.mutate(
      {
        name: s.name,
        amount: s.amount,
        currency: s.currency,
        cadence: s.cadence,
        anchor: s.anchor,
        suggestionKey: s.key,
      },
      {
        onSuccess: (created) =>
          toast.success(`Tracking ${s.name}`, {
            action: { label: "Edit", onClick: () => onOpen(created) },
          }),
        onError: (e) => toast.error(e.message),
        onSettled: () => setBusy(null),
      }
    )
  }

  function hide(s: SubscriptionSuggestion) {
    setBusy(s.key)
    dismiss.mutate(
      { key: s.key },
      {
        onSuccess: () =>
          toast(`Dismissed ${s.name}`, {
            action: {
              label: "Undo",
              onClick: () => dismiss.mutate({ key: s.key, dismissed: false }),
            },
          }),
        onError: (e) => toast.error(e.message),
        onSettled: () => setBusy(null),
      }
    )
  }

  return (
    <section
      className={cn("@container flex flex-col", className)}
      aria-labelledby="found"
    >
      <div className="flex flex-col gap-0.5 border-b pb-2">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="found" className="text-sm font-medium">
            Possible subscriptions
          </h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            {suggestions.length}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          Repeating charges in your transactions. They count once you track
          them.
        </p>
      </div>
      <ul>
        {suggestions.map((s) => (
          <SuggestionRow
            key={s.key}
            suggestion={s}
            busy={busy === s.key}
            onTrack={() => track(s)}
            onDismiss={() => hide(s)}
          />
        ))}
      </ul>
    </section>
  )
}

function SuggestionRow({
  suggestion: s,
  busy,
  onTrack,
  onDismiss,
}: {
  suggestion: SubscriptionSuggestion
  busy: boolean
  onTrack: () => void
  onDismiss: () => void
}) {
  const varies = new Set(s.charges.map((c) => c.amount)).size > 1
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1.5 border-b border-border/60 py-3 @lg:grid-cols-[minmax(0,1fr)_auto_auto]">
      <span className="truncate text-sm font-medium">{s.name}</span>
      <Money cents={s.amount} currency={s.currency} className="text-sm" />
      <div className="col-span-2 row-start-2 flex min-w-0 flex-col gap-1 text-xs text-muted-foreground @lg:col-span-1">
        <span className="truncate">
          {CADENCE[s.cadence].label} · {s.accountName}
        </span>
        <span className="tabular-nums">
          Charged{" "}
          {s.charges
            .map(
              (c) =>
                formatDate(c.date) +
                (varies ? ` ${formatMoney(c.amount, s.currency)}` : "")
            )
            .join(", ")}
        </span>
      </div>
      <div className="col-span-2 row-start-3 flex gap-1 @lg:col-span-1 @lg:col-start-3 @lg:row-span-2 @lg:row-start-1 @lg:self-center">
        <Button
          size="sm"
          variant="outline"
          aria-label={`Track ${s.name}`}
          onClick={onTrack}
          disabled={busy}
        >
          Track
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-muted-foreground"
          aria-label={`Dismiss ${s.name}`}
          onClick={onDismiss}
          disabled={busy}
        >
          Dismiss
        </Button>
      </div>
    </li>
  )
}

/** Stopped ones stay listed, quietly, to look back at or track again. */
function Stopped({
  subscriptions,
  onOpen,
  onRestore,
}: {
  subscriptions: Subscription[]
  onOpen: (s: Subscription) => void
  onRestore: (s: Subscription) => void
}) {
  return (
    <section className="flex flex-col" aria-labelledby="stopped">
      <h2
        id="stopped"
        className="border-b pb-2 text-sm font-medium text-muted-foreground"
      >
        Not tracking
      </h2>
      <ul>
        {subscriptions.map((s) => (
          <li
            key={s.id}
            className="flex items-center gap-4 border-b border-border/60 text-sm text-muted-foreground"
          >
            <button
              type="button"
              onClick={() => onOpen(s)}
              className="flex min-w-0 flex-1 items-baseline gap-4 py-2 text-left hover:text-foreground"
            >
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              <span className="whitespace-nowrap tabular-nums">
                {formatMoney(s.amount, s.currency)}{" "}
                {CADENCE[s.cadence].label.toLowerCase()}
              </span>
            </button>
            <Button
              size="sm"
              variant="ghost"
              className="-mr-2.5"
              aria-label={`Track ${s.name} again`}
              onClick={() => onRestore(s)}
            >
              Track again
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function PageSkeleton() {
  return (
    <div className="flex flex-col gap-10 pt-2" aria-hidden>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-4 w-56" />
      </div>
      <Skeleton className="h-28 w-full" />
      <div className="flex flex-col gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-5 w-full" />
        ))}
      </div>
    </div>
  )
}

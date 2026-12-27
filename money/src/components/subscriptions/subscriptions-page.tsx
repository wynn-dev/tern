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
import { RenewalCalendar } from "./renewal-calendar"
import { SubscriptionPane, useEdits } from "./subscription"
import type {
  Subscription,
  SubscriptionSuggestion,
  Subscriptions,
} from "@/shared/subscriptions"
import { DraftMark } from "@/components/detail"
import { Money } from "@/components/money"
import {
  Group,
  ListHeader,
  Pane,
  RowLink,
  Split,
  useRowKeys,
} from "@/components/split"
import {
  EmptyState,
  SectionError,
  SkeletonFigure,
  SkeletonRows,
} from "@/components/states"
import { Button } from "@/components/ui/button"
import { queries } from "@/lib/api"
import { useCommand } from "@/lib/commands"
import {
  formatDate,
  formatMoney,
  formatMonth,
  monthOf,
  today as localToday,
} from "@/lib/format"

/** Which subscription is open: one by id, a new one, or none. */
export type Open = number | "new" | undefined

/**
 * Subscriptions: what's tracked, soonest renewal first, beside what it all
 * costs, when it renews and the charges Money found that look like more of
 * them; or beside the one that is open. Tracking is Money's alone: nothing
 * here touches the ledger or the provider.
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
  const { data } = query
  const close = () => onOpenChange(undefined)
  useCommand("add-subscription", () => onOpenChange("new"))
  useRowKeys(open === undefined ? undefined : close)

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

  const header = {
    title: "Subscriptions",
    actions: (
      <Button
        size="sm"
        variant="outline"
        className="max-md:h-9"
        onClick={() => onOpenChange("new")}
      >
        <PlusIcon /> Add
      </Button>
    ),
  }
  const subscription = data?.subscriptions.find((s) => s.id === open)
  // Adding needs no list: if it failed to load, use this device's date.
  const opened =
    open === "new" ? (
      (data || query.isError) && (
        <SubscriptionPane
          key="new"
          subscription={null}
          today={data?.today ?? localToday()}
          onClose={close}
          onAdded={onOpenChange}
          onActive={setActive}
        />
      )
    ) : subscription ? (
      <SubscriptionPane
        key={subscription.id}
        subscription={subscription}
        today={data!.today}
        onClose={close}
        onAdded={onOpenChange}
        onActive={setActive}
      />
    ) : (
      open !== undefined &&
      data && (
        <Pane label="Subscription" onClose={close}>
          <EmptyState title="This subscription is gone" />
        </Pane>
      )
    )

  if (data && !data.subscriptions.length && !data.suggestions.length && !opened)
    return (
      <div className="flex flex-1 flex-col">
        <ListHeader {...header} />
        <EmptyState
          title="No subscriptions yet"
          description="Add what you pay for regularly. Money also looks for repeating charges as entries come in."
        >
          <Button onClick={() => onOpenChange("new")}>Add subscription</Button>
        </EmptyState>
      </div>
    )

  const list = data ? (
    <Tracked data={data} open={open} />
  ) : query.isError ? (
    <SectionError
      message="Couldn’t load subscriptions."
      onRetry={() => void query.refetch()}
      retrying={query.isFetching}
    />
  ) : (
    <SkeletonRows rows={6} className="pt-8 pr-5 pl-8" />
  )
  const cost = {
    label: "What they cost",
    bar: <h2 className="text-headline">What they cost</h2>,
  }
  const rest = data && (
    <>
      {data.totals.length > 0 && <RenewalCalendar data={data} />}
      {data.suggestions.length > 0 && (
        <Suggestions suggestions={data.suggestions} onOpen={onOpenChange} />
      )}
    </>
  )
  return (
    <Split
      {...header}
      list={list}
      pane={
        opened || (
          <Pane {...cost}>
            {data ? <Cost data={data} /> : <SkeletonFigure className="pt-5" />}
            {rest}
          </Pane>
        )
      }
      covered={open !== undefined}
      stack={
        open === undefined ? (
          <>
            {data && (
              <Pane label={cost.label} stacked>
                <Cost data={data} />
              </Pane>
            )}
            {list}
            <Pane label="Coming up" stacked>
              {rest}
            </Pane>
          </>
        ) : undefined
      }
    />
  )
}

/** Each currency's own figure: "€251.88 + US$6.99". */
function Sums({ sums }: { sums: [currency: string, cents: number][] }) {
  return sums.map(([currency, cents], i) => (
    <span key={currency}>
      {i > 0 && " + "}
      <Money cents={cents} currency={currency} />
    </span>
  ))
}

/**
 * What they cost a month, large, then a year. Across currencies the large
 * figure is the estimate in the budget's currency, marked ≈, beside each
 * currency's own total; without a rate for it, only those.
 */
function Cost({ data }: { data: Subscriptions }) {
  const total = combinedTotal(data)
  if (!data.totals.length)
    return (
      <p className="pt-5 text-sm text-muted-foreground max-md:pt-1">
        Nothing tracked yet.{" "}
        {data.suggestions.length
          ? "Start with what Money found in your entries, or add one."
          : "Add what you pay for regularly."}
      </p>
    )
  const approximate = total?.approximate && (
    <span className="font-normal text-muted-foreground">≈ </span>
  )
  return (
    <>
      <p className="pt-5 text-display max-md:pt-1">
        {total ? (
          <>
            {approximate}
            {formatMoney(total.monthly, total.currency)}
          </>
        ) : (
          <Sums sums={data.totals.map((t) => [t.currency, t.monthly])} />
        )}{" "}
        <span className="text-sm font-normal tracking-normal text-muted-foreground">
          a month
        </span>
      </p>
      <div className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-sm text-muted-foreground tabular-nums">
        <p>
          {total ? (
            <>
              {approximate}
              <span className="font-medium text-foreground">
                {formatMoney(total.yearly, total.currency)}
              </span>
            </>
          ) : (
            <Sums sums={data.totals.map((t) => [t.currency, t.yearly])} />
          )}{" "}
          a year
        </p>
        {total?.approximate && (
          <p className="text-[13px]">
            <Sums sums={data.totals.map((t) => [t.currency, t.monthly])} /> a
            month at today’s rates
          </p>
        )}
      </div>
    </>
  )
}

/** What's tracked under the month it next renews in, then what no longer is. */
function Tracked({ data, open }: { data: Subscriptions; open: Open }) {
  const edits = useEdits()
  const groups = new Map<string, Subscription[]>()
  const byRenewal = [...data.subscriptions].sort(
    (a, b) =>
      a.nextRenewal.localeCompare(b.nextRenewal) || a.name.localeCompare(b.name)
  )
  for (const s of byRenewal) {
    if (!s.active) continue
    const month = monthOf(s.nextRenewal)
    groups.set(month, [...(groups.get(month) ?? []), s])
  }
  const stopped = data.subscriptions
    .filter((s) => !s.active)
    .sort((a, b) => a.name.localeCompare(b.name))
  const row = (s: Subscription) => (
    <RowLink
      key={s.id}
      to="/subscriptions"
      search={{ s: s.id }}
      replace={open !== undefined}
      selected={open === s.id}
      className={s.active ? undefined : "text-muted-foreground"}
      name={s.name}
      value={<Money cents={s.amount} currency={s.currency} />}
      sub={
        CADENCE[s.cadence].label +
        (s.cadence === "monthly"
          ? ""
          : `, ${formatMoney(perMonth(s), s.currency)} a month`)
      }
      meta={
        edits.has(s.id) ? (
          <DraftMark />
        ) : (
          s.active && shortDate(s.nextRenewal, data.today)
        )
      }
    />
  )
  return (
    <>
      {edits.has("new") && (
        <RowLink
          to="/subscriptions"
          search={{ s: "new" }}
          replace={open !== undefined}
          selected={open === "new"}
          name={edits.get("new")?.name || "New subscription"}
          sub="Not added yet"
          meta={<DraftMark />}
        />
      )}
      {[...groups].map(([month, subscriptions]) => {
        const sums = new Map<string, number>()
        for (const s of subscriptions)
          sums.set(s.currency, (sums.get(s.currency) ?? 0) + s.amount)
        return (
          <Group
            key={month}
            title={`Renews in ${formatMonth(month)}`}
            action={
              <span>
                <Sums sums={[...sums]} />
              </span>
            }
          >
            {subscriptions.map(row)}
          </Group>
        )
      })}
      {stopped.length > 0 && (
        <Group title="Not tracking">{stopped.map(row)}</Group>
      )}
    </>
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
}: {
  suggestions: SubscriptionSuggestion[]
  onOpen: (id: number) => void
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
            action: { label: "Edit", onClick: () => onOpen(created.id) },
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
    <section className="mt-7 border-t pt-5" aria-labelledby="found">
      <h3 id="found" className="text-title">
        Possible subscriptions
      </h3>
      <p className="mt-0.5 mb-1 text-[13px] text-muted-foreground">
        Repeating charges in your entries. They count once you track them.
      </p>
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
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2">
      <div className="min-w-56 flex-1">
        <p className="flex items-baseline justify-between gap-3 leading-5">
          <span className="truncate text-[14px] font-[525]">{s.name}</span>
          <Money
            cents={s.amount}
            currency={s.currency}
            className="text-[13px] font-medium"
          />
        </p>
        <p className="text-[12px] leading-[18px] text-muted-foreground tabular-nums">
          {CADENCE[s.cadence].label} from {s.accountName}, last on{" "}
          {s.charges
            .map(
              (c) =>
                formatDate(c.date) +
                (varies ? ` (${formatMoney(c.amount, s.currency)})` : "")
            )
            .join(", ")}
        </p>
      </div>
      <div className="flex gap-1">
        <Button
          size="sm"
          variant="outline"
          className="max-md:h-10"
          aria-label={`Track ${s.name}`}
          onClick={onTrack}
          disabled={busy}
        >
          Track
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-muted-foreground max-md:h-10"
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

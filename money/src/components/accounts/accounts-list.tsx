import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronRightIcon, PlusIcon } from "lucide-react"
import { AddAccountDialog } from "./add-account"
import { SECTIONS, TYPE_LABELS, accountQueries } from "./queries"
import { ConnectionState } from "./connection"
import { inRange, movement, position } from "./presentation"
import type { AddStep } from "./add-account"
import type { Account } from "@/shared/types"
import { cn } from "@/lib/utils"
import { queries } from "@/lib/api"
import { canManage } from "@/lib/platform"
import { Money } from "@/components/money"
import { formatDate } from "@/lib/format"
import { Sparkline } from "@/components/charts"
import { Figure, Page } from "@/components/page"
import {
  EmptyState,
  QueryState,
  SkeletonFigure,
  SkeletonRows,
} from "@/components/states"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

export type Group = "type" | "budget" | "currency"

function sections(open: Account[], group: Group) {
  if (group === "budget")
    return [true, false].map((onBudget) => ({
      title: onBudget ? "On budget" : "Tracking only",
      accounts: open.filter((a) => a.onBudget === onBudget),
    }))
  if (group === "currency")
    return [...new Set(open.map((a) => a.currency))].sort().map((currency) => ({
      title: currency,
      accounts: open.filter((a) => a.currency === currency),
    }))
  return SECTIONS.map(({ title, types }) => ({
    title,
    accounts: open.filter((a) => types.includes(a.type)),
  }))
}

export function AccountsList({
  add,
  onAddChange,
  group,
  onGroupChange,
}: {
  add: AddStep | null
  onAddChange: (step: AddStep | null) => void
  group: Group
  onGroupChange: (next: Group) => void
}) {
  const accounts = useQuery(queries.accounts())
  const settings = useQuery(queries.settings())
  const skeleton = (
    <>
      <SkeletonFigure />
      <SkeletonRows rows={6} />
    </>
  )
  return (
    <Page
      title="Accounts"
      actions={
        <Button onClick={() => onAddChange("choose")}>
          <PlusIcon />
          Add account
        </Button>
      }
    >
      <QueryState
        query={accounts}
        error="Couldn't load accounts."
        skeleton={skeleton}
      >
        {(all) =>
          all.length === 0 ? (
            <EmptyState
              title="No accounts yet"
              description={
                canManage()
                  ? "Start with a balance, import a file or connect a bank or brokerage."
                  : "Start with a balance. An owner can connect banks and brokerages."
              }
            >
              <Button onClick={() => onAddChange("manual")}>
                Add manually
              </Button>
              {canManage() && (
                <Button variant="outline" onClick={() => onAddChange("choose")}>
                  Connect
                </Button>
              )}
            </EmptyState>
          ) : (
            <QueryState
              query={settings}
              error="Couldn't load your budget currency."
              skeleton={skeleton}
            >
              {({ currency }) => (
                <Positions
                  all={all}
                  currency={currency}
                  group={group}
                  onGroupChange={onGroupChange}
                />
              )}
            </QueryState>
          )
        }
      </QueryState>
      <AddAccountDialog step={add} onStepChange={onAddChange} />
    </Page>
  )
}

function Positions({
  all,
  currency,
  group,
  onGroupChange,
}: {
  all: Account[]
  currency: string
  group: Group
  onGroupChange: (next: Group) => void
}) {
  const open = all.filter((a) => !a.closed)
  const closed = all.filter((a) => a.closed)
  const { value, missing } = position(open)
  return (
    <div className="@container flex w-full flex-col gap-7">
      {open.length ? (
        <>
          <Figure
            size="display"
            label={`${missing ? "Known balances" : "Net balance"} · Open accounts · ${currency}`}
            className="wrap-anywhere"
            value={
              value === null ? (
                "—"
              ) : (
                <Money
                  cents={value}
                  currency={currency}
                  tabular={false}
                  className="whitespace-normal"
                />
              )
            }
            sub={
              missing ? (
                <span className="text-warning">
                  {missing} {missing === 1 ? "account" : "accounts"} excluded ·
                  missing exchange rates
                </span>
              ) : undefined
            }
          />
          <div
            className={cn(
              columns,
              "-mb-3 flex flex-wrap justify-between border-b border-rule @2xl:grid"
            )}
          >
            <ToggleGroup
              type="single"
              value={group}
              onValueChange={(next) => next && onGroupChange(next as Group)}
              aria-label="Group accounts by"
              className="gap-4"
            >
              {(
                [
                  ["type", "Type"],
                  ["budget", "Budget"],
                  ["currency", "Currency"],
                ] as const
              ).map(([key, label]) => (
                <ToggleGroupItem
                  key={key}
                  value={key}
                  className="h-11 rounded-none border-b-2 border-transparent px-0 text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:border-ink data-[state=on]:bg-transparent data-[state=on]:text-foreground"
                >
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <span className="text-kicker">
              <span className="hidden @2xl:inline">Last </span>3 months
            </span>
            <span className="hidden text-right text-kicker @2xl:block">
              Change
            </span>
            <span className="hidden text-right text-kicker @2xl:block">
              Balance
            </span>
          </div>
          {sections(open, group).map(({ title, accounts: rows }) => {
            if (!rows.length) return null
            const subtotal = position(rows)
            const native = group === "currency"
            const amount = native
              ? rows.reduce((sum, a) => sum + a.balance, 0)
              : subtotal.value
            return (
              <section key={title}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-rule pb-2">
                  <h2 className="text-title">{title}</h2>
                  <span className="text-right text-figure">
                    {!native && subtotal.missing > 0 && (
                      <span className="mr-1 font-sans text-xs font-normal text-muted-foreground">
                        Known
                      </span>
                    )}
                    {amount === null ? (
                      "—"
                    ) : (
                      <Money
                        cents={amount}
                        currency={native ? title : currency}
                      />
                    )}
                  </span>
                </div>
                <Rows accounts={rows} currency={currency} group={group} />
              </section>
            )
          })}
        </>
      ) : (
        <p className="text-muted-foreground">No open accounts</p>
      )}
      {!!closed.length && (
        <details className="group">
          <summary className="flex min-h-10 w-fit cursor-pointer list-none items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon className="size-4 group-open:rotate-90" /> Closed
            ({closed.length})
          </summary>
          <Rows accounts={closed} currency={currency} group="type" />
        </details>
      )}
    </div>
  )
}

const columns =
  "grid grid-cols-[minmax(0,1fr)_4rem_minmax(6rem,auto)] items-center gap-x-2 @2xl:gap-x-3 @2xl:grid-cols-[minmax(0,1fr)_7rem_8rem_10rem] @3xl:gap-x-6"

type RowsProps = { accounts: Account[]; currency: string; group: Group }
function Rows({ accounts, currency, group }: RowsProps) {
  return [...accounts]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((account) => (
      <AccountRow
        key={account.id}
        account={account}
        currency={currency}
        group={group}
      />
    ))
}

function AccountRow({
  account,
  currency,
  group,
}: Omit<RowsProps, "accounts"> & { account: Account }) {
  const foreign = account.currency !== currency
  const investment = account.type === "investment"
  const values = useQuery({
    ...accountQueries.values(account.id),
    enabled: investment,
  })
  const balances = useQuery({
    ...accountQueries.balances(account.id),
    enabled: !investment || values.data?.length === 0,
  })
  const history = investment && values.data?.length !== 0 ? values : balances
  const points = inRange(history.data ?? [], "3M")
  const last = points.at(-1)
  const change = last && movement(points[0], last)
  const valued = values.data?.at(-1)
  const meta = [
    group !== "type" && TYPE_LABELS[account.type],
    group !== "budget" && !account.onBudget && "Tracking only",
    valued && `Valued ${formatDate(valued.date)}`,
    investment && values.data?.length === 0 && "No valuation",
    history.isError && "History unavailable",
  ]
    .filter(Boolean)
    .join(" · ")
  const hasMeta = !!(meta || account.provider)
  const period =
    change && last
      ? `${formatDate(points[0].date)} – ${formatDate(last.date)}`
      : undefined
  return (
    <Link
      to="/accounts/$id"
      params={{ id: String(account.id) }}
      className={cn(
        columns,
        "group min-h-12 border-b border-rule py-2 text-sm outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring",
        (hasMeta || foreign) && "min-h-14",
        account.closed && "text-muted-foreground"
      )}
    >
      <span className="min-w-0 font-medium wrap-anywhere group-hover:underline @2xl:truncate">
        {account.name}
      </span>
      {hasMeta && (
        <span className="col-span-2 col-start-1 row-start-2 text-[13px] leading-4 text-muted-foreground @2xl:col-span-1">
          {meta}
          {account.provider && (
            <>
              {meta && " · "}
              {canManage() ? (
                <ConnectionState account={account} />
              ) : (
                "Connected"
              )}
            </>
          )}
        </span>
      )}
      <span
        className={cn("col-start-2 row-start-1", hasMeta && "@2xl:row-span-2")}
        title={period}
      >
        {change && (
          <Sparkline
            values={points.map((p) => p.value)}
            className="h-auto w-16 @2xl:w-28"
          />
        )}
      </span>
      <span
        className={cn(
          "hidden text-right tabular-nums @2xl:col-start-3 @2xl:row-start-1 @2xl:block",
          hasMeta && "@2xl:row-span-2"
        )}
        title={period}
      >
        {change ? (
          <>
            <span className="sr-only">Change {period} </span>
            <Money
              cents={change.change}
              currency={account.currency}
              signed
              symbol={foreign}
              className="text-inherit"
            />
          </>
        ) : (
          "—"
        )}
      </span>
      <span
        className={cn(
          "col-start-3 row-start-1 flex flex-col items-end gap-0.5 tabular-nums @2xl:col-start-4",
          hasMeta && "row-span-2"
        )}
      >
        <span className="font-medium">
          <Money cents={account.balance} currency={account.currency} />
        </span>
        {foreign &&
          (account.budgetBalance === null ? (
            <span className="text-xs text-warning">No {currency} rate</span>
          ) : (
            <span className="text-xs text-muted-foreground">
              ≈ <Money cents={account.budgetBalance} currency={currency} />
            </span>
          ))}
      </span>
    </Link>
  )
}

import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronRightIcon, PlusIcon } from "lucide-react"
import type { ReactNode } from "react"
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
import { formatDate, formatMoney } from "@/lib/format"
import { AccountDot } from "@/components/account-dot"
import { AreaTrend, Sparkline } from "@/components/charts"
import { live } from "@/components/overview/live"
import { completeTotal } from "@/components/reports/comparison"
import {
  Group,
  ListHeader,
  Pane,
  QuietLink,
  ROW,
  Split,
} from "@/components/split"
import {
  EmptyState,
  QueryState,
  SectionError,
  SkeletonChart,
  SkeletonFigure,
  SkeletonRows,
} from "@/components/states"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { switchItem, switchList } from "@/components/view-switch"

export type Grouping = "type" | "budget" | "currency"

function sections(open: Account[], group: Grouping) {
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
  group: Grouping
  onGroupChange: (next: Grouping) => void
}) {
  const accounts = useQuery(queries.accounts())
  const settings = useQuery(queries.settings())
  const all = accounts.data
  const currency = settings.data?.currency
  const failed = [accounts, settings].find((q) => q.isError && !q.data)
  const header = {
    title: "Accounts",
    actions: (
      <Button
        size="sm"
        variant="outline"
        className="max-md:h-9"
        onClick={() => onAddChange("choose")}
      >
        <PlusIcon /> Add
      </Button>
    ),
  }
  let list: ReactNode = <SkeletonRows rows={6} className="pt-8 pr-5 pl-8" />
  if (failed)
    list = (
      <SectionError
        message="Couldn’t load accounts."
        onRetry={() => void failed.refetch()}
        retrying={failed.isFetching}
      />
    )
  else if (all && currency)
    list = (
      <Positions
        all={all}
        currency={currency}
        group={group}
        onGroupChange={onGroupChange}
      />
    )
  const known = all && currency ? { all, currency } : undefined
  return (
    <>
      {all?.length === 0 ? (
        <div className="flex flex-1 flex-col">
          <ListHeader {...header} />
          <EmptyState
            title="No accounts yet"
            description={
              canManage()
                ? "Start with a balance, import a file or connect a bank or brokerage."
                : "Start with a balance. An owner can connect banks and brokerages."
            }
          >
            <Button onClick={() => onAddChange("manual")}>Add manually</Button>
            {canManage() && (
              <Button variant="outline" onClick={() => onAddChange("choose")}>
                Connect
              </Button>
            )}
          </EmptyState>
        </div>
      ) : (
        <Split
          {...header}
          list={list}
          pane={<WorthPane {...known} />}
          stack={
            <>
              <WorthPane {...known} stacked />
              {list}
            </>
          }
        />
      )}
      <AddAccountDialog step={add} onStepChange={onAddChange} />
    </>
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
  group: Grouping
  onGroupChange: (next: Grouping) => void
}) {
  const open = all.filter((a) => !a.closed)
  const closed = all.filter((a) => a.closed)
  return (
    <div className="@container">
      {open.length ? (
        <>
          <div className="flex h-9 items-center justify-between gap-3 pr-5 pl-[26px]">
            <ToggleGroup
              type="single"
              value={group}
              onValueChange={(next) => next && onGroupChange(next as Grouping)}
              aria-label="Group accounts by"
              className={switchList}
            >
              {(
                [
                  ["type", "Type"],
                  ["budget", "Budget"],
                  ["currency", "Currency"],
                ] as const
              ).map(([key, label]) => (
                <ToggleGroupItem key={key} value={key} className={switchItem}>
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <span className="text-[12px] whitespace-nowrap text-muted-foreground @max-[17rem]:hidden">
              Last 3 months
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
              <Group
                key={title}
                title={title}
                action={
                  <span className="font-medium text-foreground">
                    {!native && subtotal.missing > 0 && "Known "}
                    {amount === null ? (
                      "—"
                    ) : (
                      <Money
                        cents={amount}
                        currency={native ? title : currency}
                      />
                    )}
                  </span>
                }
              >
                <Rows accounts={rows} currency={currency} group={group} />
              </Group>
            )
          })}
        </>
      ) : (
        <p className="py-3 pl-8 text-[13px] text-muted-foreground">
          No open accounts
        </p>
      )}
      {!!closed.length && (
        <details className="group">
          <summary className="flex min-h-10 w-fit cursor-pointer list-none items-center gap-1 pl-3 text-[12px] font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon className="size-4 group-open:rotate-90" /> Closed{" "}
            {closed.length}
          </summary>
          <Rows accounts={closed} currency={currency} group="type" />
        </details>
      )}
    </div>
  )
}

type RowsProps = { accounts: Account[]; currency: string; group: Grouping }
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

const lower = (words: string) => words[0].toLowerCase() + words.slice(1)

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
    .filter((word) => typeof word === "string")
    .map((word, i) => (i || account.provider ? lower(word) : word))
    .join(", ")
  return (
    <Link
      to="/accounts/$id"
      params={{ id: String(account.id) }}
      className={cn(
        ROW,
        "hover:bg-accent/60",
        account.closed && "text-muted-foreground"
      )}
    >
      <AccountDot
        id={account.id}
        className="absolute top-[9px] left-2 size-2 max-md:top-[15px]"
      />
      <span className="flex items-center gap-2.5 leading-5">
        <span className="min-w-0 flex-1 truncate text-[14px] font-[525]">
          {account.name}
        </span>
        {change && (
          <Sparkline
            values={points.map((p) => p.value)}
            height={18}
            width={72}
            className="shrink-0 @max-[22rem]:hidden"
          />
        )}
        <Money
          cents={account.balance}
          currency={account.currency}
          className="min-w-24 text-right text-[13px] font-medium"
        />
      </span>
      <span className="flex items-baseline gap-2.5 text-[12px] leading-[18px] text-muted-foreground tabular-nums">
        <span className="min-w-0 flex-1 text-pretty">
          {account.provider &&
            (canManage() ? <ConnectionState account={account} /> : "Connected")}
          {account.provider && meta && ", "}
          {meta}
        </span>
        {change && last && (
          <span
            className="shrink-0"
            title={`${formatDate(points[0].date)} – ${formatDate(last.date)}`}
          >
            <span className="sr-only">Change in 3 months </span>
            {formatMoney(change.change, account.currency, { signed: true })}
          </span>
        )}
        <span
          className={cn(
            "min-w-24 text-right",
            !foreign && "@max-[22rem]:hidden"
          )}
        >
          {foreign &&
            (account.budgetBalance === null ? (
              <span className="text-warning">No {currency} rate</span>
            ) : (
              <>
                ≈ <Money cents={account.budgetBalance} currency={currency} />
              </>
            ))}
        </span>
      </span>
    </Link>
  )
}

/** Beside the accounts, what they come to together and how that has moved. */
function WorthPane({
  all,
  currency,
  stacked,
}: {
  all?: Account[]
  currency?: string
  stacked?: boolean
}) {
  const query = useQuery({ ...queries.netWorth({ step: "week" }), ...live })
  if (!all || !currency)
    return (
      <Pane label="Net worth" stacked={stacked}>
        <SkeletonFigure />
      </Pane>
    )
  const { value, missing } = position(all)
  const money = (cents: number, signed = false) =>
    formatMoney(cents, currency, { signed })
  return (
    <Pane
      label="Net worth"
      stacked={stacked}
      bar={
        <>
          <h2 className="text-headline">Net worth</h2>
          <span className="flex-1" />
          <QuietLink to="/reports/$report" params={{ report: "net-worth" }}>
            Full report
          </QuietLink>
        </>
      }
    >
      <div className="pt-5 text-display max-md:pt-1">
        {value === null ? "—" : money(value)}
      </div>
      {missing > 0 && (
        <p className="mt-1.5 text-sm text-warning">
          {missing} {missing === 1 ? "account" : "accounts"} left out, without
          an exchange rate
        </p>
      )}
      <QueryState
        query={query}
        skeleton={<SkeletonChart className="mt-6" />}
        error="Couldn’t load net worth."
      >
        {(report) => {
          const last = report.points.at(-1)
          const change = completeTotal(report.accounts.map((a) => a.change))
          const moved = report.accounts
            .filter((a) => a.change)
            .sort((a, b) => Math.abs(b.change!) - Math.abs(a.change!))
          if (!last || !report.dataFrom) return null
          return (
            <>
              <div className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-sm tabular-nums">
                <p>
                  {change === null ? (
                    <span className="text-muted-foreground">
                      No comparison without every exchange rate
                    </span>
                  ) : (
                    <>
                      <span className="font-medium">{money(change, true)}</span>{" "}
                      <span className="text-muted-foreground">
                        since {formatDate(report.from)}
                      </span>
                    </>
                  )}
                </p>
                <p className="text-[13px] text-muted-foreground">
                  {money(last.assets)} assets, {money(last.liabilities)} debt
                </p>
              </div>
              {report.points.length > 1 && (
                <AreaTrend
                  className="mt-6"
                  data={report.points}
                  x="date"
                  xFormat="date"
                  baseline="auto"
                  curve="linear"
                  series={[
                    {
                      key: "netWorth",
                      label: report.missingRates
                        ? "Net worth, known balances"
                        : "Net worth",
                    },
                  ]}
                  tooltipExtra={(row) => [
                    { label: "Assets", value: money(row.assets) },
                    { label: "Debt", value: money(row.liabilities) },
                  ]}
                  currency={currency}
                  height={stacked ? 180 : 260}
                />
              )}
              {!stacked && moved.length > 0 && (
                <section className="mt-7 border-t pt-5">
                  <h3 className="mb-1 text-title">
                    What moved since {formatDate(report.from)}
                  </h3>
                  {moved.map((a) => (
                    <Link
                      key={a.id}
                      to="/accounts/$id"
                      params={{ id: String(a.id) }}
                      search={{
                        register: { from: report.from, to: report.to },
                      }}
                      className="-mx-2 flex min-h-11 items-center gap-3 rounded-md px-2 tabular-nums outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <span className="min-w-0 flex-1 truncate text-[14px] font-[525]">
                        {a.name}
                      </span>
                      <span className="text-[13px] text-muted-foreground">
                        {money(a.start!)} → {money(a.end!)}
                      </span>
                      <span className="min-w-24 text-right text-sm font-medium">
                        {money(a.change!, true)}
                      </span>
                    </Link>
                  ))}
                </section>
              )}
            </>
          )
        }}
      </QueryState>
    </Pane>
  )
}

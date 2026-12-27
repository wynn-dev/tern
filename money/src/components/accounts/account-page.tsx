import { useCallback, useEffect, useState } from "react"
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeftIcon, ChevronRightIcon } from "lucide-react"
import { ImportSchwabDialog } from "./import-schwab-dialog"
import { AccountMenu } from "./account-menu"
import { ConnectionLine } from "./connection"
import { AccountHistory } from "./history"
import { Holdings } from "./investment"
import { TYPE_LABELS, accountQueries } from "./queries"
import { useAccountSearch } from "./search"
import { Money } from "@/components/money"
import {
  QueryState,
  SectionError,
  SkeletonChart,
  SkeletonFigure,
  SkeletonRows,
} from "@/components/states"
import { ImportCsvDialog } from "@/components/transactions/import-csv-dialog"
import { Register } from "@/components/transactions/register"
import { Button } from "@/components/ui/button"
import { queries } from "@/lib/api"
import { formatDate } from "@/lib/format"
import { canManage } from "@/lib/platform"
import type { TransactionSearch } from "@/components/transactions/search"
import type { Account } from "@/shared/types"

/**
 * An account: its entries as the list, and beside them what it holds and how
 * it got there, until an entry is opened in that place.
 */
export function AccountPage({ id }: { id: number }) {
  const client = useQueryClient()
  // The accounts list has it already: its entries needn't wait for it again.
  const account = useQuery({
    ...accountQueries.account(id),
    placeholderData: () =>
      client
        .getQueryData(queries.accounts().queryKey)
        ?.find((a) => a.id === id),
  })
  if (account.data) return <AccountRegister key={id} account={account.data} />
  return (
    <div className="flex-1 px-8 pt-6">
      {account.isError ? (
        <SectionError
          message="Couldn’t load this account."
          onRetry={() => void account.refetch()}
          retrying={account.isFetching}
        />
      ) : (
        <SkeletonRows rows={10} className="max-w-md" />
      )}
    </div>
  )
}

function AccountRegister({ account }: { account: Account }) {
  const { id, currency, provider } = account
  const investment = account.type === "investment"
  const { search, update } = useAccountSearch()
  const [importing, setImporting] = useState(false)
  const values = useQuery(accountQueries.values(id)).data
  const holdings = useQuery({
    ...accountQueries.holdings(id),
    enabled: investment,
  }).data
  const holds =
    provider === "ibkr" || provider === "snaptrade" || !!holdings?.length
  const onSearch = useCallback(
    ({ open, ...register }: TransactionSearch, push?: boolean) =>
      void update({ register, open }, push),
    [update]
  )
  return (
    <>
      <Register
        title={account.name}
        back={{ label: "Accounts", to: "/accounts" }}
        balance={<Money cents={account.balance} currency={currency} />}
        accountId={id}
        // recorded values would mean the balance isn't the sum of these rows;
        // only an investment is likely to have them, so only it waits
        runningBalance={
          !holds && (investment ? values?.length === 0 : !values?.length)
        }
        search={{ ...search.register, open: search.open }}
        onSearch={onSearch}
        onImport={
          canManage() && !investment ? () => setImporting(true) : undefined
        }
        menu={(items) => (
          <AccountMenu account={account} onImport={() => setImporting(true)}>
            {items}
          </AccountMenu>
        )}
        covered={
          search.accountView
            ? search.accountView === "holdings"
            : investment && holds
        }
        lead={
          <button
            type="button"
            className="mx-2 mb-1 flex h-11 w-[calc(100%-1rem)] items-center gap-1 rounded-md px-3 text-[13px] text-muted-foreground outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-brand"
            onClick={() => void update({ accountView: "holdings" }, true)}
          >
            {holds ? "Holdings and history" : "Balance and history"}
            <ChevronRightIcon className="ml-auto size-4" />
          </button>
        }
        aside={(covering) => (
          <Overview
            account={account}
            holds={holds}
            onImport={() => setImporting(true)}
            onEntries={(dates, push = covering) =>
              void update(
                {
                  accountView: "activity",
                  // over the list, a fresh one; beside it, the same one held to them
                  ...(dates && {
                    register: covering
                      ? dates
                      : { ...search.register, ...dates },
                  }),
                },
                push
              )
            }
            covering={covering}
            listed={{ from: search.register?.from, to: search.register?.to }}
          />
        )}
      />
      {canManage() &&
        (investment ? (
          <ImportSchwabDialog
            open={importing}
            onOpenChange={setImporting}
            account={account}
          />
        ) : (
          <ImportCsvDialog
            open={importing}
            onOpenChange={setImporting}
            accountId={id}
          />
        ))}
    </>
  )
}

/** Drawing a chart takes a while: not before the entries beside it are there. */
function useAfterEntries() {
  const reading = useIsFetching({ queryKey: ["transactions"] }) > 0
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (reading || settled) return
    const timer = setTimeout(() => setSettled(true), 60)
    return () => clearTimeout(timer)
  }, [reading, settled])
  return settled
}

/** What the account is worth, how that moved, and what it holds. */
function Overview({
  account,
  holds,
  covering,
  listed,
  onEntries,
  onImport,
}: {
  account: Account
  /** It reports positions, so its value isn't the sum of its entries. */
  holds: boolean
  /** It has the page to itself, over the list. */
  covering: boolean
  /** The dates the list is held to. */
  listed: { from?: string; to?: string }
  onEntries: (dates?: { from?: string; to?: string }, push?: boolean) => void
  onImport: () => void
}) {
  const { id, currency, provider } = account
  const investment = account.type === "investment"
  const budget = useQuery(queries.settings()).data?.currency
  const values = useQuery(accountQueries.values(id))
  const latest = values.data?.at(-1)
  const balances = useQuery({
    ...accountQueries.balances(id),
    enabled: !investment || values.data?.length === 0,
  })
  const settled = useAfterEntries()
  const holdings = useQuery({
    ...accountQueries.holdings(id),
    enabled: investment,
  })
  const historySkeleton = (
    <>
      <SkeletonFigure />
      <SkeletonChart height={180} />
    </>
  )
  const uncleared = account.balance - account.clearedBalance
  return (
    <section
      aria-label={`${account.name} overview`}
      className="scroll-thin min-w-0 flex-1 overflow-y-auto bg-background"
    >
      {covering && (
        <header className="flex h-14 items-center gap-2 px-2">
          <Button
            variant="ghost"
            className="h-10 text-[14px]"
            onClick={() => onEntries()}
          >
            <ArrowLeftIcon /> Entries
          </Button>
        </header>
      )}
      <div className="@container mx-auto flex w-full max-w-[860px] flex-col gap-8 px-8 pt-5 pb-12 max-md:px-5 max-md:pt-1">
        <div>
          <p className="text-kicker">
            {account.closed && (
              <strong className="text-foreground">Closed, </strong>
            )}
            {TYPE_LABELS[account.type]} in {currency},{" "}
            {account.onBudget ? "on budget" : "tracking only"}
          </p>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular-nums">
            <span className="text-display wrap-anywhere">
              <Money
                cents={account.balance}
                currency={currency}
                tabular={false}
                className="whitespace-normal"
              />
            </span>
            {budget && currency !== budget && (
              <span className="text-[15px] text-muted-foreground">
                {account.budgetBalance === null ? (
                  `No ${budget} rate`
                ) : (
                  <>
                    ≈ <Money cents={account.budgetBalance} currency={budget} />
                  </>
                )}
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-col gap-1 text-[13px] text-muted-foreground tabular-nums">
            {latest ? (
              <p>Valued {formatDate(latest.date)}</p>
            ) : (
              values.data &&
              investment && (
                <p>
                  The balance of its entries,{" "}
                  {provider
                    ? "waiting for a valuation"
                    : "no valuation recorded"}
                </p>
              )
            )}
            {uncleared !== 0 && (
              <p>
                <Money cents={account.clearedBalance} currency={currency} />{" "}
                cleared,{" "}
                <Money
                  cents={uncleared}
                  currency={currency}
                  signed
                  className="text-inherit"
                />{" "}
                uncleared
              </p>
            )}
            {canManage() ? (
              <ConnectionLine account={account} />
            ) : (
              provider && <p>An owner manages sync</p>
            )}
            {canManage() &&
              !provider &&
              (!investment || currency === "USD") && (
                <button
                  type="button"
                  className="w-fit rounded-sm text-foreground underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={onImport}
                >
                  {investment ? "Import Schwab files" : "Import CSV"}
                </button>
              )}
          </div>
        </div>
        <QueryState
          query={latest || !values.data ? values : balances}
          skeleton={historySkeleton}
          error="Couldn’t load the account history."
        >
          {(points) =>
            !settled ? (
              historySkeleton
            ) : (
              <AccountHistory
                key={latest ? "values" : "balances"}
                points={points}
                snapshots={!!latest}
                currency={currency}
                listed={covering ? null : listed}
                onEntries={(dates) => onEntries(dates, true)}
              />
            )
          }
        </QueryState>
        {investment && (holds || !!holdings.data) && (
          <QueryState
            query={holdings}
            skeleton={<SkeletonRows rows={6} />}
            error="Couldn’t load the holdings."
          >
            {(rows) => (
              <Holdings rows={rows} currency={currency} valuation={latest} />
            )}
          </QueryState>
        )}
      </div>
    </section>
  )
}

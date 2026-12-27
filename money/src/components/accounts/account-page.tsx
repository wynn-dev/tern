import { useCallback, useState } from "react"
import { useQuery } from "@tanstack/react-query"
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
  const account = useQuery(accountQueries.account(id))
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
  const balance = <Money cents={account.balance} currency={currency} />
  return (
    <>
      <Register
        title={account.name}
        back={{ label: "Accounts", to: "/accounts" }}
        note={<>Balance {balance}</>}
        accountId={id}
        runningBalance={values?.length === 0 && !holds}
        search={{ ...search.register, open: search.open }}
        onSearch={onSearch}
        onImport={canManage() && !investment ? () => setImporting(true) : undefined}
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
                { accountView: "activity", ...(dates && { register: dates }) },
                push
              )
            }
            covering={covering}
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

/** What the account is worth, how that moved, and what it holds. */
function Overview({
  account,
  holds,
  covering,
  onEntries,
  onImport,
}: {
  account: Account
  /** It reports positions, so its value isn't the sum of its entries. */
  holds: boolean
  /** It has the page to itself, over the list. */
  covering: boolean
  onEntries: (dates?: { from: string; to: string }, push?: boolean) => void
  onImport: () => void
}) {
  const { id, currency, provider } = account
  const investment = account.type === "investment"
  const budget = useQuery(queries.settings()).data?.currency
  const values = useQuery(accountQueries.values(id))
  const latest = values.data?.at(-1)
  const balances = useQuery({
    ...accountQueries.balances(id),
    enabled: values.data?.length === 0,
  })
  const holdings = useQuery({
    ...accountQueries.holdings(id),
    enabled: investment,
  })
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
                  {provider ? "waiting for a valuation" : "no valuation recorded"}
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
            {canManage() && !provider && (!investment || currency === "USD") && (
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
          skeleton={
            <>
              <SkeletonFigure />
              <SkeletonChart height={180} />
            </>
          }
          error="Couldn’t load the account history."
        >
          {(points) => (
            <AccountHistory
              key={latest ? "values" : "balances"}
              points={points}
              snapshots={!!latest}
              currency={currency}
              onEntries={(dates) => onEntries(dates, true)}
            />
          )}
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

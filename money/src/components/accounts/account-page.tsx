import { useRef, useState } from "react"
import { Link } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { ImportSchwabDialog } from "./import-schwab-dialog"
import { ImportCsvDialog } from "@/components/transactions/import-csv-dialog"
import { Button } from "@/components/ui/button"
import { AccountMenu } from "./account-menu"
import { AccountHistory } from "./history"
import { Holdings } from "./investment"
import { TYPE_LABELS, accountQueries } from "./queries"
import { ConnectionLine } from "./connection"
import type { Account } from "@/shared/types"
import { useAccountSearch } from "./search"
import { Money } from "@/components/money"
import { queries } from "@/lib/api"
import { canManage } from "@/lib/platform"
import { formatDate } from "@/lib/format"
import { TransactionsTable } from "@/components/transactions/transactions-table"
import { Page } from "@/components/page"
import {
  QueryState,
  SkeletonChart,
  SkeletonFigure,
  SkeletonRows,
} from "@/components/states"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { switchItem, switchList } from "@/components/view-switch"

export function AccountPage({ id }: { id: number }) {
  const account = useQuery(accountQueries.account(id))
  const [importing, setImporting] = useState(false)
  const openImport = () => setImporting(true)
  return (
    <Page
      width="wide"
      title={account.data?.name ?? "Account"}
      parent={{ label: "Accounts", to: "/accounts" }}
      actions={
        account.data && (
          <AccountMenu account={account.data} onImport={openImport} />
        )
      }
    >
      <QueryState
        query={account}
        error="Couldn't load this account."
        skeleton={
          <>
            <SkeletonFigure />
            <SkeletonChart height={180} />
            <SkeletonRows rows={8} />
          </>
        }
      >
        {(data) => (
          <>
            <AccountDetail account={data} onImport={openImport} />
            {canManage() &&
              (data.type === "investment" ? (
                <ImportSchwabDialog
                  open={importing}
                  onOpenChange={setImporting}
                  account={data}
                />
              ) : (
                <ImportCsvDialog
                  open={importing}
                  onOpenChange={setImporting}
                  accountId={id}
                />
              ))}
          </>
        )}
      </QueryState>
    </Page>
  )
}

function AccountDetail({
  account,
  onImport,
}: {
  account: Account
  onImport: () => void
}) {
  const { id, currency, provider } = account
  const budget = useQuery(queries.settings()).data?.currency
  const investment = account.type === "investment"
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
  const { search, update } = useAccountSearch()
  const register = useRef<HTMLDivElement>(null)
  const linked = provider === "ibkr" || provider === "snaptrade"
  const showHoldings = linked || !!holdings.data?.length
  const entries = (
    <TransactionsTable
      accountId={id}
      runningBalance={values.data?.length === 0 && !showHoldings}
      search={search.register ?? {}}
      onSearchChange={(next) => void update({ register: next })}
    />
  )
  const balance = (
    <Money
      cents={account.balance}
      currency={currency}
      tabular={false}
      className="whitespace-normal"
    />
  )
  const uncleared = account.balance - account.clearedBalance
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="@container">
        <div className="grid items-start gap-5 @5xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @5xl:gap-x-10">
          <div className="space-y-2">
            <p className="text-kicker">
              {account.closed && (
                <strong className="text-foreground">Closed · </strong>
              )}
              {TYPE_LABELS[account.type]} · {currency} ·{" "}
              {account.onBudget ? "On budget" : "Tracking only"}
            </p>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular-nums">
              <span className="text-display wrap-anywhere">
                {values.data?.length === 0 ? (
                  <Link
                    className="drill"
                    to="/transactions"
                    search={{ accountId: id }}
                    title={`View transactions for ${account.name}`}
                  >
                    {balance}
                  </Link>
                ) : (
                  balance
                )}
              </span>
              {budget && currency !== budget && (
                <span className="text-figure text-muted-foreground">
                  {account.budgetBalance === null ? (
                    `No ${budget} rate`
                  ) : (
                    <>
                      ≈{" "}
                      <Money cents={account.budgetBalance} currency={budget} />
                    </>
                  )}
                </span>
              )}
            </div>
            {latest ? (
              <p className="text-sm text-muted-foreground">
                Valued {formatDate(latest.date)}
              </p>
            ) : (
              values.data &&
              investment && (
                <p className="text-sm text-muted-foreground">
                  Transaction balance ·{" "}
                  {linked ? "Waiting for a valuation" : "No valuation recorded"}
                </p>
              )
            )}
            {uncleared !== 0 && (
              <p className="text-sm text-muted-foreground tabular-nums">
                <Money cents={account.clearedBalance} currency={currency} />{" "}
                cleared ·{" "}
                <Money
                  cents={uncleared}
                  currency={currency}
                  signed
                  className="text-inherit"
                />{" "}
                uncleared
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-3">
              {canManage() ? (
                <ConnectionLine account={account} />
              ) : (
                provider && <span>An owner manages sync</span>
              )}
              {canManage() &&
                !provider &&
                (!investment || currency === "USD") && (
                  <Button
                    variant="link"
                    className="p-0 text-foreground underline underline-offset-4"
                    onClick={onImport}
                  >
                    {investment ? "Import Schwab files" : "Import CSV"}
                  </Button>
                )}
            </div>
          </div>
          <QueryState
            query={latest || !values.data ? values : balances}
            skeleton={<SkeletonChart height={180} />}
            error="Couldn't load the account history."
          >
            {(points) => (
              <AccountHistory
                key={latest ? "values" : "balances"}
                points={points}
                snapshots={!!latest}
                currency={currency}
                onEntries={(dates) => {
                  void update({
                    accountView: investment ? "activity" : undefined,
                    register: dates,
                  }).then(() =>
                    requestAnimationFrame(() => {
                      register.current?.focus({ preventScroll: true })
                      register.current?.scrollIntoView({ block: "start" })
                    })
                  )
                }}
              />
            )}
          </QueryState>
        </div>
      </div>
      <div ref={register} tabIndex={-1} className="scroll-mt-4 outline-none">
        {investment ? (
          <Tabs
            value={
              search.accountView ?? (showHoldings ? "holdings" : "activity")
            }
            onValueChange={(v) =>
              void update({ accountView: v === "holdings" ? v : "activity" })
            }
            className="gap-4"
          >
            <TabsList aria-label="Show" className={switchList}>
              <TabsTrigger value="holdings" className={switchItem}>
                Holdings
                {holdings.data?.length ? ` · ${holdings.data.length}` : ""}
              </TabsTrigger>
              <TabsTrigger value="activity" className={switchItem}>
                Activity
              </TabsTrigger>
            </TabsList>
            <TabsContent value="holdings">
              <QueryState
                query={holdings}
                skeleton={<SkeletonRows rows={6} />}
                error="Couldn't load the holdings."
              >
                {(rows) => (
                  <Holdings
                    rows={rows}
                    currency={currency}
                    valuation={latest}
                  />
                )}
              </QueryState>
            </TabsContent>
            <TabsContent value="activity">{entries}</TabsContent>
          </Tabs>
        ) : (
          entries
        )}
      </div>
    </div>
  )
}

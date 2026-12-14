import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useWindowVirtualizer } from "@tanstack/react-virtual"
import { MoreHorizontalIcon, XIcon, ArrowRightIcon } from "lucide-react"
import { toast } from "sonner"
import { canManage } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { queries } from "@/lib/api"
import {
  formatDate,
  formatDayHeading,
  formatMoney,
  formatQuantity,
} from "@/lib/format"
import { CategoryList } from "@/components/category-picker"
import { Money } from "@/components/money"
import { EmptyState, SectionError } from "@/components/states"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { DeleteDialog } from "./delete-dialog"
import { Review } from "./review"
import { TransactionFilters } from "./filters"
import { ImportCsvDialog } from "./import-csv-dialog"
import {
  CategoryCell,
  TruncatedText,
  payeeText,
  takesCategory,
  transferText,
} from "./parts"
import {
  transactionQueries,
  useDeleteTransactions,
  useLinkTransfer,
  useUpdateTransactions,
} from "./queries"
import { scopeAmount } from "./ledger"
import { dateLabel, hasFilters, scopes, toFilter } from "./search"
import { TransactionSheet } from "./transaction-sheet"
import { linkProblem } from "@/shared/transfers"
import type { Account, Transaction } from "@/shared/types"
import type { TransactionSearch } from "./search"

type Props = {
  /** One account's register: no Account filter or column, a running Balance column. */
  accountId?: number
  /** The filters, when the page keeps them (in its URL); otherwise the table keeps its own. */
  search?: TransactionSearch
  onSearchChange?: (next: TransactionSearch) => void
  /** Opens the page's own New transaction sheet; otherwise the table opens one. */
  onAdd?: () => void
  /** Opens the page's own CSV import; otherwise the table opens one. */
  onImport?: () => void
  /** False for an account whose balance isn't the sum of its rows (an investment's). */
  runningBalance?: boolean
}

/**
 * Every transaction, or one account's: the filter row, the virtualised
 * table (a list grouped by day on a phone), inline categorising, the bulk
 * bar and the transaction sheet.
 */
export function TransactionsTable({
  accountId,
  search: controlled,
  onSearchChange,
  onAdd,
  onImport,
  runningBalance = true,
}: Props) {
  const [local, setLocal] = useState<TransactionSearch>({})
  const search = controlled ?? local
  const setSearch = onSearchChange ?? setLocal
  // The sidebar and account panels can leave tablet-sized windows much
  // narrower than the viewport. Never squeeze the payee column to zero.
  const ledger = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    const el = ledger.current!
    const measure = () => setCompact(el.clientWidth < 680)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const filter = toFilter(search, accountId)
  const scopedTo = accountId ?? search.accountId

  const list = useInfiniteQuery({
    ...transactionQueries.list(filter),
    refetchOnWindowFocus: !search.uncategorized,
  })
  const accountList = useQuery(queries.accounts())
  const categories = useQuery(queries.categories())
  const accounts = useMemo(
    () => new Map((accountList.data ?? []).map((a) => [a.id, a])),
    [accountList.data]
  )
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const add = onAdd ?? (() => setAdding(true))
  const importCsv = onImport ?? (() => setImporting(true))

  const rows = useMemo(
    () => list.data?.pages.flatMap((page) => page.items) ?? [],
    [list.data]
  )
  const last = list.data?.pages.at(-1)
  const [queue, setQueue] = useState<Transaction[] | null>(null)
  const [deleting, setDeleting] = useState<Transaction[] | null>(null)
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  const filterKey = JSON.stringify([filter, search.open])
  const [selectionKey, setSelectionKey] = useState(filterKey)
  if (filterKey !== selectionKey) {
    setSelectionKey(filterKey)
    setSelectMode(false)
    setSelected(new Set())
    setQueue(null)
    setDeleting(null)
    setEditing(null)
  }
  const picked = rows.filter((t) => selected.has(t.id))
  const clear = () => {
    setSelected(new Set())
    setSelectMode(false)
  }
  const toggle = (id: number) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }
  const update = useUpdateTransactions()
  const remove = useDeleteTransactions()
  const link = useLinkTransfer()
  const busy = update.isPending || remove.isPending || link.isPending
  const categorise = (targets: Transaction[], categoryId: number) => {
    if (busy || !targets.length) return
    update.mutate(
      {
        ids: targets.map((t) => t.id),
        patch: { categoryId },
        keep: !!search.uncategorized && !search.scope,
      },
      {
        onSuccess: () => clear(),
        onError: (e) => toast.error(e.message || "That didn’t save."),
      }
    )
  }
  const more =
    list.hasNextPage && !list.isFetching && !list.isError && !busy && !queue
  const loadMore = () => {
    if (more) void list.fetchNextPage()
  }
  // A link may be years back. Fetch just that row within the same filter,
  // never all intervening pages. Keep it separate from selection and paging
  // until the ledger reaches it, the person dismisses it or filters change.
  const [pin, setPin] = useState<{ id: number; key: string } | null>(null)
  const key = JSON.stringify(filter)
  const linkedId = search.open ?? (pin?.key === key ? pin.id : undefined)
  const loaded = linkedId ? rows.find((t) => t.id === linkedId) : undefined
  const needsLookup = !!linkedId && !loaded && list.hasNextPage
  const lookup = useQuery({
    ...queries.transactions({ ...filter, transactionId: linkedId, limit: 1 }),
    enabled: needsLookup,
  })
  const pinned = needsLookup
    ? lookup.data?.items.find((row) => row.id === linkedId)
    : undefined
  const target = loaded ?? pinned
  const waiting =
    !list.data ||
    list.isFetching ||
    list.isError ||
    !accountList.data ||
    !categories.data ||
    (needsLookup && lookup.isPending)
  useEffect(() => {
    if (!search.open || editing || waiting) return
    if (target) {
      if (pinned) ledger.current?.scrollIntoView({ block: "start" })
      setEditing(target)
    } else {
      toast.error(
        lookup.error?.message ?? "This entry is no longer in these results."
      )
      setSearch({ ...search, open: undefined })
    }
  }, [search, editing, waiting, target, pinned, lookup.error, setSearch])
  const pending = search.uncategorized
    ? rows.filter((t) => t.categoryId === null && takesCategory(t, accounts))
    : []
  // Keep the original review batch in place even as categorisation removes
  // entries from the server result. Subsequent pages see only the remainder.
  const summary = search.uncategorized ? list.data?.pages[0] : last
  const count = summary?.total ?? 0
  const sums = summary?.sums ?? []
  const scope = search.scope
  const problem = [list, accountList, categories].find((q) => q.isError)
  const selecting = picked.length > 0 || (compact && selectMode)
  const showBalance =
    scopedTo !== undefined &&
    runningBalance &&
    (accountId !== undefined || accounts.get(scopedTo)?.type !== "investment")
  const showAccount = scopedTo === undefined
  const editingIndex = editing ? rows.findIndex((t) => t.id === editing.id) : -1
  const next = editingIndex === -1 ? undefined : rows[editingIndex + 1]
  const rowProps = {
    rows,
    accounts,
    linkedId: search.open ? (editing?.id ?? search.open) : undefined,
    showBalance,
    showAccount,
    selected,
    toggle,
    dimCategorised: !!search.uncategorized,
    onOpen: (t: Transaction) => (selecting ? toggle(t.id) : setEditing(t)),
    onCategorise: (t: Transaction, id: number) => categorise([t], id),
    onDelete: (t: Transaction) => setDeleting([t]),
    loadMore,
  }
  let body
  if (problem && (!rows.length || !categories.data || !accountList.data)) {
    body = (
      <SectionError
        message="Couldn't load transactions."
        onRetry={() => void problem.refetch()}
        retrying={problem.isFetching}
      />
    )
  } else if (!list.data || !categories.data || !accountList.data) {
    body = <TableSkeleton />
  } else if (!rows.length) {
    body = hasFilters(search, accountId !== undefined) ? (
      <EmptyState
        title={
          search.uncategorized
            ? "Nothing to categorise here"
            : "Nothing matches these filters"
        }
      >
        <Button variant="outline" onClick={() => setSearch({})}>
          Clear filters
        </Button>
      </EmptyState>
    ) : (
      <EmptyState title="No transactions yet">
        {accounts.size > 0 && (
          <>
            <Button onClick={add}>Add one</Button>
            {canManage() && (
              <Button variant="outline" onClick={importCsv}>
                Import CSV
              </Button>
            )}
          </>
        )}
        {accountId === undefined && (
          <Button variant="outline" asChild>
            <Link to="/accounts">
              {accounts.size && canManage()
                ? "Connect a bank"
                : "Add an account"}
            </Link>
          </Button>
        )}
      </EmptyState>
    )
  } else {
    body = (
      <>
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-rule py-1 text-sm tabular-nums">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {formatQuantity(count)} {count === 1 ? "entry" : "entries"}
            </span>
            {search.uncategorized &&
              !selecting &&
              (pending.length ? (
                <Button
                  size="sm"
                  className="max-md:h-9"
                  disabled={busy}
                  onClick={() => setQueue(pending)}
                >
                  Review {pending.length} <ArrowRightIcon />
                </Button>
              ) : (
                <span className="text-ink">
                  {list.hasNextPage ? "Page reviewed" : "Reviewed"}
                </span>
              ))}
            {!onAdd && (
              <Button size="sm" variant="ghost" onClick={add}>
                New transaction
              </Button>
            )}
            {compact &&
              (selecting ? (
                <Button variant="ghost" size="sm" onClick={clear}>
                  Cancel
                </Button>
              ) : (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Ledger options"
                    >
                      <MoreHorizontalIcon />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem onSelect={() => setSelectMode(true)}>
                      Select entries
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ))}
            {list.isFetching && <Spinner className="size-3" />}
          </div>
          {!scope && (
            <div className="flex flex-wrap items-baseline gap-x-3 text-muted-foreground">
              {sums.length > 0 && <span className="text-kicker">Net</span>}
              {sums.map((s) => (
                <Money
                  key={s.currency}
                  cents={s.amount}
                  currency={s.currency}
                  signed
                  className="font-medium text-foreground md:text-figure"
                />
              ))}
            </div>
          )}
        </div>
        {pinned && !selecting && (
          <div className="flex items-center gap-1 border-b border-rule bg-selected px-2 text-sm">
            <button
              type="button"
              className="flex min-h-12 min-w-0 flex-1 items-center gap-3 text-left"
              aria-current="true"
              onClick={() => setEditing(pinned)}
            >
              <span className="text-kicker">Linked entry</span>
              <span className="shrink-0 text-muted-foreground">
                {formatDate(pinned.date)}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {payeeText(pinned) || "No payee"}
              </span>
              {accounts.has(pinned.accountId) && (
                <Money
                  cents={pinned.amount}
                  currency={accounts.get(pinned.accountId)!.currency}
                  signed
                />
              )}
            </button>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Dismiss linked entry"
              onClick={() => setPin(null)}
            >
              <XIcon />
            </Button>
          </div>
        )}
        <div inert={busy || !!(search.open && !editing)} aria-busy={busy}>
          {compact ? (
            <PhoneList {...rowProps} selecting={selecting} />
          ) : (
            <DesktopTable
              {...rowProps}
              columnCurrency={sums.length === 1 ? sums[0].currency : undefined}
              onSelect={setSelected}
            />
          )}
        </div>
        {list.isError && (
          <SectionError
            message="Couldn’t refresh the ledger."
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        )}
      </>
    )
  }
  return (
    <div ref={ledger} className="flex min-w-0 scroll-mt-14 flex-col gap-3">
      {scope && (
        <div className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <button
            type="button"
            className="flex items-center gap-1 text-title text-ink hover:underline"
            aria-label={`Remove ${scopes[scope]} scope`}
            onClick={() => setSearch({ ...search, scope: undefined })}
          >
            {scopes[scope]} <XIcon className="size-3" />
          </button>
          {search.categoryIds && (
            <span className="min-w-0 truncate">
              ·{" "}
              {search.categoryIds
                .map(
                  (id) =>
                    categories.data
                      ?.flatMap((g) => g.categories)
                      .find((c) => c.id === id)?.name ?? `#${id}`
                )
                .join(", ")}
            </span>
          )}
          {search.uncategorized && <span>· Uncategorised</span>}
          {scopedTo && (
            <span className="truncate">· {accounts.get(scopedTo)?.name}</span>
          )}
          {search.accountIds && (
            <span>· {search.accountIds.length} accounts</span>
          )}
          {(search.from || search.to) && (
            <span>· {dateLabel(search.from, search.to)}</span>
          )}
          {sums.map((s) => (
            <span key={s.currency} className="whitespace-nowrap">
              —{" "}
              <Money
                cents={scopeAmount(scope, s.amount)}
                currency={s.currency}
                className="text-figure"
              />
            </span>
          ))}
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => setSearch({})}
          >
            Clear
          </Button>
        </div>
      )}
      <TransactionFilters
        search={search}
        onChange={setSearch}
        accountId={accountId}
      />
      <div className="min-w-0">{body}</div>
      {picked.length > 0 && (
        <BulkBar
          key={filterKey}
          count={picked.length}
          disabled={busy}
          canCategorise={picked.every((t) => takesCategory(t, accounts))}
          link={linkable(picked, accounts)}
          onLink={() =>
            link.mutate([picked[0], picked[1]], { onSuccess: clear })
          }
          onCategorise={(id) => categorise(picked, id)}
          onDelete={() => setDeleting(picked)}
          onClear={clear}
        />
      )}
      {deleting && (
        <DeleteDialog
          rows={deleting}
          onCancel={() => setDeleting(null)}
          onDelete={() => {
            remove.mutate(deleting)
            clear()
          }}
        />
      )}
      {queue && (
        <Review
          queue={queue}
          accounts={accounts}
          onClose={() => {
            setQueue(null)
            if (scope) void list.refetch()
          }}
        />
      )}
      <TransactionSheet
        open={editing !== null}
        onOpenChange={(open) => {
          if (open) return
          if (search.open) {
            setPin(pinned ? { id: pinned.id, key } : null)
            setSearch({ ...search, open: undefined })
          } else setEditing(null)
        }}
        transaction={editing}
        onNext={
          next && next.id !== editing?.transferId
            ? () => setEditing(next)
            : undefined
        }
      />
      {!onAdd && (
        <TransactionSheet
          open={adding}
          onOpenChange={setAdding}
          defaultAccountId={scopedTo}
        />
      )}
      {canManage() && !onImport && (
        <ImportCsvDialog
          open={importing}
          onOpenChange={setImporting}
          accountId={scopedTo}
        />
      )}
    </div>
  )
}

function TableSkeleton() {
  return (
    <div aria-hidden className="flex flex-col">
      <div className="h-9 border-b" />
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="flex h-10 items-center gap-6 border-b px-2">
          <Skeleton className="h-3.5 w-12" />
          <Skeleton
            className="h-3.5"
            style={{ width: `${18 + ((i * 7) % 14)}%` }}
          />
          <Skeleton className="hidden h-3.5 w-24 md:block" />
          <Skeleton className="ml-auto h-3.5 w-16" />
        </div>
      ))}
    </div>
  )
}

type RowProps = {
  linkedId?: number
  rows: Transaction[]
  accounts: Map<number, Account>
  showAccount: boolean
  showBalance: boolean
  dimCategorised: boolean
  selected: Set<number>
  toggle: (id: number) => void
  onCategorise: (t: Transaction, categoryId: number) => void
  onOpen: (t: Transaction) => void
  onDelete: (t: Transaction) => void
  loadMore: () => void
}

const ROW = 40
function DesktopTable({
  linkedId,
  rows,
  accounts,
  showAccount,
  showBalance,
  dimCategorised,
  selected,
  onSelect,
  columnCurrency,
  toggle,
  onCategorise,
  onOpen,
  onDelete,
  loadMore,
}: RowProps & {
  columnCurrency?: string
  onSelect: (next: Set<number>) => void
}) {
  const ref = useRef<HTMLTableElement>(null)
  const [offset, setOffset] = useState(0)
  useLayoutEffect(() => {
    const measure = () =>
      setOffset(
        (ref.current?.getBoundingClientRect().top ?? 0) + window.scrollY
      )
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    return () => observer.disconnect()
  }, [])

  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: () => ROW,
    overscan: 16,
    scrollMargin: offset,
  })
  const linkedIndex = linkedId ? rows.findIndex((t) => t.id === linkedId) : -1
  useLayoutEffect(() => {
    if (linkedIndex >= 0 && offset)
      virtualizer.scrollToIndex(linkedIndex, { align: "center" })
  }, [linkedIndex, offset, virtualizer])
  const items = virtualizer.getVirtualItems()
  const lastIndex = items.at(-1)?.index ?? 0
  useEffect(() => {
    if (lastIndex >= rows.length - 40) loadMore()
  }, [lastIndex, rows.length, loadMore])

  const selecting = rows.some((t) => selected.has(t.id))
  const allSelected = selecting && rows.every((t) => selected.has(t.id))
  const before = items[0] ? items[0].start - offset : 0
  const after = items.length
    ? virtualizer.getTotalSize() - (items.at(-1)!.end - offset)
    : 0

  return (
    <div className="@container">
      <table ref={ref} className="w-full table-fixed text-sm">
        <colgroup>
          <col className="w-8" />
          <col className="w-28 @3xl:w-32" />
          <col />
          <col className="w-[23%]" />
          {showAccount && <col className="hidden w-[21%] @3xl:table-column" />}
          <col className="w-32 @3xl:w-40" />
          {showBalance && <col className="w-32 @3xl:w-36" />}
          <col className="w-9" />
        </colgroup>
        <thead className="sticky top-0 z-10 bg-background md:top-[49px]">
          <tr className="group h-9 text-left [&>th]:text-kicker">
            <th>
              <Checkbox
                className={cn(
                  !selecting &&
                    "opacity-0 group-focus-within:opacity-100 group-[:hover]:opacity-100 [@media(pointer:coarse)]:opacity-100"
                )}
                aria-label={`Select all ${rows.length} loaded entries`}
                title={`Select all ${rows.length} loaded entries`}
                checked={
                  allSelected ? true : selecting ? "indeterminate" : false
                }
                onCheckedChange={(on) =>
                  onSelect(on ? new Set(rows.map((t) => t.id)) : new Set())
                }
              />
            </th>
            <th>Date</th>
            <th>Payee</th>
            <th>Category</th>
            {showAccount && <th className="hidden @3xl:table-cell">Account</th>}
            <th className="text-right">
              Amount{columnCurrency && ` · ${columnCurrency}`}
            </th>
            {showBalance && <th className="text-right">Balance</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {before > 0 && <tr style={{ height: before }} />}
          {items.map((item) => {
            const t = rows[item.index]
            const first = rows[item.index - 1]?.date !== t.date
            const pending = t.status === "pending"
            const currency = accounts.get(t.accountId)?.currency
            const name = payeeText(t) || "No payee"
            const isSelected = selected.has(t.id)
            return (
              <tr
                key={t.id}
                aria-current={linkedId === t.id ? "true" : undefined}
                data-selected={isSelected}
                onClick={(e) => {
                  const el = e.target as HTMLElement
                  if (
                    !e.currentTarget.contains(el) ||
                    el.closest("button,a,input")
                  )
                    return
                  onOpen(t)
                }}
                className={cn(
                  "group h-10 cursor-pointer hover:bg-accent/60 data-[selected=true]:bg-selected",
                  linkedId === t.id && "bg-selected",
                  first && "[&>td]:shadow-[inset_0_1px_0_var(--rule)]",
                  dimCategorised &&
                    t.categoryId !== null &&
                    "text-muted-foreground"
                )}
              >
                <td>
                  <Checkbox
                    aria-label={`Select ${name}, ${formatDate(t.date)}`}
                    checked={isSelected}
                    onCheckedChange={() => toggle(t.id)}
                    className={cn(
                      !selecting &&
                        "opacity-0 group-focus-within:opacity-100 group-[:hover]:opacity-100 [@media(pointer:coarse)]:opacity-100"
                    )}
                  />
                </td>
                <td className="pr-2 text-[13px] text-muted-foreground tabular-nums">
                  <time
                    dateTime={t.date}
                    title={formatDate(t.date)}
                    className={first ? "block truncate" : "sr-only"}
                  >
                    {formatDayHeading(t.date)}
                  </time>
                </td>
                <td className="pr-4">
                  <button
                    type="button"
                    className="block w-full rounded-sm text-left font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onOpen(t)}
                  >
                    <TruncatedText
                      className={cn(
                        t.transferId && !t.categoryId && "text-muted-foreground"
                      )}
                    >
                      {name}
                      <span className="text-[13px] text-muted-foreground">
                        {pending && " · pending"}
                        {t.notes && ` · ${t.notes}`}
                        {showAccount && (
                          <span className="@3xl:hidden">
                            {" "}
                            · {t.accountName}
                          </span>
                        )}
                      </span>
                    </TruncatedText>
                  </button>
                </td>
                <td className="pr-2">
                  <CategoryCell
                    t={t}
                    accounts={accounts}
                    disabled={selecting}
                    onPick={(id) => onCategorise(t, id)}
                  />
                </td>
                {showAccount && (
                  <td className="hidden text-muted-foreground @3xl:table-cell">
                    <TruncatedText>{t.accountName}</TruncatedText>
                  </td>
                )}
                <td className="text-right">
                  {currency && (
                    <Money
                      cents={t.amount}
                      currency={currency}
                      symbol={currency !== columnCurrency}
                      signed
                      className={cn(
                        "font-medium",
                        pending && "text-muted-foreground"
                      )}
                    />
                  )}
                </td>
                {showBalance && (
                  <td className="text-right">
                    {t.balance !== undefined && currency && (
                      <Money
                        cents={t.balance}
                        currency={currency}
                        symbol={currency !== columnCurrency}
                        className="text-muted-foreground"
                      />
                    )}
                  </td>
                )}
                <td className="text-right">
                  {!selecting && (
                    <RowMenu
                      onEdit={() => onOpen(t)}
                      onDelete={() => onDelete(t)}
                    />
                  )}
                </td>
              </tr>
            )
          })}
          {after > 0 && <tr style={{ height: after }} />}
        </tbody>
      </table>
    </div>
  )
}

function RowMenu({
  onEdit,
  onDelete,
}: {
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="More"
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
        >
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuItem onSelect={onEdit}>Edit details</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * With exactly two rows selected, whether they can be linked as one transfer:
 * the pair, or why not. Undefined for any other number of rows.
 */
function linkable(
  picked: Transaction[],
  accounts: Map<number, Account>
): { pair: [number, number] } | { why: string } | undefined {
  if (picked.length !== 2) return undefined
  const [a, b] = picked
  const problem = linkProblem(
    a,
    b,
    (id) => accounts.get(id)?.currency ?? "",
    (amount, currency) => formatMoney(amount, currency),
    () => "one of them"
  )
  return problem
    ? { why: problem.charAt(0).toUpperCase() + problem.slice(1) }
    : { pair: [a.id, b.id] }
}

function BulkBar({
  count,
  link,
  onLink,
  onCategorise,
  onDelete,
  onClear,
  canCategorise,
  disabled,
}: {
  count: number
  link: ReturnType<typeof linkable>
  onLink: () => void
  onCategorise: (categoryId: number) => void
  onDelete: () => void
  onClear: () => void
  canCategorise: boolean
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"],[role="alertdialog"]')
      )
        onClear()
    }
    window.addEventListener("keydown", escape)
    return () => window.removeEventListener("keydown", escape)
  }, [onClear])
  return (
    <div
      role="toolbar"
      aria-label="Selected transactions"
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-1/2 z-40 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-lg md:bottom-6"
    >
      <span className="px-2 tabular-nums" aria-live="polite">
        {count} selected
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button disabled={disabled} variant="ghost">
            Categorise
          </Button>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          className="max-h-(--radix-popover-content-available-height) w-72 p-0"
        >
          {canCategorise ? (
            <CategoryList
              reviewing
              value={null}
              onSelect={(choice) => {
                if (choice.type !== "category") return
                setOpen(false)
                onCategorise(choice.id)
              }}
            />
          ) : (
            <p className="p-3 text-sm">
              Select only on-budget entries that take a category.
            </p>
          )}
        </PopoverContent>
      </Popover>
      {link &&
        ("pair" in link ? (
          <Button disabled={disabled} variant="ghost" onClick={onLink}>
            Link as transfer
          </Button>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="hidden md:inline-flex">
                <Button variant="ghost" disabled>
                  Link as transfer
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{link.why}</TooltipContent>
          </Tooltip>
        ))}
      <Button
        disabled={disabled}
        variant="ghost"
        className="text-negative"
        onClick={onDelete}
      >
        Delete
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Clear selection"
        onClick={onClear}
      >
        <XIcon />
      </Button>
    </div>
  )
}

/** The phone list: days under sticky headings, payee over category, amount at the right. */
function PhoneList({
  selecting,
  linkedId,
  rows,
  accounts,
  loadMore,
  onOpen,
  selected,
  toggle,
  onCategorise,
  showAccount,
  showBalance,
  dimCategorised,
}: RowProps & { selecting: boolean }) {
  const linkedRow = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    linkedRow.current?.scrollIntoView({ block: "center" })
  }, [linkedId, rows.length])
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && loadMore(),
      { rootMargin: "800px" }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [loadMore])

  const days: { date: string; rows: Transaction[] }[] = []
  for (const t of rows) {
    if (days.at(-1)?.date !== t.date) days.push({ date: t.date, rows: [] })
    days.at(-1)!.rows.push(t)
  }

  return (
    <div className="flex flex-col">
      {days.map((day) => (
        <section key={day.date}>
          <h3 className="sticky top-0 z-10 border-b border-rule bg-background py-2 text-kicker tabular-nums">
            {formatDayHeading(day.date)}
          </h3>
          {day.rows.map((t) => {
            const currency = accounts.get(t.accountId)?.currency
            const name = payeeText(t) || "No payee"
            return (
              <div
                key={t.id}
                ref={linkedId === t.id ? linkedRow : undefined}
                aria-current={linkedId === t.id ? "true" : undefined}
                className={cn(
                  "flex h-14 items-center gap-2 text-sm",
                  linkedId === t.id && "bg-selected",
                  selected.has(t.id) && "bg-selected",
                  dimCategorised &&
                    t.categoryId !== null &&
                    "text-muted-foreground"
                )}
              >
                {selecting && (
                  <Checkbox
                    checked={selected.has(t.id)}
                    onCheckedChange={() => toggle(t.id)}
                    aria-label={`Select ${name}`}
                    className="relative after:absolute after:-inset-2"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    className="block h-7 w-full truncate pt-1.5 text-left font-normal"
                    onClick={() => onOpen(t)}
                  >
                    {name}
                  </button>
                  <div className="flex h-7 min-w-0 items-center pb-1 text-[13px] text-muted-foreground [&>button]:h-7 [&>button]:text-[13px]">
                    {selecting ? (
                      <button
                        type="button"
                        className="w-full truncate text-left"
                        onClick={() => onOpen(t)}
                      >
                        {t.categoryName ??
                          (t.transferId
                            ? transferText(t)
                            : takesCategory(t, accounts)
                              ? "Uncategorised"
                              : "")}
                      </button>
                    ) : (
                      <CategoryCell
                        t={t}
                        accounts={accounts}
                        onPick={(id) => onCategorise(t, id)}
                      />
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className="flex h-full max-w-[50%] flex-col items-end justify-center gap-0.5 text-right"
                  onClick={() => onOpen(t)}
                >
                  {currency && (
                    <Money
                      cents={t.amount}
                      signed
                      currency={currency}
                      className="font-medium"
                    />
                  )}
                  <span className="max-w-full truncate text-[13px] text-muted-foreground">
                    {t.status === "pending" && "Pending · "}
                    {showAccount
                      ? t.accountName
                      : showBalance && t.balance !== undefined && currency
                        ? formatMoney(t.balance, currency)
                        : formatDate(t.date)}
                  </span>
                </button>
              </div>
            )
          })}
        </section>
      ))}
      <div ref={sentinel} />
    </div>
  )
}

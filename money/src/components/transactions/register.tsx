import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useVirtualizer } from "@tanstack/react-virtual"
import {
  ArrowLeftRightIcon,
  ArrowRightIcon,
  ChevronLeftIcon,
  MoreHorizontalIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { usePlaceMemory, usePlaceState } from "@/embedded/place"
import { AccountDot } from "@/components/account-dot"
import { CategoryList } from "@/components/category-picker"
import { Money } from "@/components/money"
import { Covering, useSplit } from "@/components/split"
import { EmptyState, SectionError } from "@/components/states"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Kbd } from "@/components/ui/kbd"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { queries } from "@/lib/api"
import { useCommand } from "@/lib/commands"
import {
  formatDate,
  formatDayHeading,
  formatMoney,
  formatQuantity,
} from "@/lib/format"
import { canManage } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { linkProblem } from "@/shared/transfers"
import { DeleteDialog } from "./delete-dialog"
import { DraftMark } from "@/components/detail"
import { useDrafts } from "./drafts"
import { EntryPane } from "./entry"
import { SearchField, TransactionFilters } from "./filters"
import { scopeAmount } from "./ledger"
import { payeeText, takesCategory, transferText } from "./parts"
import {
  transactionQueries,
  undoLast,
  useCategorise,
  useDeleteTransactions,
  useLinkTransfer,
} from "./queries"
import { Review } from "./review"
import { hasFilters, scopes, toFilter } from "./search"
import type { ReactNode } from "react"
import type { Account, NewTransaction, Transaction } from "@/shared/types"
import type { TransactionSearch } from "./search"

const DAY = 32
const NONE: number[] = []

/**
 * Every entry, or one account's, as Mail lays out a mailbox: a list with its
 * own scroll, and the open entry beside it, or over it where both don't fit.
 * The open entry is the selected row, so the keys walk the list as in Mail.
 */
export function Register({
  title,
  back,
  accountId,
  search,
  onSearch,
  onImport,
  balance,
  menu,
  lead,
  aside,
  covered = false,
  runningBalance = true,
}: {
  title: string
  /** The page this one belongs under. */
  back?: { label: string; to: string }
  /** Beside the title in place of the count: an account's balance. */
  balance?: ReactNode
  /** One account's register: no Account filter, and a running balance. */
  accountId?: number
  search: TransactionSearch
  /** `push`: a step of its own in the history, for Back. */
  onSearch: (next: TransactionSearch, push?: boolean) => void
  onImport?: () => void
  /** The page's own menu, given the list's items to hold; otherwise a plain one. */
  menu?: (items: ReactNode) => ReactNode
  /** What stands over the first entry where the list has the page to itself. */
  lead?: ReactNode
  /** What the page shows beside the list while no entry is open. */
  aside?: (covering: boolean) => ReactNode
  /** Where both don't fit: the aside is what shows, not the list. */
  covered?: boolean
  /** False for an account whose balance isn't the sum of its rows (an investment's). */
  runningBalance?: boolean
}) {
  const filter = toFilter(search, accountId)
  const filterKey = JSON.stringify(filter)
  const scopedTo = accountId ?? search.accountId
  const list = useInfiniteQuery({
    ...transactionQueries.list(filter),
    refetchOnWindowFocus: !search.uncategorized,
  })
  const accountList = useQuery(queries.accounts())
  const categories = useQuery(queries.categories())
  const uncategorised = useQuery(
    transactionQueries.uncategorized(scopedTo)
  ).data
  const accounts = useMemo(
    () => new Map((accountList.data ?? []).map((a) => [a.id, a])),
    [accountList.data]
  )
  const rows = useMemo(
    () => list.data?.pages.flatMap((page) => page.items) ?? [],
    [list.data]
  )
  const drafts = useDrafts()
  const { open } = search
  const filtered = hasFilters(search, accountId !== undefined)
  const openRow = rows.find((t) => t.id === open)
  // Opened from Find or a link, it may be older than what the list has read.
  const elsewhere = useQuery({
    ...transactionQueries.entry(typeof open === "number" ? open : 0),
    enabled: typeof open === "number" && !openRow,
  }).data

  // The list keeps its width with an entry open where both fit, as in Mail.
  const { frame, split, index } = useSplit()
  const beside = open !== undefined || !!aside
  const wide = split && !beside ? index : undefined
  // the overview beside the list says an account's balance large
  const told = split && open === undefined && !!aside
  const covers = !split && (open !== undefined || (!!aside && covered))

  const [picks, setPicks] = usePlaceState<{ key: string; ids: number[] }>(
    "picked",
    { key: "", ids: NONE }
  )
  const pickedIds = picks.key === filterKey ? picks.ids : NONE
  const picked = rows.filter((t) => pickedIds.includes(t.id))
  const [selectMode, setSelectMode] = useState(false)
  const selecting = picked.length > 0 || selectMode
  const pick = (ids: number[]) => setPicks({ key: filterKey, ids })
  const clear = () => {
    pick(NONE)
    setSelectMode(false)
  }
  const from = useRef<number | null>(null)
  const toggle = (t: Transaction, range = false) => {
    const start = rows.findIndex((r) => r.id === from.current)
    const end = rows.indexOf(t)
    const on = !pickedIds.includes(t.id)
    const ids =
      range && start >= 0
        ? rows
            .slice(Math.min(start, end), Math.max(start, end) + 1)
            .map((r) => r.id)
        : [t.id]
    from.current = t.id
    pick(
      range || on
        ? [...new Set([...pickedIds, ...ids])]
        : pickedIds.filter((id) => id !== t.id)
    )
  }

  const { categorise, isPending: filing } = useCategorise()
  const remove = useDeleteTransactions()
  const link = useLinkTransfer()
  const busy = filing || remove.isPending || link.isPending
  const [queue, setQueue] = useState<Transaction[] | null>(null)
  const [deleting, setDeleting] = useState<Transaction[] | null>(null)
  const [filing_, setFiling] = useState<Filing | null>(null)
  const file = (targets: Transaction[], categoryId: number) => {
    // Reviewed rows stay where they are, dimmed, until the filter changes.
    categorise(targets, categoryId, !!search.uncategorized && !search.scope)
    if (picked.length) clear()
  }

  const memory = usePlaceMemory()
  const scroller = useRef<HTMLDivElement>(null)
  const show = (id: number | "new") => {
    if (id === open) return
    if (id !== "new") memory.set("entry", id)
    // Walking the list is one step, so Back returns to the list.
    onSearch({ ...search, open: id }, open === undefined)
  }
  const close = () => {
    if (open === undefined) return
    onSearch({ ...search, open: undefined })
    requestAnimationFrame(() =>
      scroller.current
        ?.querySelector<HTMLElement>(`[data-entry="${open}"]`)
        ?.focus({ preventScroll: true })
    )
  }
  const change = useCallback(
    (term: string) => onSearch({ ...search, search: term || undefined }),
    [onSearch, search]
  )
  const add = () => show("new")
  const askDelete = (targets: Transaction[]) =>
    targets.length && setDeleting(targets)
  const deleteAll = (
    targets: Transaction[],
    again: NewTransaction[] | null,
    legs?: Transaction[]
  ) => {
    const gone = new Set(targets.map((t) => t.id))
    remove.mutate({ rows: targets, legs, again })
    if (typeof open === "number" && gone.has(open)) {
      const at = rows.findIndex((t) => t.id === open)
      const next =
        rows.slice(at + 1).find((t) => !gone.has(t.id)) ??
        rows
          .slice(0, Math.max(0, at))
          .reverse()
          .find((t) => !gone.has(t.id))
      if (next && split) show(next.id)
      else close()
    }
    clear()
  }

  useCommand("new-transaction", add)
  useCommand("import-csv", () => onImport?.())
  const step = (by: 1 | -1) => {
    const last = open ?? memory.get<number>("entry")
    const at = rows.findIndex((t) => t.id === last)
    const next = at < 0 ? rows[0] : rows[at + by]
    if (next) show(next.id)
  }
  const keys = useRef<(e: KeyboardEvent) => void>(undefined)
  keys.current = (e) => {
    const target = e.target as HTMLElement
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
    if (
      target.closest?.(
        "[role=dialog],[role=alertdialog],[role=menu],[role=listbox]"
      ) ||
      document.querySelector(
        "[role=dialog][data-state=open],[role=alertdialog][data-state=open]"
      )
    )
      return
    const typing = !!target.closest?.("input,textarea,select,[contenteditable]")
    if (e.key === "Escape") {
      if (typing) {
        // out of the field; what was typed stays
        target.closest<HTMLElement>("section[tabindex]")?.focus()
        if (document.activeElement === target) target.blur()
      } else if (selecting) clear()
      else if (open !== undefined) close()
      else return
      return e.preventDefault()
    }
    if (typing) return
    const here = openRow
    const act: Record<string, (() => void) | undefined> = {
      j: () => step(1),
      ArrowDown: () => step(1),
      k: () => step(-1),
      ArrowUp: () => step(-1),
      n: add,
      z: () => void undoLast(),
      x: () => {
        const row =
          here ??
          rows.find(
            (t) =>
              document.activeElement?.getAttribute("data-entry") ===
              String(t.id)
          )
        if (row) toggle(row)
      },
      e:
        open === undefined
          ? undefined
          : () => {
              const memo = document.getElementById(
                "t-notes"
              ) as HTMLTextAreaElement | null
              memo?.focus()
              memo?.setSelectionRange(memo.value.length, memo.value.length)
            },
      l: picked.length
        ? () => document.getElementById("t-file-picked")?.click()
        : open === undefined
          ? undefined
          : () => document.getElementById("t-category")?.click(),
      "#": () => askDelete(picked.length ? picked : here ? [here] : []),
    }
    const run = act[e.key]
    if (!run) return
    e.preventDefault()
    run()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current?.(e)
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  // Kept, dimmed rows have left the server's set: the first page still
  // counts the queue as it was.
  const summary = search.uncategorized
    ? list.data?.pages[0]
    : list.data?.pages.at(-1)
  const count = summary?.total ?? 0
  const sums = summary?.sums ?? []
  const pending = search.uncategorized
    ? rows.filter((t) => t.categoryId === null && takesCategory(t, accounts))
    : NONE_PENDING
  const showBalance =
    scopedTo !== undefined &&
    runningBalance &&
    (accountId !== undefined || accounts.get(scopedTo)?.type !== "investment")
  const problem = [list, accountList, categories].find((q) => q.isError)
  const ready = list.data && categories.data && accountList.data

  let body: ReactNode = null
  if (problem && !ready)
    body = (
      <SectionError
        message="Couldn’t load transactions."
        onRetry={() => void problem.refetch()}
        retrying={problem.isFetching}
      />
    )
  else if (!ready) body = <ListSkeleton />
  else if (!rows.length)
    body = filtered ? (
      <EmptyState
        title={
          search.uncategorized
            ? "Nothing to categorise here"
            : "Nothing matches"
        }
      >
        <Button variant="outline" onClick={() => onSearch({ open })}>
          Clear filters
        </Button>
      </EmptyState>
    ) : (
      <EmptyState title="No transactions yet">
        {accounts.size > 0 && <Button onClick={add}>Add one</Button>}
        {accounts.size > 0 && onImport && (
          <Button variant="outline" onClick={onImport}>
            Import CSV
          </Button>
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

  const listItems = (
    <>
      <DropdownMenuItem onSelect={() => setSelectMode(true)}>
        Select entries
      </DropdownMenuItem>
      {rows.length > 0 && (
        <DropdownMenuItem onSelect={() => pick(rows.map((t) => t.id))}>
          Select {rows.length < count ? "the first " : "all "}
          {formatQuantity(rows.length)}
        </DropdownMenuItem>
      )}
      {onImport && !menu && (
        <DropdownMenuItem onSelect={onImport}>Import CSV</DropdownMenuItem>
      )}
    </>
  )
  const parked = drafts.get("new")
  const pane =
    open === undefined ? (
      aside?.(!split)
    ) : (
      <EntryPane
        id={open}
        row={openRow}
        defaultAccountId={scopedTo}
        onClose={close}
        onSaved={(id) => onSearch({ ...search, open: id })}
        onDelete={(t) => askDelete([t])}
      />
    )
  return (
    <div ref={frame} className="relative min-h-0 flex-1">
      <div className="absolute inset-0 flex">
        <div
          inert={covers}
          aria-label="Entries"
          role="region"
          style={beside && split ? { width: index } : undefined}
          className={cn(
            "@container flex min-w-0 flex-col",
            beside && split ? "shrink-0 border-r" : "w-full",
            covers && "invisible"
          )}
        >
          <div
            className="shrink-0"
            style={split ? { maxWidth: index - 1 } : undefined}
          >
            <header className="flex h-14 items-center gap-2 pr-3 pl-5">
              {back && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="-mr-1 -ml-2.5 max-md:size-10"
                  asChild
                >
                  <Link to={back.to} aria-label={back.label} title={back.label}>
                    <ChevronLeftIcon />
                  </Link>
                </Button>
              )}
              <h1 className="truncate text-headline">{title}</h1>
              <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
                {balance ? (
                  // under the search where the name needs the room
                  <span className="hidden @[400px]:inline">
                    {(open !== undefined || !split) && <>Balance {balance}</>}
                  </span>
                ) : (
                  ready && formatQuantity(count)
                )}
              </span>
              <span className="flex-1" />
              {menu ? menu(listItems) : <ListMenu>{listItems}</ListMenu>}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="outline"
                    className="max-md:h-9"
                    aria-label="New entry"
                    onClick={add}
                  >
                    <PlusIcon />
                    <span className="hidden @[380px]:inline">New</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  New entry <Kbd>N</Kbd>
                </TooltipContent>
              </Tooltip>
            </header>
            <SearchField
              value={search.search ?? ""}
              onChange={change}
              onEnter={() => rows[0] && show(rows[0].id)}
              beforeFocus={() => !split && close()}
            />
            <div className="px-3 pb-2">
              <TransactionFilters
                search={search}
                onChange={onSearch}
                accountId={accountId}
              />
            </div>
          </div>
          <Entries
            key={accountId}
            scroller={scroller}
            filterKey={filterKey}
            rows={body ? NONE_PENDING : rows}
            waiting={list.isPlaceholderData}
            touch={!split}
            wide={wide}
            accounts={accounts}
            showAccount={scopedTo === undefined}
            showBalance={showBalance}
            dimCategorised={!!search.uncategorized}
            open={open}
            openEntry={openRow ?? elsewhere}
            selecting={selecting}
            picked={pickedIds}
            drafts={drafts}
            onOpen={(t) => show(t.id)}
            onToggle={toggle}
            onFile={(t, at) => setFiling({ t, at })}
            onEnd={() => {
              if (
                list.hasNextPage &&
                !list.isFetching &&
                !list.isError &&
                !busy &&
                !queue
              )
                void list.fetchNextPage()
            }}
            lead={
              <>
                {!split && lead}
                {ready && (
                  <div
                    className="flex min-h-9 flex-wrap content-center items-center justify-between gap-x-3 px-5 text-[12px] leading-5 text-muted-foreground tabular-nums"
                    style={{ maxWidth: wide && wide - 1 }}
                  >
                    {search.uncategorized ? (
                      pending.length > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setQueue(pending)}
                        >
                          Review {formatQuantity(pending.length)}
                          <ArrowRightIcon />
                        </Button>
                      )
                    ) : uncategorised ? (
                      <button
                        type="button"
                        className="rounded-sm font-medium text-warning outline-none hover:underline focus-visible:ring-2 focus-visible:ring-brand"
                        onClick={() =>
                          onSearch({
                            open,
                            accountId: search.accountId,
                            uncategorized: true,
                          })
                        }
                      >
                        {formatQuantity(uncategorised)} uncategorised
                      </button>
                    ) : null}
                    {balance && !filtered && !told && (
                      <span className="@[400px]:hidden">Balance {balance}</span>
                    )}
                    {accountId !== undefined && (
                      <span>
                        {formatQuantity(count)}{" "}
                        {count === 1 ? "entry" : "entries"}
                      </span>
                    )}
                    {/* With no filter, an account's net is its balance again. */}
                    {sums.length > 0 &&
                      (accountId === undefined ||
                        filtered ||
                        !runningBalance) && (
                        <span className="flex flex-wrap gap-x-2">
                          {search.scope ? scopes[search.scope] : "Net"}
                          {sums.map((s) => (
                            <Money
                              key={s.currency}
                              cents={
                                search.scope
                                  ? scopeAmount(search.scope, s.amount)
                                  : s.amount
                              }
                              currency={s.currency}
                              signed={!search.scope}
                              className="font-medium text-foreground"
                            />
                          ))}
                        </span>
                      )}
                  </div>
                )}
                {parked && open !== "new" && (
                  <button
                    type="button"
                    className="mx-2 flex h-11 w-[calc(100%-1rem)] items-center gap-2 rounded-md pr-3 pl-6 text-left text-[13px] outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset"
                    onClick={add}
                  >
                    <span className="min-w-0 truncate text-[14px] font-medium">
                      {parked.values.payee?.name ?? "New entry"}
                    </span>
                    <DraftMark />
                    {!!parked.values.amount && (
                      <Money
                        cents={parked.values.amount}
                        currency={
                          accounts.get(parked.values.accountId ?? 0)
                            ?.currency ?? "EUR"
                        }
                        signed
                        className="ml-auto font-medium"
                      />
                    )}
                  </button>
                )}
                {body}
              </>
            }
            tail={
              list.isError && rows.length > 0 ? (
                <SectionError
                  message="Couldn’t refresh the list."
                  onRetry={() => void list.refetch()}
                  retrying={list.isFetching}
                />
              ) : null
            }
          />
          {selecting && (
            <PickedBar
              picked={picked}
              accounts={accounts}
              busy={busy}
              onFile={(at) => setFiling({ at })}
              onLink={() =>
                link.mutate([picked[0], picked[1]], { onSuccess: clear })
              }
              onDelete={() => askDelete(picked)}
              onClear={clear}
            />
          )}
        </div>
        {split
          ? pane
          : covers && (
              <div className="absolute inset-0 flex">
                <Covering.Provider value>{pane}</Covering.Provider>
              </div>
            )}
      </div>
      <Popover
        open={!!filing_}
        onOpenChange={(next) => !next && setFiling(null)}
      >
        <PopoverAnchor
          virtualRef={{
            current: {
              getBoundingClientRect: () => filing_?.at ?? new DOMRect(),
            },
          }}
        />
        <PopoverContent
          align="start"
          className="max-h-(--radix-popover-content-available-height) w-72 p-0"
        >
          {filing_ && (
            <CategoryList
              reviewing={!filing_.t}
              value={
                filing_.t?.categoryId
                  ? { type: "category", id: filing_.t.categoryId }
                  : null
              }
              onSelect={(choice) => {
                setFiling(null)
                if (choice.type === "category")
                  file(filing_.t ? [filing_.t] : picked, choice.id)
              }}
            />
          )}
        </PopoverContent>
      </Popover>
      {deleting && (
        <DeleteDialog
          rows={deleting}
          onCancel={() => setDeleting(null)}
          onDelete={(again, legs) => {
            setDeleting(null)
            deleteAll(deleting, again, legs)
          }}
        />
      )}
      {queue && (
        <Review
          queue={queue}
          accounts={accounts}
          onClose={() => {
            setQueue(null)
            if (search.scope) void list.refetch()
          }}
        />
      )}
    </div>
  )
}

const NONE_PENDING: Transaction[] = []

function ListMenu({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="max-md:size-10"
          aria-label="More"
        >
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Where a category is being picked: for one row, or for all that are picked. */
type Filing = { t?: Transaction; at: DOMRect }

type Item = { day: string } | { t: Transaction }

/** The entries under their days, drawing only those near the screen. */
function Entries({
  scroller,
  filterKey,
  rows,
  waiting,
  touch,
  lead,
  tail,
  open,
  openEntry,
  onEnd,
  ...row
}: {
  scroller: React.RefObject<HTMLDivElement | null>
  filterKey: string
  rows: Transaction[]
  /** These rows answer the filters before; the next ones are on their way. */
  waiting: boolean
  touch: boolean
  lead: ReactNode
  tail: ReactNode
  open?: number | "new"
  openEntry?: Transaction
  onEnd: () => void
} & RowOptions) {
  const memory = usePlaceMemory()
  const items = useMemo(() => {
    const out: Item[] = []
    let day = ""
    for (const t of rows) {
      if (t.date !== day) out.push({ day: (day = t.date) })
      out.push({ t })
    }
    return out
  }, [rows])
  const height = touch ? 56 : 44
  const top = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState(0)
  useLayoutEffect(() => {
    const el = top.current!
    const measure = () => el.offsetHeight && setOffset(el.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => ("day" in items[i] ? DAY : height),
    getItemKey: (i) => {
      const item = items[i]
      return "day" in item ? item.day : item.t.id
    },
    scrollMargin: offset,
    overscan: 12,
  })
  useLayoutEffect(() => virtualizer.measure(), [virtualizer, height, items])

  // Coming back finds the list where it was left; other filters start at the top.
  const restored = useRef<string>(undefined)
  useLayoutEffect(() => {
    if (!items.length || !offset || waiting || restored.current === filterKey)
      return
    restored.current = filterKey
    const kept = memory.get<{ key: string; top: number }>("scroll")
    if (kept?.key === filterKey) scroller.current!.scrollTop = kept.top
    else scroller.current!.scrollTop = 0
  }, [items.length, offset, waiting, filterKey, memory, scroller])
  const at = items.findIndex((i) => "t" in i && i.t.id === open)
  useLayoutEffect(() => {
    if (at >= 0 && offset) virtualizer.scrollToIndex(at, { align: "auto" })
    // only when another entry opens, never as rows load around it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, !!offset, virtualizer])

  const shown = virtualizer.getVirtualItems()
  const last = shown.at(-1)?.index ?? 0
  useEffect(() => {
    if (items.length && last >= items.length - 40) onEnd()
  }, [last, items.length, onEnd])

  const place = at >= 0 ? virtualizer.measurementsCache[at] : undefined
  const from = virtualizer.scrollOffset ?? 0
  const inView =
    !!place &&
    place.end > from &&
    place.start < from + (virtualizer.scrollRect?.height ?? 0)

  return (
    <>
      <div
        ref={scroller}
        className="scroll-thin relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(e) => {
          if (restored.current === filterKey)
            memory.set("scroll", {
              key: filterKey,
              top: e.currentTarget.scrollTop,
            })
        }}
      >
        <div ref={top} className="flow-root">
          {lead}
        </div>
        <div
          role="list"
          aria-busy={waiting}
          className={cn("relative transition-opacity", waiting && "opacity-60")}
          style={{ height: virtualizer.getTotalSize() }}
        >
          {shown.map((v) => {
            const item = items[v.index]
            return (
              <div
                key={v.key}
                role={"day" in item ? "presentation" : "listitem"}
                className="absolute inset-x-0 top-0"
                style={{
                  height: v.size,
                  transform: `translateY(${v.start - offset}px)`,
                }}
              >
                {"day" in item ? (
                  <h2 className="flex h-full items-end pb-1.5 pl-8 text-[12px] font-medium text-muted-foreground">
                    {formatDayHeading(item.day)}
                  </h2>
                ) : (
                  <Row t={item.t} current={item.t.id === open} {...row} />
                )}
              </div>
            )
          })}
        </div>
        {tail}
      </div>
      {openEntry && openEntry.id === open && offset > 0 && !inView && (
        <OpenElsewhere
          t={openEntry}
          draft={row.drafts.has(openEntry.id)}
          currency={row.accounts.get(openEntry.accountId)?.currency}
          onShow={
            at >= 0
              ? () => virtualizer.scrollToIndex(at, { align: "center" })
              : undefined
          }
        />
      )}
    </>
  )
}

/**
 * The open entry, at the list's foot while its own row is out of sight: the
 * list stays where it was, and no row that merely looks like it is marked.
 */
function OpenElsewhere({
  t,
  draft,
  currency,
  onShow,
}: {
  t: Transaction
  draft: boolean
  currency?: string
  /** Scrolls to its row, when the list has it. */
  onShow?: () => void
}) {
  const Box = onShow ? "button" : "div"
  return (
    <div className="shrink-0 border-t py-1.5">
      <Box
        {...(onShow && { type: "button" as const, onClick: onShow })}
        title={onShow && "Show in the list"}
        className="mx-2 flex h-11 w-[calc(100%-1rem)] flex-col justify-center rounded-md bg-selected pr-3 pl-6 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset"
      >
        <span className="flex items-baseline gap-2.5 leading-5">
          <span className="min-w-0 flex-1 truncate text-[14px] font-[525]">
            {payeeText(t) || "No payee"}
          </span>
          {currency && (
            <Money
              cents={t.amount}
              currency={currency}
              signed
              className="text-[13px] font-medium"
            />
          )}
        </span>
        <span className="flex gap-2.5 text-[12px] leading-[18px] text-muted-foreground">
          <span className="flex-1">{draft ? <DraftMark /> : "Open entry"}</span>
          {formatDayHeading(t.date)}
        </span>
      </Box>
    </div>
  )
}

type RowOptions = {
  /** With the page to itself: how much of a row its payee and amount take. */
  wide?: number
  accounts: Map<number, Account>
  showAccount: boolean
  showBalance: boolean
  /** In a review of what has no category, those just given one step back. */
  dimCategorised: boolean
  selecting: boolean
  picked: number[]
  drafts: ReadonlyMap<number | "new", unknown>
  onOpen: (t: Transaction) => void
  onToggle: (t: Transaction, range: boolean) => void
  onFile: (t: Transaction, at: DOMRect) => void
}

/** One entry: whose it is and how much first, then what for and from where. */
function Row({
  t,
  current,
  wide,
  accounts,
  showAccount,
  showBalance,
  dimCategorised,
  selecting,
  picked,
  drafts,
  onOpen,
  onToggle,
  onFile,
}: { t: Transaction; current: boolean } & RowOptions) {
  const currency = accounts.get(t.accountId)?.currency
  const name = payeeText(t) || "No payee"
  const isPicked = picked.includes(t.id)
  const files = takesCategory(t, accounts) && !(t.transferId && !t.categoryId)
  const category =
    t.categoryName ?? transferText(t) ?? (files ? "Uncategorised" : null)
  const missing = files && !t.categoryId
  const amount = currency ? (
    <Money
      cents={t.amount}
      currency={currency}
      signed
      className={cn(
        "text-[13px] font-medium",
        t.status === "pending" && "text-muted-foreground"
      )}
    />
  ) : null
  const balance =
    showBalance && t.balance !== undefined && currency ? (
      <Money
        cents={t.balance}
        currency={currency}
        className="text-[12px] text-muted-foreground"
      />
    ) : null
  const account = showAccount && (
    <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
      <AccountDot id={t.accountId} />
      <span className="truncate">{t.accountName}</span>
    </span>
  )
  const what = category && (
    <CategoryText
      name={category}
      missing={missing}
      label={`Category for ${name}: ${category}`}
      // In two lines only what's missing is a target of its own; the rest of
      // the row opens the entry, where the category is one click away.
      onPick={
        files && !selecting && (wide || missing)
          ? (at) => onFile(t, at)
          : undefined
      }
    />
  )
  const draft = drafts.has(t.id) && <DraftMark />
  // The bank's own words where the person has written none and they say more.
  const about =
    t.notes || (t.importedPayee !== name ? t.importedPayee : undefined)
  const pending = t.status === "pending" && (
    <span className="shrink-0 text-[12px] text-muted-foreground">Pending</span>
  )
  return (
    <div
      className={cn(
        "group/row relative mx-2 h-full rounded-md pr-3 pl-6",
        current || isPicked ? "bg-selected" : "hover:bg-accent/60",
        dimCategorised && t.categoryId !== null && "opacity-55"
      )}
    >
      <button
        type="button"
        data-entry={t.id}
        aria-current={current || undefined}
        aria-pressed={selecting ? isPicked : undefined}
        aria-label={[
          name,
          currency && formatMoney(t.amount, currency, { signed: true }),
          category,
          t.notes,
          formatDate(t.date),
          t.accountName,
        ]
          .filter(Boolean)
          .join(", ")}
        className="absolute inset-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset"
        onClick={(e) => {
          if (selecting || e.metaKey || e.ctrlKey || e.shiftKey)
            onToggle(t, e.shiftKey)
          else onOpen(t)
        }}
      />
      <Checkbox
        aria-label={`Select ${name}, ${formatDate(t.date)}`}
        checked={isPicked}
        onClick={(e) => {
          e.preventDefault()
          onToggle(t, e.shiftKey)
        }}
        className={cn(
          "absolute top-1/2 left-1 size-3.5 -translate-y-1/2 [&_svg]:size-3!",
          !selecting &&
            "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden"
        )}
      />
      {wide ? (
        // Payee and amount stand where they do with an entry open beside the
        // list, so neither moves; what would be under them has the rest.
        <div className="pointer-events-none relative flex h-full items-center gap-10">
          <span
            className="flex shrink-0 items-baseline gap-2.5"
            style={{ width: wide - 53 }}
          >
            <span className="min-w-0 truncate text-[14px] font-[525]">
              {name}
            </span>
            {draft}
            <span className="flex-1" />
            {pending}
            {amount}
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-4">
            <span className="w-44 min-w-0 text-[13px]">{what}</span>
            {showAccount && <span className="flex w-40">{account}</span>}
            {showBalance && <span className="w-28 text-right">{balance}</span>}
            <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
              {about}
            </span>
          </span>
        </div>
      ) : (
        <div className="pointer-events-none relative flex h-full flex-col justify-center">
          <span className="flex items-baseline gap-2.5 leading-5">
            <span className="min-w-0 flex-1 truncate text-[14px] font-[525]">
              {name}
            </span>
            {amount}
          </span>
          <span className="flex items-center gap-2.5 text-[12px] leading-[18px] text-muted-foreground">
            <span className="flex min-w-0 flex-1 items-center gap-2">
              {draft}
              {what}
              {t.notes && (
                <span className="min-w-0 flex-1 truncate">{t.notes}</span>
              )}
            </span>
            {pending}
            {showAccount ? (
              <span className="flex max-w-[38%]">{account}</span>
            ) : (
              balance
            )}
          </span>
        </div>
      )}
    </div>
  )
}

function CategoryText({
  name,
  missing,
  label,
  onPick,
}: {
  name: string
  missing: boolean
  label: string
  onPick?: (at: DOMRect) => void
}) {
  const look = cn(
    "max-w-full min-w-0 shrink truncate",
    missing ? "font-medium text-warning" : "text-foreground/80"
  )
  if (!onPick) return <span className={look}>{name}</span>
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="dialog"
      className={cn(
        look,
        "pointer-events-auto -mx-1.5 rounded-sm px-1.5 text-left outline-none hover:bg-foreground/8 focus-visible:ring-2 focus-visible:ring-brand",
        "relative"
      )}
      onClick={(e) => onPick(e.currentTarget.getBoundingClientRect())}
    >
      {name}
    </button>
  )
}

/**
 * With exactly two rows picked, why they can't be linked as one transfer;
 * null when they can, undefined for any other number of rows.
 */
function whyNotLink(picked: Transaction[], accounts: Map<number, Account>) {
  if (picked.length !== 2) return undefined
  const problem = linkProblem(
    picked[0],
    picked[1],
    (id) => accounts.get(id)?.currency ?? "",
    (amount, currency) => formatMoney(amount, currency),
    () => "one of them"
  )
  return problem ? problem.charAt(0).toUpperCase() + problem.slice(1) : null
}

function PickedBar({
  picked,
  accounts,
  busy,
  onFile,
  onLink,
  onDelete,
  onClear,
}: {
  picked: Transaction[]
  accounts: Map<number, Account>
  busy: boolean
  onFile: (at: DOMRect) => void
  onLink: () => void
  onDelete: () => void
  onClear: () => void
}) {
  const files =
    picked.length > 0 && picked.every((t) => takesCategory(t, accounts))
  const why = whyNotLink(picked, accounts)
  return (
    <div
      role="toolbar"
      aria-label="Picked entries"
      className="flex h-12 shrink-0 items-center gap-0.5 border-t pr-2 pl-5 text-[13px]"
    >
      <span
        className="flex-1 truncate font-medium tabular-nums"
        aria-live="polite"
      >
        {picked.length
          ? `${formatQuantity(picked.length)} selected`
          : "Select entries"}
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={picked.length && !files ? 0 : undefined}>
            <Button
              id="t-file-picked"
              size="sm"
              variant="ghost"
              disabled={busy || !files}
              onClick={(e) => onFile(e.currentTarget.getBoundingClientRect())}
            >
              Categorise
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>
          {files || !picked.length ? (
            <>
              Categorise <Kbd>L</Kbd>
            </>
          ) : (
            "Some of these don’t take a category"
          )}
        </TooltipContent>
      </Tooltip>
      {why !== undefined && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={why ? 0 : undefined}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Link as a transfer"
                disabled={busy || why !== null}
                onClick={onLink}
              >
                <ArrowLeftRightIcon />
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{why ?? "Link as a transfer"}</TooltipContent>
        </Tooltip>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Delete"
            disabled={busy || !picked.length}
            onClick={onDelete}
          >
            <Trash2Icon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          Delete <Kbd>#</Kbd>
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Clear selection"
            onClick={onClear}
          >
            <XIcon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          Clear <Kbd>Esc</Kbd>
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

function ListSkeleton() {
  return (
    <div aria-hidden className="flex flex-col pt-8">
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="flex h-11 items-center gap-6 pr-5 pl-8">
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton
              className="h-3"
              style={{ width: `${28 + ((i * 7) % 24)}%` }}
            />
            <Skeleton
              className="h-2.5"
              style={{ width: `${18 + ((i * 11) % 20)}%` }}
            />
          </div>
          <Skeleton className="h-3 w-14" />
        </div>
      ))}
    </div>
  )
}

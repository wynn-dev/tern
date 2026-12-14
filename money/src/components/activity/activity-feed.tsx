import { useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowRightIcon, ChevronRightIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { queries } from "@/lib/api"
import {
  formatDate,
  formatDateTime,
  formatDayHeading,
  formatDayTime,
  formatMonth,
  formatRelative,
  formatTime,
  localiseAmounts,
  today,
} from "@/lib/format"
import { Money } from "@/components/money"
import { SourceLabel, sourceName, sourceRole } from "@/components/source-label"
import { EmptyState, SectionError } from "@/components/states"
import { payeeText, transferText } from "@/components/transactions/parts"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Skeleton } from "@/components/ui/skeleton"
import {
  budgetMonths,
  capitalise,
  foldRuns,
  headline,
  rowEvidence,
  runSummary,
} from "./describe"
import { LIVE, activityQueries, toActivityFilter } from "./queries"
import type { RowEvidence } from "./describe"
import type { ActivitySearch } from "./queries"
import type { ActivityEntry, HistoryLine } from "@/shared/activity"
import type { Transaction } from "@/shared/types"

/**
 * The latest Activity entries, newest first, as on Home: who changed what,
 * each a link to its entry in Activity. Refetches every 30 s and on focus so
 * agents' changes appear. No heading or "View all": the host adds those.
 */
export function ActivityFeed({
  limit = 8,
  compact = false,
}: {
  limit?: number
  /** For a narrow column: the time under the line rather than beside it. */
  compact?: boolean
}) {
  const feed = useQuery({ ...activityQueries.recent(limit), ...LIVE })
  if (!feed.data) {
    return feed.isError ? (
      <SectionError
        onRetry={() => void feed.refetch()}
        retrying={feed.isFetching}
      />
    ) : (
      <FeedSkeleton rows={Math.min(limit, 8)} />
    )
  }
  if (!feed.data.items.length)
    return <EmptyState title="No changes yet" className="py-8" />
  return (
    <div className="flex flex-col">
      {feed.data.items.map((entry) => (
        <FeedRow key={entry.id} entry={entry} compact={compact} />
      ))}
    </div>
  )
}

/** A Home line: "Claude Desktop categorised 3 transactions", linking to its entry. */
function FeedRow({
  entry,
  compact,
}: {
  entry: ActivityEntry
  compact: boolean
}) {
  return (
    <Link
      to="/activity"
      search={{ entry: entry.id }}
      className={cn(
        "-mx-2 flex rounded-md px-2 py-2 text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50",
        compact ? "flex-col gap-0.5" : "min-h-11 items-baseline gap-4"
      )}
    >
      <span
        className={cn("min-w-0", compact ? "line-clamp-2" : "flex-1 truncate")}
      >
        <SourceLabel actor={entry.actor} /> {readable(entry.summary)}
      </span>
      <span
        className="shrink-0 text-xs text-muted-foreground tabular-nums"
        title={formatDateTime(entry.at)}
      >
        {formatRelative(entry.at)}
      </span>
    </Link>
  )
}

/**
 * /activity's list: every entry under day headings, loading more as it
 * scrolls. Runs of small entries one source made minutes apart fold into one
 * line that opens to them.
 */
export function ActivityLog({
  search,
  onClear,
}: {
  search: ActivitySearch
  onClear: () => void
}) {
  const filtered = Object.values(search).some((v) => v !== undefined)
  const log = useInfiniteQuery({
    ...activityQueries.entries(toActivityFilter(search)),
    ...LIVE,
  })
  const sentinel = useRef<HTMLDivElement>(null)
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = log
  useEffect(() => {
    const el = sentinel.current
    if (!el || !hasNextPage) return
    const observer = new IntersectionObserver(
      ([hit]) => {
        if (hit.isIntersecting && !isFetchingNextPage) void fetchNextPage()
      },
      { rootMargin: "600px" }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  const days = useMemo(() => {
    const entries = log.data?.pages.flatMap((p) => p.items) ?? []
    const byDay: { day: string; entries: ActivityEntry[] }[] = []
    for (const entry of entries) {
      const day = today(new Date(entry.at))
      if (byDay.at(-1)?.day !== day) byDay.push({ day, entries: [] })
      byDay.at(-1)!.entries.push(entry)
    }
    return byDay.map(({ day, entries: list }) => ({
      day,
      count: list.length,
      items: foldRuns(list, { keep: search.entry }),
    }))
  }, [log.data, search.entry])

  if (!log.data)
    return log.isError ? (
      <SectionError
        message="Couldn't load activity."
        onRetry={() => void log.refetch()}
        retrying={log.isFetching}
      />
    ) : (
      <FeedSkeleton rows={12} />
    )

  if (!days.length)
    return filtered ? (
      <EmptyState title="No changes match these filters" className="flex-none">
        <Button variant="outline" onClick={onClear}>
          Clear filters
        </Button>
      </EmptyState>
    ) : (
      <EmptyState
        title="No changes yet"
        description="Every change you, a sync, an import or an MCP client makes is listed here."
        className="flex-none"
      />
    )

  return (
    <div className="flex flex-col">
      {days.map(({ day, count, items }) => (
        <section key={day} aria-label={formatDayHeading(day)}>
          <h2 className="sticky top-0 z-10 flex items-baseline justify-between border-b border-rule bg-background pt-6 pb-1.5">
            <span className="text-title">{formatDayHeading(day)}</span>
            <span className="text-[13px] text-muted-foreground tabular-nums">
              {count} {count === 1 ? "entry" : "entries"}
            </span>
          </h2>
          {items.map((item) =>
            item.type === "run" ? (
              <RunRow key={`run-${item.id}`} entries={item.entries} />
            ) : (
              <ActivityRow
                key={item.entry.id}
                entry={item.entry}
                clock
                defaultOpen={item.entry.id === search.entry}
              />
            )
          )}
        </section>
      ))}
      <div ref={sentinel} className="flex h-12 items-center justify-center">
        {isFetchingNextPage && <Skeleton className="h-3 w-24" />}
      </div>
    </div>
  )
}

function FeedSkeleton({ rows }: { rows: number }) {
  return (
    <div aria-hidden className="flex flex-col">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-11 items-center gap-4">
          <Skeleton className="h-3.5 w-10" />
          <Skeleton className="hidden h-3.5 w-28 md:block" />
          <Skeleton
            className="h-3.5"
            style={{ width: `${30 + ((i * 13) % 30)}%` }}
          />
        </div>
      ))}
    </div>
  )
}

/**
 * Summaries come from the server with ISO dates and months ("on 2026-11-10",
 * "in 2026-11") and amounts in English ("€1,234.50"); show them as the rest
 * of the dashboard does, in the person's locale.
 */
export function readable(summary: string): string {
  return localiseAmounts(summary)
    .replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (_, d: string) => formatDate(d))
    .replace(/\b(\d{4}-\d{2})\b/g, (_, m: string) => formatMonth(m))
}

// The log's columns on a wide screen: time, source, what happened, the
// amount of a one-transaction entry, the chevron. On a phone the source and
// time go under the line.
const COLUMNS =
  "md:grid md:grid-cols-[3rem_9rem_minmax(0,1fr)_minmax(0,7.5rem)_1rem] md:gap-x-4"

const ROW =
  "group/row flex w-full items-start gap-3 py-2.5 text-left text-[13px] outline-none md:min-h-10 md:items-baseline md:py-2.5"

/** The cells of one line of the log. */
function LogLine({
  at,
  source,
  text,
  amount,
  expandable,
  muted = false,
}: {
  at: string
  /** The source's name; absent in a run's own lines (its header names it). */
  source?: ReactNode
  text: ReactNode
  amount?: string
  expandable: boolean
  muted?: boolean
}) {
  const time = formatTime(at)
  return (
    <>
      <time
        dateTime={at}
        title={formatDateTime(at)}
        className="hidden text-muted-foreground tabular-nums md:block"
      >
        {time}
      </time>
      <span className="hidden min-w-0 truncate md:block">{source}</span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "line-clamp-2 md:line-clamp-1",
            muted && "text-muted-foreground"
          )}
        >
          {text}
        </span>
        <span className="mt-0.5 flex gap-1.5 text-xs text-muted-foreground md:hidden">
          {source && (
            <>
              <span className="truncate">{source}</span>
              <span aria-hidden>·</span>
            </>
          )}
          <span className="shrink-0 tabular-nums">{time}</span>
        </span>
      </span>
      <span className="shrink-0 text-right tabular-nums md:min-w-0 md:truncate">
        {amount ? localiseAmounts(amount) : null}
      </span>
      {expandable ? (
        <ChevronRightIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 self-start text-muted-foreground transition-transform group-data-[state=open]/row:rotate-90 md:mt-0 md:self-center"
        />
      ) : (
        <span aria-hidden className="size-4 shrink-0" />
      )}
    </>
  )
}

/**
 * The source column: the person and MCP clients in full weight, florin's own
 * syncs and imports quieter. An import reads "Import"; its file follows the
 * line (see `fromFile`), as a column can't hold a file name.
 */
function Source({ actor }: { actor: ActivityEntry["actor"] }) {
  const role = sourceRole(actor)
  return (
    <SourceLabel
      actor={role === "import" ? "import" : actor}
      className={cn(
        "font-medium",
        role !== "person" && role !== "agent" && "text-muted-foreground"
      )}
    />
  )
}

/** " from revolut-oct.csv" after an import's line. */
function fromFile(actor: ActivityEntry["actor"]): ReactNode {
  if (!actor.startsWith("import:")) return null
  return <span className="text-muted-foreground"> from {actor.slice(7)}</span>
}

/** Whether an entry has more to show than its line. */
function hasDetail(entry: ActivityEntry): boolean {
  return (
    entry.transactions > 0 ||
    entry.lineCount > 1 ||
    (entry.kind === "budget" && budgetMonths(entry.lines).length > 0)
  )
}

/**
 * One entry: time, source, what it did ("Categorised 3 transactions") and,
 * for one transaction, its amount; a chevron opens the exact changes and the
 * rows it touched. `clock` is kept for callers; the log always shows the
 * time of day under its day heading.
 */
export function ActivityRow({
  entry,
  defaultOpen = false,
  nested = false,
}: {
  entry: ActivityEntry
  clock?: boolean
  /** Opened from the start: the one entry a link pointed at. */
  defaultOpen?: boolean
  /** Inside a run: its header already names the source. */
  nested?: boolean
}) {
  const [open, setOpen] = useOpened([`entry-${entry.id}`], defaultOpen)
  const target = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (defaultOpen)
      target.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })
  }, [defaultOpen])
  const { text, amount } = headline(entry)
  const line = (
    <LogLine
      at={entry.at}
      source={nested ? undefined : <Source actor={entry.actor} />}
      text={
        <>
          {readable(text)}
          {fromFile(entry.actor)}
        </>
      }
      amount={amount}
      expandable={hasDetail(entry)}
    />
  )
  const rule = nested ? "" : "border-b border-rule last:border-0"

  if (!hasDetail(entry))
    return (
      <div className={cn(ROW, COLUMNS, rule, "cursor-default")}>{line}</div>
    )

  return (
    <Collapsible
      ref={target}
      open={open}
      onOpenChange={setOpen}
      className={cn(rule, defaultOpen && "scroll-mt-16")}
    >
      <CollapsibleTrigger
        className={cn(
          ROW,
          COLUMNS,
          "rounded-md hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50"
        )}
      >
        {line}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <EntryDetail entry={entry} />
      </CollapsibleContent>
    </Collapsible>
  )
}

// What's open stays open for the session: Back from a transaction an entry
// touched finds the run and the entry as they were left. A run is known by
// every entry in it, so one that grows meanwhile is still the one opened.
const opened = new Set<string>()
function useOpened(keys: string[], initial: boolean) {
  const [open, setOpen] = useState(
    initial || keys.some((key) => opened.has(key))
  )
  const change = (next: boolean) => {
    for (const key of keys) {
      if (next) opened.add(key)
      else opened.delete(key)
    }
    setOpen(next)
  }
  return [open, change] as const
}

/** Several entries one source made minutes apart, as one line that opens to them. */
function RunRow({ entries }: { entries: ActivityEntry[] }) {
  const [open, setOpen] = useOpened(
    entries.map((e) => `run-${e.id}`),
    false
  )
  const first = entries.at(-1)!
  const last = entries[0]
  const span =
    formatTime(first.at) === formatTime(last.at)
      ? formatTime(last.at)
      : `${formatTime(first.at)}–${formatTime(last.at)}`
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="border-b border-rule last:border-0"
    >
      <CollapsibleTrigger
        title={`${entries.length} entries, ${span}`}
        className={cn(
          ROW,
          COLUMNS,
          "rounded-md hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50"
        )}
      >
        <LogLine
          at={last.at}
          source={<Source actor={last.actor} />}
          text={
            <>
              {readable(capitalise(runSummary(entries)))}
              {fromFile(last.actor)}
              <span className="text-muted-foreground">
                {" "}
                in {entries.length} entries
              </span>
            </>
          }
          expandable
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        {/* A hairline down the source column ties the run's entries to its header. */}
        <div className="relative mb-2 border-l border-rule pl-3 md:border-l-0 md:pl-0">
          <span
            aria-hidden
            className="absolute inset-y-0 left-[calc(3rem+1rem)] hidden w-px bg-rule md:block"
          />
          {entries.map((entry) => (
            <ActivityRow key={entry.id} entry={entry} nested />
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

// The detail lines up under "what happened" on a wide screen.
const DETAIL =
  "flex flex-col gap-4 pt-1 pb-5 text-[13px] md:pl-[calc(3rem+9rem+2rem)] md:pr-8"

/** What an entry did: the rows it touched with their exact changes, then its other lines. */
function EntryDetail({ entry }: { entry: ActivityEntry }) {
  const months = entry.kind === "budget" ? budgetMonths(entry.lines) : []
  const showLines =
    entry.lineCount > 1 || (entry.lineCount > 0 && entry.transactions > 0)
  return (
    <div className={DETAIL}>
      {entry.transactions > 0 && <TouchedRows entry={entry} />}
      {showLines && (
        <ul className="flex flex-col gap-1.5">
          {entry.lines.map((l, i) => (
            <li key={i} className="text-muted-foreground">
              {readable(l)}
            </li>
          ))}
          {entry.lineCount > entry.lines.length && (
            <li className="text-muted-foreground">
              and {entry.lineCount - entry.lines.length} more
            </li>
          )}
        </ul>
      )}
      {months.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {months.map((month) => (
            <Link
              key={month}
              to="/budget/$month"
              params={{ month }}
              className={MORE}
            >
              {formatMonth(month)} in Budget
              <ArrowRightIcon aria-hidden className="size-3.5" />
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

const SHOWN = 10

// MoreLink's look (@/components/page), on a Link that keeps its route's typed
// params and search.
const MORE =
  "inline-flex w-fit items-center gap-1 rounded-sm text-[13px] whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"

/**
 * The transactions an entry added or changed, as they are now, each with
 * what this entry did to it (and what it was, where its history says) and
 * anything changed since.
 */
function TouchedRows({ entry }: { entry: ActivityEntry }) {
  const rows = useQuery(activityQueries.touched(entry.id, SHOWN))
  const items = rows.data?.items ?? []
  const histories = useQueries({
    queries: items.map((t) => activityQueries.history(t.id)),
  })
  const accounts = useQuery(queries.accounts()).data
  const budgetCurrency = useQuery(queries.settings()).data?.currency
  const currency = (id: number) =>
    accounts?.find((a) => a.id === id)?.currency ?? budgetCurrency ?? "EUR"

  if (!rows.data)
    return rows.isError ? (
      <SectionError
        className="min-h-12 justify-start"
        onRetry={() => void rows.refetch()}
        retrying={rows.isFetching}
      />
    ) : (
      <div aria-hidden className="flex flex-col gap-2">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-9 w-full" />
      </div>
    )

  const total = rows.data.total
  return (
    <div className="flex flex-col">
      {/* The count and the sum of every row, in the rows' amount column. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 pb-1.5 md:grid-cols-[minmax(0,1fr)_7rem]">
        <span className="text-xs text-muted-foreground">
          {total === 1
            ? "The transaction, as it is now"
            : `${total} transactions, as they are now`}
        </span>
        {total > 1 && (
          <span className="flex flex-col items-end text-xs text-muted-foreground">
            {rows.data.sums.map((sum) => (
              <span key={sum.currency}>
                Sum{" "}
                <Money
                  cents={sum.amount}
                  currency={sum.currency}
                  signed
                  symbol
                  className="font-medium text-foreground"
                />
              </span>
            ))}
          </span>
        )}
      </div>
      <ol className="flex flex-col border-y border-rule">
        {items.map((t, i) => (
          <TouchedRow
            key={t.id}
            transaction={t}
            currency={currency(t.accountId)}
            history={histories[i]}
            batch={entry.id}
          />
        ))}
      </ol>
      <Link
        to="/transactions"
        search={{ change: entry.id }}
        className={cn(MORE, "mt-2.5 self-start")}
      >
        {total > items.length
          ? `All ${total} in Transactions`
          : total === 1
            ? "Open in Transactions"
            : `Open these ${total} in Transactions`}
        <ArrowRightIcon aria-hidden className="size-3.5" />
      </Link>
    </div>
  )
}

function TouchedRow({
  transaction: t,
  currency,
  history,
  batch,
}: {
  transaction: Transaction
  currency: string
  history: { data?: HistoryLine[]; isError: boolean }
  batch: number
}) {
  const evidence = history.data ? rowEvidence(history.data, batch) : null
  return (
    <li className="grid grid-cols-[3.75rem_minmax(0,1fr)_auto] gap-x-3 border-b border-rule py-2 last:border-0 md:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,10rem)_7rem]">
      <span className="text-muted-foreground tabular-nums">
        {t.status === "pending" ? "Pending" : formatDate(t.date)}
      </span>
      <span className="min-w-0">
        <Link
          to="/transactions"
          search={{ change: batch, open: t.id }}
          className="block truncate underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none"
        >
          {payeeText(t) || "No payee"}
        </Link>
        <span className="block truncate text-xs text-muted-foreground md:hidden">
          {transferText(t) ?? t.categoryName ?? "Uncategorised"}
        </span>
        {evidence ? (
          <Evidence evidence={evidence} />
        ) : history.isError ? (
          <span className="block text-xs text-muted-foreground">
            Couldn't load this transaction's history.
          </span>
        ) : null}
      </span>
      <span className="hidden truncate text-muted-foreground md:block">
        {transferText(t) ?? t.categoryName ?? "Uncategorised"}
      </span>
      <Money
        cents={t.amount}
        currency={currency}
        signed
        symbol
        className="text-right"
      />
    </li>
  )
}

/** "Category Groceries → Subscriptions", then "Since: You · 12 Dec 09:40 — Memo edited". */
function Evidence({ evidence }: { evidence: RowEvidence }) {
  const { did, later } = evidence
  if (!did.length && !later.length) return null
  return (
    <span className="mt-1 flex flex-col gap-0.5 text-xs">
      {did.map((part, i) => (
        <span key={i} className="text-muted-foreground">
          {part.field && part.was !== undefined ? (
            <>
              {part.field} {part.was === null ? "none" : readable(part.was)}{" "}
              <span aria-label="changed to">→</span>{" "}
              <span className="text-foreground">
                {part.value === null || part.value === undefined
                  ? "none"
                  : readable(part.value)}
              </span>
            </>
          ) : (
            readable(part.text)
          )}
        </span>
      ))}
      {later.slice(0, 2).map((line) => (
        <span key={line.id} className="text-muted-foreground">
          <span className="font-medium text-foreground">Since</span>{" "}
          {sourceName(line.actor)}, {formatDayTime(line.at)}:{" "}
          {readable(line.text.replace(/^./, (c) => c.toLowerCase()))}
        </span>
      ))}
      {later.length > 2 && (
        <span className="text-muted-foreground">
          and {later.length - 2} more since
        </span>
      )}
    </span>
  )
}

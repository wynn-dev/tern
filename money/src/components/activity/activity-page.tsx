import { useEffect, useMemo, useRef } from "react"
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronRightIcon } from "lucide-react"
import { ActivityFilters, isFiltered } from "./activity-filters"
import {
  budgetMonths,
  capitalise,
  foldRuns,
  headline,
  rowEvidence,
  runSummary,
} from "./describe"
import { LIVE, activityQueries, toActivityFilter } from "./queries"
import type { ReactNode } from "react"
import type { LogItem, RowEvidence } from "./describe"
import type { ActivitySearch } from "./queries"
import type { ActivityEntry, HistoryLine } from "@/shared/activity"
import type { Transaction } from "@/shared/types"
import { Part } from "@/components/detail"
import { Money } from "@/components/money"
import { sourceName, sourceRole } from "@/components/source-label"
import {
  Group,
  OpenName,
  Pane,
  QuietLink,
  RowLink,
  Split,
  useRowKeys,
} from "@/components/split"
import { EmptyState, SectionError, SkeletonRows } from "@/components/states"
import { payeeText, transferText } from "@/components/transactions/parts"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Skeleton } from "@/components/ui/skeleton"
import { usePlaceState } from "@/embedded/place"
import { queries } from "@/lib/api"
import {
  formatDate,
  formatDateTime,
  formatDayHeading,
  formatDayTime,
  formatMonth,
  formatTime,
  localiseAmounts,
  today,
} from "@/lib/format"
import { cn } from "@/lib/utils"

const entriesOf = (item: LogItem) =>
  item.type === "run" ? item.entries : [item.entry]

/**
 * Activity: every change, newest first, by who made it, as mail is by who
 * sent it; beside it the exact changes the open one made, the newest until
 * another is picked. Runs of small entries one source made minutes apart are
 * one row.
 */
export function ActivityPage({
  search,
  onSearch,
}: {
  search: ActivitySearch
  onSearch: (next: ActivitySearch) => void
}) {
  const log = useInfiniteQuery({
    ...activityQueries.entries(toActivityFilter(search)),
    ...LIVE,
  })
  const days = useMemo(() => {
    const byDay: { day: string; entries: ActivityEntry[] }[] = []
    for (const entry of log.data?.pages.flatMap((p) => p.items) ?? []) {
      const day = today(new Date(entry.at))
      if (byDay.at(-1)?.day !== day) byDay.push({ day, entries: [] })
      byDay.at(-1)!.entries.push(entry)
    }
    return byDay.map(({ day, entries }) => ({
      day,
      count: entries.length,
      items: foldRuns(entries),
    }))
  }, [log.data])

  // What a link opened may be older than the list has reached, or filtered out.
  const { entry: open } = search
  const listed = days
    .flatMap((d) => d.items)
    .find((item) => entriesOf(item).some((e) => e.id === open))
  const linked = useQuery({
    ...activityQueries.entry(open ?? 0),
    enabled: open !== undefined && !!log.data && !listed,
  })
  const newest = days.at(0)?.items[0]
  const item: LogItem | undefined =
    open === undefined
      ? newest
      : (listed ?? (linked.data && { type: "entry", entry: linked.data }))
  const close = () => onSearch({ ...search, entry: undefined })
  useRowKeys(open === undefined ? undefined : close)

  const filters = (
    <div className="px-3 pb-2">
      <ActivityFilters search={search} onChange={onSearch} />
    </div>
  )
  let list: ReactNode
  if (!log.data)
    list = log.isError ? (
      <SectionError
        message="Couldn’t load activity."
        onRetry={() => void log.refetch()}
        retrying={log.isFetching}
      />
    ) : (
      <SkeletonRows rows={12} className="pt-4 pr-5 pl-8" />
    )
  else if (!days.length)
    list = isFiltered(search) ? (
      <EmptyState title="No changes match these filters">
        <Button
          variant="outline"
          onClick={() => onSearch({ entry: search.entry })}
        >
          Clear filters
        </Button>
      </EmptyState>
    ) : (
      <EmptyState
        title="No changes yet"
        description="Every change you, a sync, an import or an MCP client makes is listed here."
      />
    )
  else
    list = (
      <>
        {days.map(({ day, count, items }) => (
          <Group
            key={day}
            title={formatDayHeading(day)}
            action={
              <span>
                {count} {count === 1 ? "change" : "changes"}
              </span>
            }
          >
            {items.map((i) => (
              <LogRow
                key={entriesOf(i).at(-1)!.id}
                item={i}
                search={search}
                selected={i === item}
              />
            ))}
          </Group>
        ))}
        <More
          onReach={() => {
            if (log.hasNextPage && !log.isFetchingNextPage)
              void log.fetchNextPage()
          }}
          loading={log.isFetchingNextPage}
        />
      </>
    )

  let pane: ReactNode
  if (item)
    pane = (
      <ItemPane
        key={entriesOf(item).at(-1)!.id}
        item={item}
        open={open}
        onClose={open === undefined ? null : close}
      />
    )
  else
    pane = (
      <Pane label="Change" onClose={open === undefined ? null : close}>
        {linked.isError ? (
          <SectionError
            message="Couldn’t load this change."
            onRetry={() => void linked.refetch()}
            retrying={linked.isFetching}
          />
        ) : (
          !log.data && <Skeleton className="h-7 w-2/3" />
        )}
      </Pane>
    )
  return (
    <Split
      title="Activity"
      list={
        <>
          {filters}
          {list}
        </>
      }
      pane={pane}
      covered={open !== undefined}
    />
  )
}

/** Asks for more as the end of the list comes near. */
function More({ onReach, loading }: { onReach: () => void; loading: boolean }) {
  const end = useRef<HTMLDivElement>(null)
  const reach = useRef(onReach)
  reach.current = onReach
  useEffect(() => {
    if (loading) return
    const observer = new IntersectionObserver(
      ([hit]) => hit.isIntersecting && reach.current(),
      { root: end.current!.closest(".overflow-y-auto"), rootMargin: "600px" }
    )
    observer.observe(end.current!)
    return () => observer.disconnect()
  }, [loading])
  return (
    <div ref={end} className="flex h-12 items-center pl-8">
      {loading && <Skeleton className="h-3 w-24" />}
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

/** "Import" for a file's; the file follows the line (see `fromFile`). */
const nameOf = (actor: ActivityEntry["actor"]) =>
  sourceName(sourceRole(actor) === "import" ? "import" : actor)

/** " from revolut-oct.csv" after an import's line. */
const fromFile = (actor: ActivityEntry["actor"]) =>
  actor.startsWith("import:") ? ` from ${actor.slice(7)}` : ""

/** What an item did, in a line, with a one-entry change's amount. */
function describe(item: LogItem): { text: string; amount?: string } {
  if (item.type === "entry") {
    const { text, amount } = headline(item.entry)
    return {
      text: readable(text) + fromFile(item.entry.actor),
      amount: amount && localiseAmounts(amount),
    }
  }
  return {
    text:
      readable(capitalise(runSummary(item.entries))) +
      fromFile(item.entries[0].actor),
  }
}

function LogRow({
  item,
  search,
  selected,
}: {
  item: LogItem
  search: ActivitySearch
  selected: boolean
}) {
  const entries = entriesOf(item)
  const { text, amount } = describe(item)
  const role = sourceRole(entries[0].actor)
  return (
    <RowLink
      to="/activity"
      search={{ ...search, entry: entries[0].id }}
      replace={search.entry !== undefined}
      selected={selected}
      // the newest, open beside the list, is nowhere on a narrow page
      className={cn(search.entry === undefined && "max-md:bg-transparent")}
      name={
        <span
          className={cn(
            role !== "person" && role !== "agent" && "text-muted-foreground"
          )}
        >
          {nameOf(entries[0].actor)}
        </span>
      }
      value={
        <span className="text-[12px] font-normal text-muted-foreground">
          {formatTime(entries[0].at)}
        </span>
      }
      sub={text}
      meta={amount}
    />
  )
}

/** The open change: who and when, then the rows it touched and its other lines. */
function ItemPane({
  item,
  open,
  onClose,
}: {
  item: LogItem
  open: number | undefined
  onClose: (() => void) | null
}) {
  const entries = entriesOf(item)
  const last = entries[0]
  const first = entries.at(-1)!
  const { text, amount } = describe(item)
  const span =
    formatTime(first.at) === formatTime(last.at)
      ? ""
      : `${formatTime(first.at)} to `
  return (
    <Pane label={`Change: ${text}`} onClose={onClose}>
      <OpenName className="text-[25px] leading-tight font-semibold tracking-tight max-md:text-[21px]">
        {text}
      </OpenName>
      <p className="mt-1.5 mb-5 flex items-baseline justify-between gap-4 text-[14px] text-muted-foreground tabular-nums">
        <span>
          <span className="font-[525] text-foreground">
            {nameOf(last.actor)}
          </span>
          , {formatDayHeading(today(new Date(last.at)))} {span}
          {formatTime(last.at)}
        </span>
        {amount && (
          <span className="font-medium text-foreground">{amount}</span>
        )}
      </p>
      {item.type === "entry" ? (
        <Detail entry={item.entry} />
      ) : (
        <Part title={`${entries.length} changes minutes apart`}>
          {entries.map((entry) => (
            <RunEntry key={entry.id} entry={entry} linked={entry.id === open} />
          ))}
        </Part>
      )}
    </Pane>
  )
}

/** Whether an entry has more to show than its line. */
const hasDetail = (entry: ActivityEntry) =>
  entry.transactions > 0 ||
  entry.lineCount > 1 ||
  (entry.kind === "budget" && budgetMonths(entry.lines).length > 0)

/** One entry of a run: its line, opening to what it did. */
function RunEntry({
  entry,
  linked,
}: {
  entry: ActivityEntry
  linked: boolean
}) {
  const [open, setOpen] = usePlaceState(
    `entry-${entry.id}`,
    linked && hasDetail(entry)
  )
  const { text, amount } = headline(entry)
  const line = (
    <>
      <time
        dateTime={entry.at}
        title={formatDateTime(entry.at)}
        className="w-10 shrink-0 text-muted-foreground tabular-nums"
      >
        {formatTime(entry.at)}
      </time>
      <span className="min-w-0 flex-1">{readable(text)}</span>
      <span className="shrink-0 tabular-nums">
        {amount && localiseAmounts(amount)}
      </span>
    </>
  )
  const row = "-mx-2 flex w-[calc(100%+1rem)] gap-3 rounded-md px-2 py-1.5"
  if (!hasDetail(entry))
    return (
      <div className={row}>
        {line}
        <span className="size-4" />
      </div>
    )
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger
        className={cn(
          row,
          "group/row text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-brand"
        )}
      >
        {line}
        <ChevronRightIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground group-data-[state=open]/row:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="pb-4 pl-[52px]">
        <Detail entry={entry} />
      </CollapsibleContent>
    </Collapsible>
  )
}

function Detail({ entry }: { entry: ActivityEntry }) {
  const months = entry.kind === "budget" ? budgetMonths(entry.lines) : []
  const showLines =
    entry.lineCount > 1 || (entry.lineCount > 0 && entry.transactions > 0)
  const more = entry.lineCount - entry.lines.length
  return (
    <div className="flex flex-col gap-4 text-[13px]">
      {entry.transactions > 0 && <TouchedRows entry={entry} />}
      {showLines && (
        <ul className="flex flex-col gap-1.5">
          {entry.lines.map((l, i) => (
            <li key={i}>{readable(l)}</li>
          ))}
          {more > 0 && (
            <li className="text-muted-foreground">and {more} more</li>
          )}
        </ul>
      )}
      {months.map((month) => (
        <QuietLink
          key={month}
          to="/budget/$month"
          params={{ month }}
          className="w-fit underline underline-offset-4"
        >
          Open {formatMonth(month)} in Budget
        </QuietLink>
      ))}
    </div>
  )
}

const SHOWN = 10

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
      <div className="flex items-baseline justify-between gap-3 pb-1 text-[12px] text-muted-foreground">
        <span>
          {total === 1
            ? "The entry, as it is now"
            : `${total} entries, as they are now`}
        </span>
        {total > 1 && (
          <span className="flex flex-col items-end">
            {rows.data.sums.map((sum) => (
              <span key={sum.currency}>
                Net{" "}
                <Money
                  cents={sum.amount}
                  currency={sum.currency}
                  signed
                  className="font-medium text-foreground"
                />
              </span>
            ))}
          </span>
        )}
      </div>
      <ol className="flex flex-col">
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
      <QuietLink
        to="/transactions"
        search={{ change: entry.id }}
        className="mt-1 w-fit underline underline-offset-4"
      >
        {total === 1 ? "See it" : `See all ${total}`} in Transactions
      </QuietLink>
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
    <li>
      <Link
        to="/transactions"
        search={{ change: batch, open: t.id }}
        className="-mx-2 block rounded-md px-2 py-1.5 outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-brand"
      >
        <span className="flex items-baseline gap-3 leading-5">
          <span className="min-w-0 flex-1 truncate text-[14px] font-[525]">
            {payeeText(t) || "No payee"}
          </span>
          <Money
            cents={t.amount}
            currency={currency}
            signed
            className="font-medium"
          />
        </span>
        <span className="flex gap-3 text-[12px] leading-[18px] text-muted-foreground tabular-nums">
          <span className="min-w-0 flex-1 truncate">
            {transferText(t) ?? t.categoryName ?? "Uncategorised"}
          </span>
          {t.status === "pending" ? "Pending" : formatDate(t.date)}
        </span>
        {evidence ? (
          <Evidence evidence={evidence} />
        ) : history.isError ? (
          <span className="block text-[12px] text-muted-foreground">
            Couldn’t load this entry’s history.
          </span>
        ) : null}
      </Link>
    </li>
  )
}

/** "Category Groceries → Subscriptions", then "Since: You, 12 Dec 09:40: memo edited". */
function Evidence({ evidence }: { evidence: RowEvidence }) {
  const { did, later } = evidence
  if (!did.length && !later.length) return null
  return (
    <span className="mt-0.5 flex flex-col text-[12px] leading-[18px]">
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

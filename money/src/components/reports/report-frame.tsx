import { Link } from "@tanstack/react-router"
import type { entrySearch } from "./comparison"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { useLayoutEffect, useRef } from "react"
import type { ReactNode } from "react"
import type { ReportBase, ReportQuery } from "@/shared/reports"
import {
  EmptyState,
  QueryState,
  SkeletonChart,
  SkeletonRows,
} from "@/components/states"
import { Button } from "@/components/ui/button"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format"

export type ExplorerProps = {
  currency: string
  query: ReportQuery
  point?: string
  onPoint: (point: string) => void
}

export function useChartHeight() {
  return useIsMobile() ? 184 : 260
}

export function ReportFrame<T extends ReportBase>({
  query,
  children,
}: {
  query: {
    data: T | undefined
    isError: boolean
    isFetching: boolean
    refetch: () => unknown
  }
  children: (report: T) => ReactNode
}) {
  const height = useChartHeight()
  return (
    <QueryState
      query={query}
      error="Couldn't load this report."
      skeleton={
        <div className="space-y-6">
          <SkeletonChart height={height} />
          <SkeletonRows rows={5} />
        </div>
      }
    >
      {(report) =>
        !report.dataFrom || report.dataFrom > report.to ? (
          <EmptyState
            title="No history for these dates and accounts"
            description={
              report.dataFrom
                ? `Records start on ${formatDate(report.dataFrom)}.`
                : "Try another account or add your first entries."
            }
          />
        ) : (
          <ReportContent>{children(report)}</ReportContent>
        )
      }
    </QueryState>
  )
}

// Only the latest navigation out of a report matters. Nothing is persisted;
// a new visit (even to the identical URL) has a different history key.
let returning: { key: string; href: string; index: number } | undefined

function sameLinks(root: HTMLDivElement, href: string) {
  return Array.from(root.querySelectorAll("a")).filter((a) => a.href === href)
}

function ReportContent({ children }: { children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!returning || returning.key !== history.state?.__TSR_key) return
    if (!content.current) return
    const target = sameLinks(content.current, returning.href)[returning.index]
    returning = undefined
    if (target && document.activeElement === document.body)
      target.focus({ preventScroll: true })
  }, [])
  return (
    <div
      ref={content}
      className="flex min-w-0 flex-col gap-6"
      onClickCapture={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
          return
        const link = e.target instanceof Element ? e.target.closest("a") : null
        if (link && link.pathname !== location.pathname)
          returning = {
            key: history.state?.__TSR_key,
            href: link.href,
            index: sameLinks(e.currentTarget, link.href).indexOf(link),
          }
      }}
    >
      {children}
    </div>
  )
}

/** Only for amounts the register can reproduce, never a balance or delta. */
export function EntryAmount({
  search,
  children,
}: {
  search: ReturnType<typeof entrySearch>
  children: ReactNode
}) {
  return (
    <Link
      to="/transactions"
      search={search}
      className="drill scroll-mb-28 scroll-ml-40"
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </Link>
  )
}

export function Headline({
  label,
  value,
  detail,
  children,
}: {
  label: string
  value: ReactNode
  detail?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 space-y-2">
        <h2 className="text-kicker">{label}</h2>
        <p className="text-display [overflow-wrap:anywhere]">{value}</p>
        {detail && (
          <p className="text-[13px] text-muted-foreground">{detail}</p>
        )}
      </div>
      {children}
    </div>
  )
}

/** A permanent readout beside the plot, immediately underneath it on phones. */
export function Explorer({
  plot,
  label,
  index,
  length,
  select,
  children,
}: {
  plot: ReactNode
  label: string
  index: number
  length: number
  select: (index: number) => void
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "grid min-w-0 gap-3",
        length > 1
          ? "lg:grid-cols-[minmax(0,1fr)_minmax(19rem,32%)] lg:gap-7"
          : "max-w-xl"
      )}
    >
      {length > 1 && <div className="min-w-0 self-center">{plot}</div>}
      <section
        id="report-detail"
        tabIndex={-1}
        aria-label="Selected period"
        className={cn(
          "min-w-0 scroll-mt-24 border-t pt-2 outline-none",
          length > 1 && "lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6"
        )}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-1 bg-background lg:static">
          <h3 className="text-title" aria-live="polite">
            {label}
          </h3>
          {length > 1 && (
            <div className="flex">
              {[-1, 1].map((step) => {
                const next = index + step
                const disabled = next < 0 || next >= length
                return (
                  <Button
                    key={step}
                    size="icon"
                    variant="ghost"
                    className="size-11 aria-disabled:opacity-30 md:size-8"
                    aria-label={step < 0 ? "Previous period" : "Next period"}
                    aria-disabled={disabled}
                    onClick={() => {
                      if (!disabled) select(next)
                    }}
                  >
                    {step < 0 ? <ChevronLeftIcon /> : <ChevronRightIcon />}
                  </Button>
                )
              })}
            </div>
          )}
        </div>
        {children}
      </section>
    </div>
  )
}

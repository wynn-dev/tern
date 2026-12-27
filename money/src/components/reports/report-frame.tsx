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
import { formatDate } from "@/lib/format"

export type ExplorerProps = {
  currency: string
  query: ReportQuery
  point?: string
  onPoint: (point: string) => void
}

export function useChartHeight() {
  return useIsMobile() ? 200 : 320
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
      <div className="min-w-0 space-y-1.5">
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

/**
 * The plot with the page's whole width, and under it what the chosen period
 * comes to beside every period's figures. The readout stays in sight while the
 * table goes by; where both don't fit it stands above.
 */
export function Explorer({
  plot,
  label,
  index,
  length,
  select,
  table,
  children,
}: {
  plot: ReactNode
  label: string
  index: number
  length: number
  select: (index: number) => void
  /** Every period, or what the last one is made of. */
  table: ReactNode
  children: ReactNode
}) {
  return (
    <>
      {length > 1 && plot}
      <div className="grid min-w-0 gap-y-7 @3xl:grid-cols-[fit-content(17rem)_minmax(0,1fr)] @3xl:gap-x-6 @4xl:grid-cols-[19rem_minmax(0,1fr)] @4xl:gap-x-10">
        <section
          id="report-detail"
          tabIndex={-1}
          aria-label="Selected period"
          className="min-w-0 scroll-mt-4 border-t pt-3 outline-none @3xl:sticky @3xl:top-0 @3xl:min-w-56 @4xl:min-w-0 @3xl:self-start"
        >
          <div className="flex min-h-8 items-center justify-between gap-1">
            <h3 className="text-title" aria-live="polite">
              {label}
            </h3>
            {length > 1 && (
              <div className="-mr-2 flex">
                {[-1, 1].map((step) => {
                  const next = index + step
                  const disabled = next < 0 || next >= length
                  return (
                    <Button
                      key={step}
                      size="icon-sm"
                      variant="ghost"
                      className="text-muted-foreground aria-disabled:opacity-30 max-md:size-10"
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
          <div className="mt-1 text-[13px] tabular-nums">{children}</div>
        </section>
        {table}
      </div>
    </>
  )
}

/** A report's table under its name, its text on the page's edge. */
export function Figures({
  title,
  note,
  children,
}: {
  title: string
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="min-w-0 border-t pt-3">
      <div className="flex min-h-8 flex-wrap content-center items-baseline gap-x-2">
        <h3 className="text-title">{title}</h3>
        {note && (
          <p className="text-[12px] text-muted-foreground tabular-nums">
            {note}
          </p>
        )}
      </div>
      <div className="-mx-2">{children}</div>
    </section>
  )
}

/** One figure of the chosen period, named at the left. */
export const FACT =
  "flex min-h-8 items-center justify-between gap-3 max-md:min-h-10"

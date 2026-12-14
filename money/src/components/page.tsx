// The shared page grammar. A page is a title, a column of Sections divided by
// whitespace and hairlines, and figures that are the graphic. No cards.
//
//   <Page title="Budget" dateline="December 2026" actions={<Button>Move budget</Button>}>
//     <Figure label="Not planned yet" value={<Money …/>} size="display" />
//     <Section title="Categories" action={<MoreLink to="/reports">Report</MoreLink>}>…</Section>
//   </Page>
import { createLink } from "@tanstack/react-router"
import { ArrowRightIcon } from "lucide-react"
import { forwardRef } from "react"
import type { ComponentPropsWithoutRef, ReactNode } from "react"
import { FRAME } from "@/components/masthead"
import { SiteHeader } from "@/components/site-header"
import { cn } from "@/lib/utils"

/**
 * A page inside the app shell: its header (title, optional dateline under it,
 * optional breadcrumb parent, actions at the right; on a phone also Search)
 * and its content, clear of the phone's bottom bar. Header and content share
 * the masthead's left edge; `width` caps how far both run to the right:
 * "read" (the default) for pages of figures and charts, "wide" for working
 * lists and tables, "narrow" for settings and forms.
 */
export function Page({
  title,
  dateline,
  parent,
  actions,
  width = "read",
  children,
}: {
  title: ReactNode
  /** One quiet line under the title: a period, "Synced 2 h ago". */
  dateline?: ReactNode
  /** A breadcrumb before the title: "‹ Accounts". */
  parent?: { label: string; to: string }
  /** At most one filled Button; the rest outline/ghost, extras in a ⋯ menu. */
  actions?: ReactNode
  width?: "read" | "wide" | "narrow"
  children: ReactNode
}) {
  return (
    <div className={cn(FRAME, "flex flex-1 flex-col")}>
      <div
        className={cn(
          "flex w-full flex-1 flex-col",
          width === "read" && "max-w-[76rem]",
          width === "narrow" && "max-w-3xl"
        )}
      >
        <SiteHeader
          title={title}
          dateline={dateline}
          parent={parent}
          actions={actions}
        />
        <div
          className={cn(
            "flex flex-1 flex-col gap-8 pt-2 md:gap-10 md:pt-4 md:pb-16",
            // Clear of the phone's bottom bar; inside Tern's shell there is none.
            "pb-[calc(5.5rem+env(safe-area-inset-bottom))] in-[.host-shell]:pb-[calc(4rem+env(safe-area-inset-bottom))]"
          )}
        >
          {children}
        </div>
      </div>
    </div>
  )
}

/**
 * A part of a page: a serif title with an optional quiet aside and an action
 * at the right (usually a MoreLink), over its content. It sits on a hairline,
 * never in a box. `rule={false}` for the first section under a hero.
 */
export function Section({
  title,
  aside,
  action,
  id,
  rule = true,
  className,
  children,
}: {
  title?: ReactNode
  aside?: ReactNode
  action?: ReactNode
  id?: string
  rule?: boolean
  className?: string
  children: ReactNode
}) {
  const headingId = id ? `${id}-title` : undefined
  return (
    <section
      id={id}
      aria-labelledby={title ? headingId : undefined}
      className={cn(
        "flex min-w-0 scroll-mt-6 flex-col gap-3",
        rule && "border-t border-rule pt-4",
        className
      )}
    >
      {(title || action) && (
        <header className="flex min-h-7 items-baseline gap-x-3 gap-y-1">
          {title && (
            <h2 id={headingId} className="text-title">
              {title}
            </h2>
          )}
          {aside && (
            <span className="min-w-0 truncate text-[13px] text-muted-foreground">
              {aside}
            </span>
          )}
          {action && (
            <div className="ml-auto flex shrink-0 items-center gap-1">
              {action}
            </div>
          )}
        </header>
      )}
      {children}
    </section>
  )
}

/**
 * A named number: a kicker label over the value, and an optional line under
 * it. `display` is the page's one hero; `figure` a secondary number; `body` a
 * number in a list of facts. To make the number lead to its entries, pass a
 * DrillLink as the value: value={<DrillLink to="/transactions" search={…}>…}.
 */
export function Figure({
  label,
  value,
  sub,
  size = "figure",
  align = "start",
  className,
}: {
  label?: ReactNode
  value: ReactNode
  sub?: ReactNode
  size?: "display" | "figure" | "body"
  align?: "start" | "end"
  className?: string
}) {
  const valueClass = cn(
    size === "display" && "text-display",
    size === "figure" && "text-figure",
    size === "body" && "text-base font-medium tabular-nums"
  )
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col",
        size === "display" ? "gap-2" : "gap-1",
        align === "end" && "items-end text-right",
        className
      )}
    >
      {label && <div className="text-kicker">{label}</div>}
      <div className={valueClass}>{value}</div>
      {sub && <div className="text-[13px] text-muted-foreground">{sub}</div>}
    </div>
  )
}

/**
 * How far along something is: a 3px ink line on a hairline track. Over its
 * max, the whole line turns --negative. `marker` puts a tick at a point, such
 * as how far through the month today is.
 */
export function Meter({
  value,
  max,
  marker,
  label,
  className,
}: {
  value: number
  max: number
  /** A tick on the track at this value: today's place in the month. */
  marker?: number
  /** What the meter shows, for screen readers. */
  label?: string
  className?: string
}) {
  const over = max > 0 ? value > max : value > 0
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0
  const markerPct =
    marker !== undefined && max > 0
      ? Math.min(100, Math.max(0, (marker / max) * 100))
      : undefined
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className={cn("relative h-[3px] w-full bg-rule", className)}
    >
      <div
        className={cn("h-full", over ? "bg-negative" : "bg-ink")}
        style={{ width: `${over ? 100 : pct}%` }}
      />
      {markerPct !== undefined && (
        <div
          aria-hidden
          className="absolute -top-1 h-[11px] w-px bg-foreground/60"
          style={{ left: `${markerPct}%` }}
        />
      )}
    </div>
  )
}

/**
 * A number that leads to its entries: quiet until pointed at or focused,
 * then a dotted underline. A typed Link: <DrillLink to search>…</DrillLink>.
 */
export const DrillLink = createLink(
  forwardRef<HTMLAnchorElement, ComponentPropsWithoutRef<"a">>(
    function DrillAnchor({ className, ...props }, ref) {
      return <a ref={ref} {...props} className={cn("drill", className)} />
    }
  )
)

/**
 * The one way to say "see the rest": quiet text with an arrow, leading to the
 * entries, report or page behind what's shown. A typed Link.
 */
export const MoreLink = createLink(
  forwardRef<HTMLAnchorElement, ComponentPropsWithoutRef<"a">>(
    function MoreAnchor({ className, children, ...props }, ref) {
      return (
        <a
          ref={ref}
          {...props}
          className={cn(
            "group/more inline-flex items-center gap-1 rounded-sm text-[13px] whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            className
          )}
        >
          {children}
          <ArrowRightIcon className="size-3.5 transition-transform group-hover/more:translate-x-0.5" />
        </a>
      )
    }
  )
)

type FactProps = {
  label: ReactNode
  value: ReactNode
  meta?: ReactNode
}

const factBase =
  "flex min-h-11 items-center gap-3 border-b border-rule text-sm md:min-h-10"

function FactInner({ label, value, meta }: FactProps) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {meta && (
        <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
          {meta}
        </span>
      )}
      <span className="shrink-0 text-right tabular-nums">{value}</span>
    </>
  )
}

/** A row of facts: label at the left, value (usually Money) at the right. */
export function FactRow({
  className,
  ...fact
}: FactProps & { className?: string }) {
  return (
    <div className={cn(factBase, className)}>
      <FactInner {...fact} />
    </div>
  )
}

/** A FactRow that leads somewhere as a whole: <FactRowLink to search label value />. */
export const FactRowLink = createLink(
  forwardRef<
    HTMLAnchorElement,
    Omit<ComponentPropsWithoutRef<"a">, "children"> & FactProps
  >(function FactRowAnchor({ className, label, value, meta, ...props }, ref) {
    return (
      <a
        ref={ref}
        {...props}
        className={cn(
          factBase,
          "transition-colors hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none",
          className
        )}
      >
        <FactInner label={label} value={value} meta={meta} />
      </a>
    )
  })
)

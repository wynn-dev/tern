import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { CADENCE, dayWeight, renewalsBetween, shortDate } from "./parts"
import type { Renewal } from "./parts"
import type { Subscription, Subscriptions } from "@/shared/subscriptions"
import { Money } from "@/components/money"
import { Button } from "@/components/ui/button"
import { addDays, getLocale } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Days in one page of the strip: five weeks. */
const DAYS = 35

/**
 * Coming up: the next five weeks as a typeset strip of days, each day's
 * expected charges a mark rising from the baseline (taller is more money,
 * across currencies at today's rates, or more charges when a rate is
 * missing). Pick a day, by click, tap or the arrow keys, to read what renews
 * on it below; ‹ › page by five weeks. The first day with a charge starts
 * selected.
 */
export function RenewalStrip({
  data,
  onOpen,
}: {
  data: Subscriptions
  onOpen: (subscription: Subscription) => void
}) {
  const [page, setPage] = useState(0)
  const from = addDays(data.today, page * DAYS)
  const to = addDays(from, DAYS - 1)
  const days = useMemo(
    () => Array.from({ length: DAYS }, (_, i) => addDays(from, i)),
    [from]
  )
  const renewals = useMemo(
    () => renewalsBetween(data.subscriptions, from, to),
    [data.subscriptions, from, to]
  )
  const byDay = useMemo(() => {
    const map = new Map<string, Renewal[]>()
    for (const r of renewals) map.set(r.date, [...(map.get(r.date) ?? []), r])
    return map
  }, [renewals])
  const weight = (date: string) => dayWeight(data, byDay.get(date) ?? [])
  const heaviest = Math.max(1, ...days.map(weight))

  const [selected, setSelected] = useState<string | null>(null)
  const firstWithCharge = renewals[0]?.date ?? from
  const current =
    selected && selected >= from && selected <= to ? selected : firstWithCharge

  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    strip.current
      ?.querySelector<HTMLElement>(`[data-date="${current}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [current])

  function move(date: string) {
    if (date < data.today) return
    if (date < from) setPage((p) => p - 1)
    if (date > to) setPage((p) => p + 1)
    setSelected(date)
    requestAnimationFrame(() =>
      strip.current
        ?.querySelector<HTMLElement>(`[data-date="${date}"]`)
        ?.focus({ preventScroll: true })
    )
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const step =
      e.key === "ArrowRight"
        ? 1
        : e.key === "ArrowLeft"
          ? -1
          : e.key === "Home"
            ? -DAYS
            : e.key === "End"
              ? DAYS
              : 0
    if (!step) return
    e.preventDefault()
    if (e.key === "Home") return move(from)
    if (e.key === "End") return move(to)
    move(addDays(current, step))
  }

  // What the window's renewals add up to, per currency.
  const expected = [
    ...renewals
      .reduce(
        (sums, r) =>
          sums.set(
            r.subscription.currency,
            (sums.get(r.subscription.currency) ?? 0) + r.subscription.amount
          ),
        new Map<string, number>()
      )
      .entries(),
  ]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) =>
      a.currency === data.currency ? -1 : b.currency === data.currency ? 1 : 0
    )
  const chosen = byDay.get(current) ?? []
  const next = renewals.find((r) => r.date > current)?.date

  return (
    <section className="flex flex-col gap-4" aria-labelledby="coming-up">
      <div className="flex items-center gap-3">
        <h2 id="coming-up" className="text-sm font-medium">
          Coming up
        </h2>
        <span className="text-sm text-muted-foreground tabular-nums">
          {shortDate(from, data.today)} – {shortDate(to, data.today)}
          {expected.length > 0 && (
            <span className="hidden sm:inline">
              {" · "}
              {expected.map((t, i) => (
                <span key={t.currency}>
                  {i > 0 && " + "}
                  <Money
                    cents={t.amount}
                    currency={t.currency}
                    className="text-foreground"
                  />
                </span>
              ))}{" "}
              expected
            </span>
          )}
        </span>
        <div className="ml-auto flex items-center">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Earlier"
            disabled={page === 0}
            onClick={() => {
              setPage((p) => p - 1)
              setSelected(null)
            }}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Later"
            onClick={() => {
              setPage((p) => p + 1)
              setSelected(null)
            }}
          >
            <ChevronRightIcon />
          </Button>
        </div>
      </div>

      <div
        ref={strip}
        role="listbox"
        aria-label="Days"
        aria-orientation="horizontal"
        onKeyDown={onKeyDown}
        className="-mx-4 [scrollbar-width:none] overflow-x-auto overscroll-x-contain px-4 md:mx-0 md:px-0"
      >
        <div className="grid min-w-[calc(35*2.5rem)] grid-cols-[repeat(35,minmax(0,1fr))] md:min-w-0">
          {days.map((date, i) => {
            const charges = byDay.get(date) ?? []
            const share = weight(date) / heaviest
            const isSelected = date === current
            const isToday = date === data.today
            const monthStart = i === 0 || date.endsWith("-01")
            return (
              <button
                key={date}
                type="button"
                role="option"
                data-date={date}
                aria-selected={isSelected}
                aria-label={`${longDay(date)}${
                  charges.length
                    ? `, ${charges.length} ${charges.length === 1 ? "renewal" : "renewals"}`
                    : ""
                }`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setSelected(date)}
                className={cn(
                  "group relative flex flex-col items-center pt-5 outline-none",
                  monthStart && i > 0 && "border-l border-border/70"
                )}
              >
                {monthStart && (
                  <span className="absolute top-0 left-1.5 text-xs font-medium whitespace-nowrap text-muted-foreground">
                    {monthName(date)}
                  </span>
                )}
                <span className="flex h-14 w-full items-end justify-center border-b border-border">
                  {charges.length > 0 && (
                    <span
                      aria-hidden
                      className={cn(
                        "w-1.5 rounded-t-full bg-chart-1 transition-[height,opacity]",
                        !isSelected && "opacity-70 group-hover:opacity-100"
                      )}
                      style={{ height: `${Math.max(12, share * 100)}%` }}
                    />
                  )}
                </span>
                <span
                  className={cn(
                    "mt-2 flex size-7 items-center justify-center rounded-full text-[13px] tabular-nums transition-colors group-hover:bg-muted group-focus-visible:ring-2 group-focus-visible:ring-ring",
                    charges.length
                      ? "text-foreground"
                      : "text-muted-foreground",
                    isToday && "font-semibold text-foreground",
                    isSelected &&
                      "bg-foreground text-background group-hover:bg-foreground"
                  )}
                >
                  {Number(date.slice(8))}
                </span>
                <span
                  className={cn(
                    "mt-0.5 text-[10px] text-muted-foreground uppercase",
                    isToday && "text-foreground"
                  )}
                >
                  {isToday ? "today" : weekdayLetter(date)}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      <div aria-live="polite" className="flex max-w-md flex-col">
        <div className="flex items-baseline gap-2 pb-1">
          <h3 className="text-sm font-medium">{longDay(current)}</h3>
          <span className="text-sm text-muted-foreground">
            {inDays(current, data.today)}
          </span>
        </div>
        {chosen.length ? (
          <ul className="flex flex-col">
            {chosen.map(({ subscription: s }) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s)}
                  className="-mx-2 flex w-[calc(100%+1rem)] items-baseline gap-4 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted/60"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {s.name}
                    <span className="text-muted-foreground">
                      {" "}
                      · {CADENCE[s.cadence].label.toLowerCase()}
                    </span>
                  </span>
                  <Money cents={s.amount} currency={s.currency} />
                </button>
              </li>
            ))}
            {chosen.length > 1 &&
              new Set(chosen.map((r) => r.subscription.currency)).size ===
                1 && (
                <li className="flex items-baseline justify-between gap-4 border-t border-border/60 pt-1.5 text-sm">
                  <span className="text-muted-foreground">Expected</span>
                  <Money
                    cents={chosen.reduce(
                      (sum, r) => sum + r.subscription.amount,
                      0
                    )}
                    currency={chosen[0].subscription.currency}
                    className="font-medium"
                  />
                </li>
              )}
          </ul>
        ) : (
          <p className="py-1.5 text-sm text-muted-foreground">
            Nothing renews.
            {next && (
              <>
                {" "}
                <button
                  type="button"
                  className="text-foreground underline-offset-4 hover:underline"
                  onClick={() => move(next)}
                >
                  Next on {shortDate(next, data.today)}
                </button>
              </>
            )}
          </p>
        )}
      </div>
    </section>
  )
}

function fmt(options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(getLocale(), { ...options, timeZone: "UTC" })
}
const at = (date: string) => new Date(`${date}T00:00:00Z`)

function longDay(date: string): string {
  return fmt({ weekday: "long", day: "numeric", month: "long" })
    .format(at(date))
    .replace(",", "")
}

function weekdayLetter(date: string): string {
  return fmt({ weekday: "narrow" }).format(at(date))
}

function monthName(date: string): string {
  return fmt({ month: "long" }).format(at(date))
}

function inDays(date: string, today: string): string {
  const n = Math.round((at(date).getTime() - at(today).getTime()) / 86_400_000)
  if (n === 0) return "today"
  if (n === 1) return "tomorrow"
  return `in ${n} days`
}

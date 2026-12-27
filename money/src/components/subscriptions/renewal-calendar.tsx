import { useRef, useState } from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { combinedTotal, dayWeight, renewalsBetween, shortDate } from "./parts"
import type { KeyboardEvent } from "react"
import type { Subscriptions } from "@/shared/subscriptions"
import { Money } from "@/components/money"
import { RowLink } from "@/components/split"
import { Button } from "@/components/ui/button"
import { addDays, formatMoney, getLocale } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Days on one page: five weeks, from the Monday of this one. */
const DAYS = 35

/**
 * Coming up: the next five weeks as a calendar, each day with what is
 * expected on it. Pick a day, by click, tap or the arrow keys, to read what
 * renews on it below; ‹ › turn five weeks. The first day with a charge
 * starts picked.
 */
export function RenewalCalendar({ data }: { data: Subscriptions }) {
  const { today } = data
  const monday = addDays(today, -((at(today).getUTCDay() + 6) % 7))
  const [page, setPage] = useState(0)
  const [picked, setPicked] = useState<string | null>(null)
  const grid = useRef<HTMLDivElement>(null)

  const from = addDays(monday, page * DAYS)
  const to = addDays(from, DAYS - 1)
  const start = from < today ? today : from
  const days = Array.from({ length: DAYS }, (_, i) => addDays(from, i))
  const renewals = renewalsBetween(data.subscriptions, start, to)
  const on = (date: string) => renewals.filter((r) => r.date === date)
  const day =
    picked && picked >= start && picked <= to
      ? picked
      : (renewals[0]?.date ?? start)
  const chosen = on(day)
  const total = combinedTotal(data)

  function move(date: string) {
    if (date < today) return
    if (date < from) setPage(page - 1)
    if (date > to) setPage(page + 1)
    setPicked(date)
    requestAnimationFrame(() =>
      grid.current
        ?.querySelector<HTMLElement>(`[data-date="${date}"]`)
        ?.focus({ preventScroll: true })
    )
  }
  function onKeyDown(e: KeyboardEvent) {
    const by: Record<string, string | undefined> = {
      ArrowRight: addDays(day, 1),
      ArrowLeft: addDays(day, -1),
      ArrowDown: addDays(day, 7),
      ArrowUp: addDays(day, -7),
      Home: start,
      End: to,
    }
    const next = by[e.key]
    if (!next) return
    e.preventDefault()
    move(next)
  }

  // What these weeks' renewals add up to, per currency.
  const sums = new Map<string, number>()
  for (const { subscription: s } of renewals)
    sums.set(s.currency, (sums.get(s.currency) ?? 0) + s.amount)
  const expected = [...sums].sort(([a], [b]) =>
    a === data.currency ? -1 : b === data.currency ? 1 : 0
  )
  /** A day's charges in one figure where there is one, else how many. */
  const figure = (date: string) => {
    const charges = on(date)
    const [{ subscription: first }] = charges
    if (charges.every((r) => r.subscription.currency === first.currency))
      return formatMoney(
        charges.reduce((sum, r) => sum + r.subscription.amount, 0),
        first.currency,
        { whole: true }
      )
    return total
      ? `≈ ${formatMoney(dayWeight(data, charges), data.currency, { whole: true })}`
      : `${charges.length} charges`
  }
  const turn = (by: number) => {
    setPage(page + by)
    setPicked(null)
  }

  return (
    <section className="mt-7 border-t pt-5" aria-labelledby="coming-up">
      <div className="flex items-center gap-2">
        <h3 id="coming-up" className="text-title">
          Coming up
        </h3>
        <span className="min-w-0 truncate text-[13px] text-muted-foreground tabular-nums">
          {expected.map(([currency, cents], i) => (
            <span key={currency}>
              {i > 0 && " + "}
              <Money cents={cents} currency={currency} />
            </span>
          ))}{" "}
          {expected.length ? "by" : "Until"} {shortDate(to, today)}
        </span>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="icon-sm"
          className="max-md:size-10"
          aria-label="Earlier"
          disabled={page === 0}
          onClick={() => turn(-1)}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="max-md:size-10"
          aria-label="Later"
          onClick={() => turn(1)}
        >
          <ChevronRightIcon />
        </Button>
      </div>
      <div
        ref={grid}
        role="listbox"
        aria-label="Days"
        onKeyDown={onKeyDown}
        className="mt-2 grid grid-cols-7 gap-px"
      >
        {days.slice(0, 7).map((date) => (
          <span
            key={date}
            aria-hidden
            className="pb-1 pl-2 text-[11px] text-muted-foreground"
          >
            {format(date, { weekday: "short" })}
          </span>
        ))}
        {days.map((date, i) => {
          const charges = on(date)
          return (
            <button
              key={date}
              type="button"
              role="option"
              data-date={date}
              disabled={date < today}
              aria-selected={date === day}
              aria-label={`${long(date)}${
                charges.length
                  ? `, ${charges.length} ${charges.length === 1 ? "renewal" : "renewals"}, ${figure(date)}`
                  : ""
              }`}
              tabIndex={date === day ? 0 : -1}
              onClick={() => setPicked(date)}
              className={cn(
                "flex h-12 min-w-0 flex-col items-start rounded-md px-2 py-1 text-left text-[13px] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset disabled:opacity-40 max-md:px-1.5",
                date === day ? "bg-selected" : "enabled:hover:bg-accent/60",
                !charges.length && "text-muted-foreground"
              )}
            >
              <span
                className={cn(
                  "leading-5",
                  date === today && "font-semibold text-brand"
                )}
              >
                {i === 0 || date.endsWith("-01")
                  ? format(date, { day: "numeric", month: "short" })
                  : Number(date.slice(8))}
              </span>
              {charges.length > 0 && (
                <span className="max-w-full truncate text-[12px] font-medium">
                  {figure(date)}
                </span>
              )}
            </button>
          )
        })}
      </div>
      <div aria-live="polite" className="-mx-4 mt-3">
        <h4 className="px-4 pb-1 text-[12px] text-muted-foreground">
          {long(day)}, {inDays(day, today)}
          {!chosen.length && ". Nothing renews."}
        </h4>
        {chosen.map(({ subscription: s }) => (
          <RowLink
            key={s.id}
            data-row={undefined}
            to="/subscriptions"
            search={{ s: s.id }}
            className="pl-2"
            name={s.name}
            value={<Money cents={s.amount} currency={s.currency} />}
          />
        ))}
      </div>
    </section>
  )
}

const at = (date: string) => new Date(`${date}T00:00:00Z`)
const format = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(getLocale(), { ...options, timeZone: "UTC" }).format(
    at(date)
  )
const long = (date: string) =>
  format(date, { weekday: "long", day: "numeric", month: "long" }).replace(
    ",",
    ""
  )

function inDays(date: string, today: string): string {
  const n = Math.round((at(date).getTime() - at(today).getTime()) / 86_400_000)
  return n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`
}

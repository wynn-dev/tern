import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { combinedTotal, dayWeight, renewalsBetween, shortDate } from "./parts"
import type { Renewal } from "./parts"
import type { Subscriptions } from "@/shared/subscriptions"
import { Money } from "@/components/money"
import { Button } from "@/components/ui/button"
import { addDays, formatMoney, getLocale } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Days on one page: five weeks, from the Monday of this one. */
const DAYS = 35

/**
 * Coming up: the next five weeks as a calendar, each day with what renews on
 * it and what that comes to. A narrow page has room for the sums alone, under
 * the list that names them.
 */
export function RenewalCalendar({ data }: { data: Subscriptions }) {
  const { today } = data
  const [page, setPage] = useState(0)
  const monday = addDays(today, -((at(today).getUTCDay() + 6) % 7))
  const from = addDays(monday, page * DAYS)
  const to = addDays(from, DAYS - 1)
  const days = Array.from({ length: DAYS }, (_, i) => addDays(from, i))
  const renewals = renewalsBetween(
    data.subscriptions,
    from < today ? today : from,
    to
  )
  // What these weeks' renewals add up to, per currency.
  const sums = new Map<string, number>()
  for (const { subscription: s } of renewals)
    sums.set(s.currency, (sums.get(s.currency) ?? 0) + s.amount)
  const expected = [...sums].sort(([a], [b]) =>
    a === data.currency ? -1 : b === data.currency ? 1 : 0
  )
  return (
    <section className="mt-7 border-t pt-5" aria-labelledby="coming-up">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <h3 id="coming-up" className="shrink-0 text-title">
            Coming up
          </h3>
          <span className="text-[13px] text-muted-foreground tabular-nums">
            {expected.map(([currency, cents], i) => (
              <span key={currency}>
                {i > 0 && " + "}
                <Money cents={cents} currency={currency} />
              </span>
            ))}{" "}
            <span className="whitespace-nowrap">
              {expected.length ? "by" : "Nothing by"} {shortDate(to, today)}
            </span>
          </span>
        </div>
        {(
          [
            ["Earlier", -1, ChevronLeftIcon],
            ["Later", 1, ChevronRightIcon],
          ] as const
        ).map(([label, by, Icon]) => (
          <Button
            key={label}
            variant="ghost"
            size="icon-sm"
            className="max-md:size-10"
            aria-label={`${label} five weeks`}
            disabled={page + by < 0}
            onClick={() => setPage(page + by)}
          >
            <Icon />
          </Button>
        ))}
      </div>
      <ol className="mt-2 grid grid-cols-7">
        {days.slice(0, 7).map((date) => (
          <li
            key={date}
            aria-hidden
            className="pb-1.5 text-[11px] text-muted-foreground"
          >
            {format(date, { weekday: "short" })}
          </li>
        ))}
        {days.map((date, i) => {
          const charges = renewals.filter((r) => r.date === date)
          return (
            <li
              key={date}
              className={cn(
                "min-h-14 min-w-0 border-t pt-1.5 pr-2 pb-2 text-[12px] leading-[18px] tabular-nums max-md:min-h-12 max-md:pr-1",
                date < today && "opacity-40"
              )}
            >
              <time
                dateTime={date}
                className={cn(
                  "text-[13px]",
                  date === today
                    ? "font-semibold"
                    : !charges.length && "text-muted-foreground"
                )}
              >
                {i === 0 || date.endsWith("-01")
                  ? format(date, { day: "numeric", month: "short" })
                  : Number(date.slice(8))}
              </time>
              {charges.map(({ subscription: s }) => (
                <Link
                  key={s.id}
                  to="/subscriptions"
                  search={{ s: s.id }}
                  className="hidden truncate rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand @lg:block"
                >
                  {s.name}
                </Link>
              ))}
              {charges.length > 0 && (
                <span className="block font-medium max-md:text-[11px]">
                  <span className="@max-xs:hidden">
                    {dayTotal(data, charges)}
                  </span>
                  <span className="hidden @max-xs:block">
                    {dayTotal(data, charges, true)}
                  </span>
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** A day's charges in one figure where there is one, else how many; `whole`, without cents, for the narrowest cells. */
function dayTotal(data: Subscriptions, charges: Renewal[], whole = false) {
  const { currency } = charges[0].subscription
  if (charges.every((r) => r.subscription.currency === currency))
    return formatMoney(
      charges.reduce((sum, r) => sum + r.subscription.amount, 0),
      currency,
      { whole }
    )
  return combinedTotal(data)
    ? `≈${whole ? "" : " "}${formatMoney(dayWeight(data, charges), data.currency, { whole: true })}`
    : `${charges.length} charges`
}

const at = (date: string) => new Date(`${date}T00:00:00Z`)
const format = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(getLocale(), { ...options, timeZone: "UTC" }).format(
    at(date)
  )

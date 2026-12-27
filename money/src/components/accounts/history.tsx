import { useAccountSearch } from "./search"
import { Money } from "@/components/money"
import { ChevronDownIcon } from "lucide-react"
import { RANGES, inRange, movement } from "./presentation"
import type { Range } from "./presentation"
import type { AccountValue } from "@/shared/types"
import { formatDate, formatMoney, formatPercent } from "@/lib/format"
import { AreaTrend } from "@/components/charts"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

/** A chart point pins the closing observation. The opening and closing menus
 * also let keyboard and touch users choose any two dates in the plotted range. */
export function AccountHistory({
  points,
  currency,
  snapshots,
  listed,
  onEntries,
}: {
  points: AccountValue[]
  currency: string
  snapshots: boolean
  /** The dates the list beside this is held to; null when no list is in sight. */
  listed: { from?: string; to?: string } | null
  onEntries: (dates: { from?: string; to?: string }) => void
}) {
  const { search, update } = useAccountSearch()
  const { historyRange, opening: start, closing: end } = search
  const range =
    !snapshots && historyRange === "All" ? "1Y" : (historyRange ?? "3M")
  if (points.length < 2) return null
  const shown = inRange(points, range)
  const last = shown.find((p) => p.date === end) ?? shown.at(-1)
  const first =
    shown.find((p) => p.date === start && last && p.date < last.date) ??
    shown.at(0)
  const change = first && last && movement(first, last)
  const held =
    !!change &&
    listed?.from === change.entries.from &&
    listed.to === change.entries.to
  const label = snapshots ? "Value" : "Balance"
  const delta = (point: AccountValue) => {
    const diff = first && movement(first, point)
    if (!diff) return []
    return [
      {
        label: `Since ${formatDate(first.date)}`,
        value: formatMoney(diff.change, currency, { signed: true }),
      },
    ]
  }
  return (
    <section className="min-w-0 space-y-3" aria-label={`${label} history`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-title">{label} history</h2>
        <ToggleGroup
          type="single"
          size="sm"
          value={range}
          aria-label="History range"
          onValueChange={(next) => {
            if (!next) return
            void update({
              historyRange: next as Range,
              opening: undefined,
              closing: undefined,
            })
          }}
        >
          {RANGES.filter((item) => snapshots || item !== "All").map((item) => (
            <ToggleGroupItem key={item} value={item} className="h-9 px-2">
              {item}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {change && first && last ? (
        <>
          <AreaTrend<AccountValue>
            data={shown}
            x="date"
            xFormat={range === "1M" || range === "3M" ? "date" : "month"}
            series={[{ key: "value", label }]}
            currency={currency}
            height={160}
            fill={false}
            baseline="auto"
            curve="linear"
            tooltipLabel={(d) => formatDate(String(d))}
            tooltipExtra={delta}
            onPointClick={(point) => {
              void update({
                opening: point.date <= first.date ? undefined : start,
                closing: point.date === shown[0].date ? undefined : point.date,
              })
            }}
          />
          <div className="grid grid-cols-2 items-center gap-x-4 gap-y-2 border-y border-rule py-3 text-sm tabular-nums sm:flex sm:flex-wrap sm:gap-x-5">
            <Observation
              label="Opening date"
              options={shown.filter((p) => p.date < last.date)}
              point={first}
              currency={currency}
              onSelect={(opening) => void update({ opening })}
            />
            <Observation
              label="Closing date"
              options={shown.filter((p) => p.date > first.date)}
              point={last}
              currency={currency}
              onSelect={(closing) => void update({ closing })}
            />
            <div aria-live="polite" className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                {snapshots ? "Change, not return" : "Balance change"}
              </span>
              <span className="font-medium">
                <Money
                  cents={change.change}
                  currency={currency}
                  signed
                  className="text-inherit"
                />
                {snapshots && change.share !== null && (
                  <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                    {formatPercent(change.share, { signed: true, digits: 1 })}
                  </span>
                )}
              </span>
            </div>
            <Button
              className="justify-self-end sm:ml-auto"
              variant="outline"
              onClick={() =>
                onEntries(
                  held ? { from: undefined, to: undefined } : change.entries
                )
              }
            >
              {held
                ? "List all dates"
                : listed
                  ? "List only these dates"
                  : snapshots
                    ? "See activity"
                    : "See entries"}
            </Button>
          </div>
        </>
      ) : (
        <p className="py-4 text-sm text-muted-foreground">
          {first
            ? `Only ${formatDate(first.date)}: ${formatMoney(first.value, currency)}.`
            : "No dated values in this range."}{" "}
          Choose a longer range to compare.
        </p>
      )}
    </section>
  )
}

function Observation({
  label,
  options,
  point,
  currency,
  onSelect,
}: {
  label: string
  options: AccountValue[]
  point: AccountValue
  currency: string
  onSelect: (date: string) => void
}) {
  return (
    <label className="relative flex w-fit flex-col gap-1 rounded-sm focus-within:ring-2 focus-within:ring-ring hover:underline">
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        {formatDate(point.date)} <ChevronDownIcon className="size-3" />
      </span>
      <Money cents={point.value} currency={currency} />
      <select
        aria-label={label}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
        value={point.date}
        onChange={(event) => onSelect(event.target.value)}
      >
        {options.map((p) => (
          <option key={p.date} value={p.date}>
            {formatDate(p.date)}, {formatMoney(p.value, currency)}
          </option>
        ))}
      </select>
    </label>
  )
}

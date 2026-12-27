import { useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { entries } from "./month-review"
import type { SpendingByDay } from "@/shared/reports"
import { addDays, firstDay, formatDate, formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"

// Plot actual daily totals, including falls on refund days. A step, not a
// curve, keeps yesterday's close unchanged until the next day's activity.
export function MonthChart({
  data,
  currency,
  compare,
  day,
  onPreview,
  onSelect,
}: {
  data: SpendingByDay
  currency: string
  compare: boolean
  day: number
  onPreview: (day: number | null) => void
  onSelect: (day: number) => void
}) {
  const navigate = useNavigate()
  const current = data.current.days
  const count = current.length
  const previous = compare ? data.previous.days.slice(0, count) : []
  const low = Math.min(...current, ...previous)
  const high = Math.max(...current, ...previous)
  const [dragging, setDragging] = useState(false)
  if (count < 2 || high === low) return null

  const x = (index: number) => (index * 100) / (count - 1)
  const y = (value: number) => ((high - value) * 100) / (high - low)
  const path = (days: number[]) =>
    days.map((v, i) => `${i ? `H${x(i)}V` : "M0 "}${y(v)}`).join(" ")
  const index = day - 1
  const date = addDays(firstDay(data.current.month), index)
  const money = (value: number) => formatMoney(value, currency)
  const prior = previous[index]
  const ticks = Math.min(count - 1, 4)
  const marks = [high, low]
  const labels = marks.map((value) =>
    formatMoney(value, currency, { compact: true })
  )
  // In a quiet month even the high and low may round to the same tick.
  const distinct = new Set(labels).size === labels.length

  return (
    <div
      className={cn(
        "relative mt-6 mr-3 mb-9 h-36 text-[12px] text-muted-foreground tabular-nums select-none has-focus-visible:outline-2 has-focus-visible:outline-offset-8 has-focus-visible:outline-ring @md:h-52",
        distinct ? "ml-[4.5rem]" : "ml-3"
      )}
    >
      {marks.map((value, i) => (
        <div
          key={value}
          className="absolute w-full border-t border-chart-grid"
          style={{ top: `${y(value)}%` }}
        >
          {distinct && (
            <span className="absolute right-full -translate-y-1/2 pr-2.5 whitespace-nowrap">
              {labels[i]}
            </span>
          )}
        </div>
      ))}
      <svg
        aria-hidden
        className="absolute size-full overflow-visible"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        fill="none"
        strokeLinejoin="round"
      >
        {previous.length > 0 && (
          <path
            d={path(previous)}
            stroke="var(--chart-muted)"
            strokeWidth="1.5"
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
        <path
          d={path(current)}
          stroke="var(--chart-ink)"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {Array.from({ length: ticks + 1 }, (_, i) =>
        Math.round((i * (count - 1)) / ticks)
      ).map((i) => (
        <span
          key={i}
          style={{ left: `${x(i)}%` }}
          className={cn(
            "absolute top-full mt-3 -translate-x-1/2",
            i === index && "font-medium text-foreground"
          )}
        >
          {i + 1}
        </span>
      ))}
      <div
        aria-hidden
        className="absolute -inset-y-2 border-l border-foreground/25"
        style={{ left: `${x(index)}%` }}
      />
      {prior !== undefined && (
        <span
          className="absolute size-2 -translate-1/2 rounded-full border-[1.5px] border-chart-muted bg-background"
          style={{ left: `${x(index)}%`, top: `${y(prior)}%` }}
        />
      )}
      <span
        className="absolute size-3 -translate-1/2 rounded-full border-2 border-background bg-chart-ink"
        style={{ left: `${x(index)}%`, top: `${y(current[index])}%` }}
      />
      <input
        type="range"
        min={1}
        max={count}
        value={day}
        aria-label="Spending through date"
        aria-valuetext={`${formatDate(date)}, ${money(current[index])}${prior !== undefined ? `, versus ${money(prior)} last month` : ""}`}
        className="absolute -inset-x-2 -top-3 h-[calc(100%+3rem)] w-[calc(100%+1rem)] cursor-ew-resize appearance-none bg-transparent opacity-0"
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            void navigate({
              to: "/transactions",
              search: entries(firstDay(data.current.month), date),
            })
          }
        }}
        onPointerDown={() => setDragging(true)}
        onPointerUp={(e) => {
          setDragging(false)
          onSelect(e.currentTarget.valueAsNumber)
        }}
        onPointerCancel={() => {
          setDragging(false)
          onPreview(null)
        }}
        onChange={(e) => {
          if (dragging) onPreview(e.currentTarget.valueAsNumber)
          else onSelect(e.currentTarget.valueAsNumber)
        }}
      />
    </div>
  )
}

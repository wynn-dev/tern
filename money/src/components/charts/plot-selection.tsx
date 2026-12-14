import { usePlotArea } from "recharts"
import type { Series, XFormat } from "./common"
import { defaultTooltipLabel } from "./common"
import { formatMoney } from "@/lib/format"

/** A single tab stop over the actual plot, including zero and tiny bars. Lines
 * land on the two edges; bars land in the middle of equally sized bands. */
export function PlotSelection<T extends Record<string, unknown>>({
  data,
  index,
  mode,
  label,
  category,
  series,
  currency,
  format,
  tooltipLabel,
  onSelect,
}: {
  data: T[]
  index: number
  mode: "line" | "columns" | "ranked"
  label?: string
  category: keyof T & string
  series: Series[]
  currency: string
  format: XFormat
  tooltipLabel?: (value: string | number) => string
  onSelect: (row: T) => void
}) {
  const plot = usePlotArea()
  const row = data[index]
  if (!plot || !row) return null
  const { x, y, width, height } = plot
  const last = data.length - 1
  const vertical = mode === "ranked"
  const fraction =
    mode === "line" && last ? index / last : (index + 0.5) / data.length
  const dx = x + width * fraction
  const dy = y + height * fraction
  const select = (i: number) => {
    const next = Math.max(0, Math.min(last, i))
    if (next !== index) onSelect(data[next])
  }
  const selectAt = (event: React.PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const offset = vertical
      ? (event.clientY - rect.top) / rect.height
      : (event.clientX - rect.left) / rect.width
    select(
      mode === "line"
        ? Math.round(offset * last)
        : Math.floor(offset * data.length)
    )
  }
  const value = row[category] as string | number
  const text = [
    tooltipLabel ? tooltipLabel(value) : defaultTooltipLabel(format, value),
  ]
  for (const s of series) {
    const amount = row[s.key]
    if (typeof amount === "number")
      text.push(`${s.label} ${formatMoney(amount, currency)}`)
  }
  return (
    <g>
      {mode === "line" ? (
        <line
          x1={dx}
          x2={dx}
          y1={y}
          y2={y + height}
          stroke="var(--chart-ink)"
          strokeDasharray="3 3"
        />
      ) : (
        <rect
          x={vertical ? x : dx - width / data.length / 2}
          y={vertical ? dy - height / data.length / 2 : y}
          width={vertical ? width : width / data.length}
          height={vertical ? height / data.length : height}
          fill="var(--foreground)"
          fillOpacity={0.05}
        />
      )}
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        fill="transparent"
        role="slider"
        tabIndex={0}
        aria-label={label ?? series.map((s) => s.label).join(" and ")}
        aria-valuemin={1}
        aria-valuemax={data.length}
        aria-valuenow={index + 1}
        aria-valuetext={text.join(", ")}
        aria-orientation={vertical ? "vertical" : "horizontal"}
        className="pointer-events-auto cursor-crosshair touch-pan-y outline-none focus-visible:stroke-ring focus-visible:stroke-2"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          event.currentTarget.focus({ preventScroll: true })
          if (event.pointerType !== "touch") selectAt(event)
        }}
        onPointerMove={(event) => {
          if (
            event.currentTarget.hasPointerCapture(event.pointerId) &&
            event.buttons === 1
          )
            selectAt(event)
        }}
        onPointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            selectAt(event)
        }}
        onKeyDown={(event) => {
          const targets: Record<string, number> = {
            ArrowLeft: index - 1,
            ArrowRight: index + 1,
            ArrowUp: index + (vertical ? -1 : 1),
            ArrowDown: index + (vertical ? 1 : -1),
            Home: 0,
            End: last,
          }
          if (!Object.hasOwn(targets, event.key)) return
          event.preventDefault()
          select(targets[event.key])
        }}
      />
    </g>
  )
}

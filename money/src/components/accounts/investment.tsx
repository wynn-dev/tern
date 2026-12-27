import { useAccountSearch } from "./search"
import { Money } from "@/components/money"
import { ChevronRightIcon } from "lucide-react"
import { allocation } from "./presentation"
import type { AccountValue, AssetClass, Holding } from "@/shared/types"
import { cn } from "@/lib/utils"
import {
  currencyDigits,
  formatDate,
  formatMoney,
  formatPercent,
  formatQuantity,
} from "@/lib/format"
import { EmptyState } from "@/components/states"

const CLASSES: [AssetClass, string][] = [
  ["stock", "Stocks"],
  ["etf", "ETFs"],
  ["bond", "Bonds"],
  ["cash", "Cash"],
  ["other", "Other"],
]

function price(amount: number, currency: string) {
  return formatMoney(
    Math.round(amount * 10 ** currencyDigits(currency)),
    currency
  )
}

/** Filter by asset class without changing the denominator of the weights. */
export function Holdings({
  rows,
  currency,
  valuation,
}: {
  rows: Holding[]
  currency: string
  valuation?: AccountValue
}) {
  const { search, update } = useAccountSearch()
  if (!rows.length) return <EmptyState title="No holdings reported" />
  const { total, asOf, weight } = allocation(rows)
  const classes = CLASSES.flatMap(([key, label]) => {
    const group = rows.filter((h) => h.assetClass === key)
    return group.length
      ? [{ key, label, value: group.reduce((sum, h) => sum + h.value, 0) }]
      : []
  })
  const active =
    asOf && classes.length > 1
      ? classes.find((c) => c.key === search.asset)
      : undefined
  const shown = rows
    .filter((h) => !active || h.assetClass === active.key)
    .sort(
      (a, b) =>
        Number(a.assetClass === "cash") - Number(b.assetClass === "cash") ||
        b.value - a.value
    )
  const pnl = rows.some((h) => h.unrealizedPnl !== null)
  const columns = cn(
    "grid grid-cols-[minmax(0,1fr)_auto_4rem] items-center gap-x-3 tabular-nums",
    pnl
      ? "@3xl:grid-cols-[minmax(0,1fr)_5.5rem_7rem_8rem_9rem_4rem]"
      : "@3xl:grid-cols-[minmax(0,1fr)_5.5rem_7rem_8rem_4rem]"
  )
  return (
    <section className="@container min-w-0 text-sm" aria-label="Holdings">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3">
        <p className="text-title">
          {asOf ? (
            <>Holdings on {formatDate(asOf)}</>
          ) : (
            "Holdings from different dates"
          )}
        </p>
        {asOf && (
          <span className="text-figure">
            <Money cents={total} currency={currency} />
          </span>
        )}
      </div>
      {valuation &&
        asOf &&
        valuation.date === asOf &&
        valuation.value !== total && (
          <p className="mb-3 text-[13px] text-muted-foreground">
            Account value less reported holdings:{" "}
            <Money
              cents={valuation.value - total}
              currency={currency}
              signed
              className="text-inherit"
            />
            . Weights use holdings only.
          </p>
        )}
      {asOf && classes.length > 1 && (
        <div
          role="group"
          aria-label="Filter by asset class"
          className="mb-4 grid grid-cols-2 gap-x-4 gap-y-1 @lg:flex @lg:gap-6"
        >
          {classes.map(({ key, label, value }) => (
            <button
              key={key}
              type="button"
              aria-pressed={active?.key === key}
              onClick={() =>
                void update({ asset: active?.key === key ? undefined : key })
              }
              className={cn(
                "group flex min-w-0 flex-1 flex-col items-stretch gap-1 border-t-2 py-2 text-left outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring",
                active?.key === key && "border-ink"
              )}
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-1 text-xs text-muted-foreground">
                <span className="group-aria-pressed:text-foreground">
                  {label}
                </span>
                {total > 0 && (
                  <span>{formatPercent(value / total, { digits: 1 })}</span>
                )}
              </span>
              <span className="tabular-nums">
                <Money cents={value} currency={currency} />
              </span>
            </button>
          ))}
        </div>
      )}
      {active && (
        <button
          type="button"
          onClick={() => void update({ asset: undefined })}
          className="mb-1 min-h-9 text-[13px] underline underline-offset-4"
        >
          Show all {rows.length} holdings
        </button>
      )}
      <div
        aria-hidden
        className={cn(columns, "border-b pb-2 text-right text-kicker")}
      >
        <span className="text-left">Holding</span>
        <span className="hidden @3xl:block">Quantity</span>
        <span className="hidden @3xl:block">Price</span>
        <span>Value in {currency}</span>
        {pnl && <span className="hidden @3xl:block">Unrealised P/L</span>}
        <span>Weight</span>
      </div>
      {shown.map((h, index) => {
        const cash = h.assetClass === "cash"
        const share = weight(h)
        const name = cash ? `${h.currency} cash` : h.symbol
        const quantity = cash
          ? price(h.quantity, h.currency)
          : formatQuantity(h.quantity, 8)
        const unit = price(h.price, h.currency)
        const pl =
          h.unrealizedPnl === null
            ? null
            : formatMoney(h.unrealizedPnl, currency, {
                signed: true,
                symbol: false,
              })
        const percentage =
          h.costBasis && h.costBasis > 0 && h.unrealizedPnl !== null
            ? formatPercent(h.unrealizedPnl / h.costBasis, {
                signed: true,
                digits: 1,
              })
            : null
        return (
          <details
            key={`${h.symbol}-${h.currency}-${index}`}
            className="group scroll-my-24 border-b border-rule"
          >
            <summary
              className={cn(
                columns,
                "cursor-pointer list-none py-2.5 text-right outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
              )}
            >
              <span className="flex min-w-0 items-center gap-2 text-left">
                <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground group-open:rotate-90" />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{name}</span>
                  {!cash && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {h.name}
                    </span>
                  )}
                </span>
              </span>
              <span className="hidden @3xl:block">
                <span className="sr-only">Quantity </span>
                {quantity}
              </span>
              <span className="hidden @3xl:block">
                {!cash && (
                  <>
                    <span className="sr-only">Price </span>
                    {unit}
                  </>
                )}
              </span>
              <span>
                <span className="sr-only">Value in {currency} </span>
                <Money cents={h.value} currency={currency} symbol={false} />
              </span>
              {pnl && (
                <span className="hidden @3xl:block">
                  <span className="sr-only">Unrealised profit or loss </span>
                  {pl ?? "—"}
                  {percentage && (
                    <span className="ml-1.5 text-xs text-muted-foreground">
                      {percentage}
                    </span>
                  )}
                </span>
              )}
              <span className="flex flex-col items-end gap-1">
                <span className="sr-only">Weight </span>
                {share === null ? "—" : formatPercent(share, { digits: 1 })}
                {share !== null && share >= 0 && share <= 1 && (
                  <span aria-hidden className="h-[3px] w-full bg-rule">
                    <span
                      className="block h-full bg-ink"
                      style={{ width: `${share * 100}%` }}
                    />
                  </span>
                )}
              </span>
            </summary>
            <div className="space-y-3 bg-muted/40 p-4 tabular-nums">
              <p>
                {cash ? name : h.name || h.symbol} on {formatDate(h.asOf)}
              </p>
              <dl className="grid grid-cols-2 gap-3 wrap-anywhere @2xl:flex @2xl:flex-wrap @2xl:gap-x-8">
                <Figure label={cash ? "Cash" : "Quantity"} value={quantity} />
                {!cash && (
                  <Figure label={`Unit price in ${h.currency}`} value={unit} />
                )}
                <Figure
                  label="Reported value"
                  value={formatMoney(h.value, currency)}
                />
                {!cash && (
                  <>
                    <Figure
                      label="Cost basis"
                      value={
                        h.costBasis === null
                          ? "Not reported"
                          : formatMoney(h.costBasis, currency)
                      }
                    />
                    <Figure
                      label="Unrealised P/L"
                      value={
                        h.unrealizedPnl === null
                          ? "Not reported"
                          : `${formatMoney(h.unrealizedPnl, currency, { signed: true })}${percentage ? ` (${percentage})` : ""}`
                      }
                    />
                  </>
                )}
              </dl>
              {asOf && (
                <p className="border-t pt-3 text-muted-foreground">
                  Other holdings{" "}
                  <Money cents={total - h.value} currency={currency} />, with{" "}
                  {name}{" "}
                  <span className="font-medium text-foreground">
                    <Money cents={total} currency={currency} />
                  </span>
                </p>
              )}
            </div>
          </details>
        )
      })}
    </section>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1">{value}</dd>
    </div>
  )
}

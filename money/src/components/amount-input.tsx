import { useState } from "react"
import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"
import { currencySymbol, formatAmountInput, parseAmount } from "@/lib/format"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

export type Direction = "outflow" | "inflow"

/**
 * A transaction amount: an Outflow / Inflow toggle in front of a plain number
 * field, with the currency's symbol at the end. The person types an unsigned
 * number ("42.10", "1,200", "12,50"); onChange gets signed minor units
 * (outflow negative), or null while the field is empty or not a number, in
 * which case the field is marked invalid once it loses focus.
 */
export function AmountInput({
  value,
  onChange,
  currency,
  defaultDirection = "outflow",
  id,
  name,
  disabled,
  autoFocus,
  onBlur,
  invalid,
  className,
}: {
  /** Signed minor units; null for empty. */
  value: number | null
  onChange: (value: number | null) => void
  currency: string
  /** The toggle's side while the amount is empty or zero. */
  defaultDirection?: Direction
  id?: string
  name?: string
  disabled?: boolean
  autoFocus?: boolean
  onBlur?: () => void
  /** Marks the field invalid from outside, e.g. a form's own validation. */
  invalid?: boolean
  className?: string
}) {
  const [direction, setDirection] = useState<Direction>(
    value ? (value < 0 ? "outflow" : "inflow") : defaultDirection
  )
  const [text, setText] = useState(() =>
    value === null ? "" : formatAmountInput(value, currency)
  )
  const [touched, setTouched] = useState(false)

  // `shown` is the last value this field emitted or received. A different
  // value comes from outside (a form reset, another record): show it.
  const [shown, setShown] = useState(value)
  const [shownCurrency, setShownCurrency] = useState(currency)
  if (value !== shown || shownCurrency !== currency) {
    setShownCurrency(currency)
    setShown(value)
    setText(value === null ? "" : formatAmountInput(value, currency))
    if (value) setDirection(value < 0 ? "outflow" : "inflow")
  }

  const parsed = parseAmount(text, currency)
  const signed = (amount: number | null, side: Direction) =>
    amount === null ? null : side === "outflow" ? -amount : amount

  const emit = (next: number | null) => {
    setShown(next)
    onChange(next)
  }

  return (
    <InputGroup
      data-disabled={disabled}
      className={cn("h-11 md:h-10", className)}
    >
      <InputGroupAddon align="inline-start" className="py-0 pl-1">
        <ToggleGroup
          type="single"
          size="sm"
          spacing={0}
          value={direction}
          disabled={disabled}
          aria-label="Direction"
          onValueChange={(next) => {
            if (next !== "outflow" && next !== "inflow") return
            setDirection(next)
            emit(signed(parsed, next))
          }}
          className="rounded-md bg-muted p-0.5"
        >
          {(["outflow", "inflow"] as const).map((side) => (
            <ToggleGroupItem
              key={side}
              value={side}
              className="h-8 rounded-md! text-xs text-muted-foreground hover:bg-transparent data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-xs data-[state=on]:hover:bg-background md:h-7"
            >
              {side === "outflow" ? "Outflow" : "Inflow"}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        name={name}
        aria-label="Amount"
        inputMode="decimal"
        autoComplete="off"
        placeholder={formatAmountInput(0, currency)}
        disabled={disabled}
        autoFocus={autoFocus}
        value={text}
        aria-invalid={invalid || (touched && text !== "" && parsed === null)}
        onChange={(event) => {
          const next = event.target.value
          setText(next)
          emit(signed(parseAmount(next, currency), direction))
        }}
        onBlur={() => {
          setTouched(true)
          if (parsed !== null) setText(formatAmountInput(parsed, currency))
          onBlur?.()
        }}
        className="text-right font-medium tabular-nums md:text-base"
      />
      <InputGroupAddon align="inline-end">
        <InputGroupText title={currency}>
          {currencySymbol(currency)}
        </InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  )
}

/** A plan has no transaction direction. Keep raw text while editing; the
 * caller decides whether a blank, zero or negative amount is appropriate. */
export function PlanInput({
  currency,
  ...props
}: ComponentProps<"input"> & { currency: string }) {
  return (
    <InputGroup className="h-11">
      <InputGroupInput
        inputMode="decimal"
        autoComplete="off"
        placeholder={formatAmountInput(0, currency)}
        onFocus={(e) => e.currentTarget.select()}
        className="text-right font-medium tabular-nums md:text-lg"
        {...props}
      />
      <InputGroupAddon align="inline-end" className="pr-3">
        {currency}
      </InputGroupAddon>
    </InputGroup>
  )
}

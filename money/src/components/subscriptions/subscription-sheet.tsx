import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ChevronDownIcon } from "lucide-react"
import { toast } from "sonner"
import { CADENCE, currencyChoices, renewalsBetween, shortDate } from "./parts"
import { useCreateSubscription, useUpdateSubscription } from "./queries"
import { cadences } from "@/shared/subscriptions"
import type {
  Cadence,
  Subscription,
  SubscriptionPatch,
} from "@/shared/subscriptions"
import { useEditorLayout, watchEditor } from "@/embedded/editor-layout"
import { embedded } from "@/lib/platform"
import { Money } from "@/components/money"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { queries } from "@/lib/api"
import {
  addDays,
  currencyDigits,
  formatAmountInput,
  formatDate,
  parseAmount,
} from "@/lib/format"

/**
 * One subscription, to read and change in place: a right Sheet on a
 * desktop, a Drawer on a phone, over the page so its place is kept. With no
 * `subscription` it adds one. Editing shows what comes next (expected) and,
 * for one found in the transactions, the real charges behind it.
 */
export function SubscriptionSheet({
  open,
  onOpenChange,
  subscription,
  today,
  onStop,
  onRestore,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The subscription to edit; null to add one. */
  subscription: Subscription | null
  today: string
  onStop: (s: Subscription) => void
  onRestore: (s: Subscription) => void
}) {
  const isMobile = useEditorLayout(open)
  // Keep showing the last one while the sheet animates closed.
  const [shown, setShown] = useState(subscription)
  if (subscription && subscription !== shown) setShown(subscription)
  const editing = open ? subscription : (subscription ?? shown)
  // A fresh form each time it opens, not as it closes.
  const [opened, setOpened] = useState({ open, count: 0 })
  if (open !== opened.open)
    setOpened({ open, count: opened.count + Number(open) })
  const title = editing ? editing.name : "New subscription"
  const description = editing
    ? editing.active
      ? editing.accountName
        ? `Found in ${editing.accountName}`
        : "Added by you"
      : "Not tracked"
    : "Track something you pay for regularly."
  const body = (
    <SubscriptionForm
      key={`${editing?.id ?? "new"}-${opened.count}`}
      subscription={editing}
      today={today}
      onDone={() => onOpenChange(false)}
      onStop={(s) => {
        onOpenChange(false)
        onStop(s)
      }}
      onRestore={onRestore}
    />
  )
  if (isMobile)
    return (
      <Drawer
        open={open}
        repositionInputs={!embedded}
        onOpenChange={onOpenChange}
      >
        <DrawerContent className="max-h-[92svh]">
          <DrawerHeader className="pb-1 text-left">
            <DrawerTitle className="truncate">{title}</DrawerTitle>
            <DrawerDescription>{description}</DrawerDescription>
          </DrawerHeader>
          {body}
        </DrawerContent>
      </Drawer>
    )
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className="w-full gap-0 sm:max-w-[420px]"
        onOpenAutoFocus={(e) => {
          if (subscription) e.preventDefault()
        }}
      >
        <SheetHeader className="px-6 pt-5 pb-1">
          <SheetTitle className="pr-6 text-base break-words">
            {title}
          </SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  )
}

function SubscriptionForm({
  subscription: s,
  today,
  onDone,
  onStop,
  onRestore,
}: {
  subscription: Subscription | null
  today: string
  onDone: () => void
  onStop: (s: Subscription) => void
  onRestore: (s: Subscription) => void
}) {
  const settings = useQuery(queries.settings()).data
  const accounts = useQuery(queries.accounts()).data
  const create = useCreateSubscription()
  const update = useUpdateSubscription()
  const saving = create.isPending || update.isPending

  const initialDate = s ? s.nextRenewal : addDays(today, 1)
  const [name, setName] = useState(s?.name ?? "")
  const [currency, setCurrency] = useState(
    s?.currency ?? settings?.currency ?? "EUR"
  )
  const [amountText, setAmountText] = useState(
    s ? formatAmountInput(s.amount, s.currency) : ""
  )
  const [cadence, setCadence] = useState<Cadence>(s?.cadence ?? "monthly")
  const [date, setDate] = useState(initialDate)
  const [touched, setTouched] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const amount = parseAmount(amountText, currency)
  const nameError = touched && !name.trim() ? "Give it a name" : null
  const amountError =
    touched && (amount === null || amount === 0) ? "Enter an amount" : null

  const currencies = currencyChoices(
    currency,
    settings?.currency ?? "EUR",
    (accounts ?? []).map((a) => a.currency)
  )

  async function submit() {
    setTouched(true)
    setError(null)
    if (!name.trim() || amount === null || amount === 0) return
    try {
      if (!s) {
        await create.mutateAsync({
          name: name.trim(),
          amount,
          currency,
          cadence,
          anchor: date,
        })
        toast.success(`Tracking ${name.trim()}`)
      } else {
        const patch: SubscriptionPatch = {}
        if (name.trim() !== s.name) patch.name = name.trim()
        if (amount !== s.amount) patch.amount = amount
        if (currency !== s.currency) patch.currency = currency
        if (cadence !== s.cadence) patch.cadence = cadence
        // The schedule keeps its original anchor unless the date was moved.
        if (date !== s.nextRenewal || cadence !== s.cadence) patch.anchor = date
        if (Object.keys(patch).length)
          await update.mutateAsync({ id: s.id, patch })
      }
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't save.")
    }
  }

  const upcoming = s?.active
    ? renewalsBetween([s], today, addDays(today, 400))
        .slice(0, 3)
        .map((r) => r.date)
    : []

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div
        ref={watchEditor}
        className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto px-4 pt-4 pb-6 md:px-6"
      >
        <FieldGroup className="gap-5">
          <Field data-invalid={!!nameError}>
            <FieldLabel htmlFor="sub-name">Name</FieldLabel>
            <Input
              id="sub-name"
              value={name}
              autoComplete="off"
              autoFocus={!s}
              placeholder="Spotify"
              maxLength={120}
              aria-invalid={!!nameError}
              onChange={(e) => setName(e.target.value)}
            />
            {nameError && <p className="text-sm text-negative">{nameError}</p>}
          </Field>

          <div className="grid grid-cols-[1fr_6.5rem] gap-3">
            <Field data-invalid={!!amountError}>
              <FieldLabel htmlFor="sub-amount">Amount</FieldLabel>
              <Input
                id="sub-amount"
                inputMode="decimal"
                autoComplete="off"
                className="tabular-nums"
                placeholder={(0).toFixed(currencyDigits(currency))}
                value={amountText}
                aria-invalid={!!amountError}
                onChange={(e) => setAmountText(e.target.value)}
              />
              {amountError && (
                <p className="text-sm text-negative">{amountError}</p>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="sub-currency">Currency</FieldLabel>
              <Select value={currency} onValueChange={setCurrency}>
                <SelectTrigger id="sub-currency" className="h-9! w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {currencies.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <Field>
            <FieldLabel id="sub-cadence">Every</FieldLabel>
            <ToggleGroup
              type="single"
              spacing={0}
              aria-labelledby="sub-cadence"
              value={cadence}
              onValueChange={(v) => v && setCadence(v as Cadence)}
              className="w-full rounded-md bg-muted p-0.5"
            >
              {cadences.map((c) => (
                <ToggleGroupItem
                  key={c}
                  value={c}
                  className="h-8 flex-1 rounded-[5px]! text-muted-foreground hover:bg-transparent data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-xs data-[state=on]:hover:bg-background"
                >
                  {CADENCE[c].every}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>

          <Field>
            <FieldLabel htmlFor="sub-date">Next renewal</FieldLabel>
            <DatePicker
              id="sub-date"
              value={date}
              min={today}
              onChange={setDate}
            />
          </Field>
        </FieldGroup>

        {upcoming.length > 0 && (
          <History title="Expected">
            {upcoming.map((d) => (
              <Row key={d} date={d} today={today}>
                <Money
                  cents={s!.amount}
                  currency={s!.currency}
                  className="text-muted-foreground"
                />
              </Row>
            ))}
          </History>
        )}
        {s && s.charges.length > 0 && (
          <History title="Charged">
            {s.charges.map((c) => (
              <Row key={c.date} date={c.date} today={today}>
                <Money cents={c.amount} currency={s.currency} />
              </Row>
            ))}
          </History>
        )}
      </div>

      <div className="flex items-center gap-2 border-t px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:px-6 md:pb-3">
        {s?.active && (
          <Button
            type="button"
            variant="ghost"
            className="-ml-2.5 text-muted-foreground"
            onClick={() => onStop(s)}
          >
            Stop tracking
          </Button>
        )}
        {s && !s.active && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onRestore(s)
              onDone()
            }}
          >
            Track again
          </Button>
        )}
        {error && (
          <p role="alert" className="min-w-0 flex-1 text-sm text-negative">
            {error}
          </p>
        )}
        <Button type="submit" className="ml-auto" disabled={saving}>
          {saving && <Spinner />}
          {s ? "Save" : "Add"}
        </Button>
      </div>
    </form>
  )
}

function History({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <ul className="flex flex-col text-sm">{children}</ul>
    </section>
  )
}

function Row({
  date,
  today,
  children,
}: {
  date: string
  today: string
  children: React.ReactNode
}) {
  return (
    <li className="flex items-baseline justify-between py-1">
      <span className="tabular-nums">{shortDate(date, today)}</span>
      {children}
    </li>
  )
}

function DatePicker({
  id,
  value,
  min,
  onChange,
}: {
  id: string
  value: string
  min: string
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const at = (d: string) => new Date(`${d}T00:00:00`)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          className="h-9 w-full justify-between font-normal tabular-nums"
        >
          {formatDate(value)}
          <ChevronDownIcon className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-1">
        <Calendar
          mode="single"
          weekStartsOn={1}
          selected={at(value)}
          defaultMonth={at(value)}
          disabled={{ before: at(min) }}
          onSelect={(d) => {
            if (!d) return
            const pad = (n: number) => String(n).padStart(2, "0")
            onChange(
              `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
            )
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

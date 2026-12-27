import { useState, useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  CADENCE,
  currencyChoices,
  perMonth,
  renewalsBetween,
  shortDate,
} from "./parts"
import { useCreateSubscription, useUpdateSubscription } from "./queries"
import type { ReactNode } from "react"
import type {
  Cadence,
  Subscription,
  SubscriptionPatch,
} from "@/shared/subscriptions"
import { DatePicker, Line, Part, QUIET } from "@/components/detail"
import { Money } from "@/components/money"
import { OpenName, Pane } from "@/components/split"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { cadences } from "@/shared/subscriptions"
import { queries } from "@/lib/api"
import {
  addDays,
  currencyDigits,
  formatAmountInput,
  formatMoney,
  parseAmount,
} from "@/lib/format"
import { cn } from "@/lib/utils"

type Id = number | "new"
type Values = {
  name: string
  amount: string
  currency: string
  cadence: Cadence
  date: string
}

// Edits not saved yet, by subscription: only what was changed, and only in
// this frame's memory, so closing one or leaving for Mail keeps them.
let edits: ReadonlyMap<Id, Partial<Values>> = new Map()
const listeners = new Set<() => void>()
function putEdit(id: Id, edit: Partial<Values> | null) {
  const next = new Map(edits)
  if (edit && Object.keys(edit).length) next.set(id, edit)
  else next.delete(id)
  edits = next
  listeners.forEach((listener) => listener())
}
export function useEdits() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    () => edits
  )
}

const FIELD =
  "-ml-2 h-8 rounded-md bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground hover:bg-accent focus:bg-transparent focus:ring-2 focus:ring-brand max-md:h-10 max-md:text-[16px]"

/**
 * One subscription beside the list, or a new one: everything it says is
 * changed where it stands and waits for Save. Under that, what comes next
 * (expected) and, for one found in the entries, the real charges behind it.
 */
export function SubscriptionPane({
  subscription: s,
  today,
  onClose,
  onAdded,
  onActive,
}: {
  /** Null to add one. */
  subscription: Subscription | null
  today: string
  onClose: () => void
  onAdded: (id: number) => void
  onActive: (s: Subscription, active: boolean) => void
}) {
  const id: Id = s?.id ?? "new"
  const settings = useQuery(queries.settings()).data
  const accounts = useQuery(queries.accounts()).data
  const create = useCreateSubscription()
  const update = useUpdateSubscription()
  const saving = create.isPending || update.isPending
  const [error, setError] = useState<string | null>(null)

  const edit = useEdits().get(id)
  const saved: Values = {
    name: s?.name ?? "",
    amount: s ? formatAmountInput(s.amount, s.currency) : "",
    currency: s?.currency ?? settings?.currency ?? "EUR",
    cadence: s?.cadence ?? "monthly",
    date: s?.nextRenewal ?? addDays(today, 1),
  }
  const v = { ...saved, ...edit }
  const amount = parseAmount(v.amount, v.currency)

  function change(patch: Partial<Values>) {
    setError(null)
    putEdit(
      id,
      Object.fromEntries(
        Object.entries({ ...edit, ...patch }).filter(
          ([key, value]) => value !== saved[key as keyof Values]
        )
      )
    )
  }

  async function submit() {
    if (!edit || saving) return
    const name = v.name.trim()
    if (!name || !amount)
      return setError(name ? "Enter an amount." : "Give it a name.")
    try {
      if (s) {
        const patch: SubscriptionPatch = {}
        if (name !== s.name) patch.name = name
        if (amount !== s.amount) patch.amount = amount
        if (v.currency !== s.currency) patch.currency = v.currency
        if (v.cadence !== s.cadence) patch.cadence = v.cadence
        // The schedule keeps its original anchor unless the date was moved.
        if (v.date !== s.nextRenewal || patch.cadence) patch.anchor = v.date
        if (Object.keys(patch).length)
          await update.mutateAsync({ id: s.id, patch })
        putEdit(id, null)
      } else {
        const added = await create.mutateAsync({
          name,
          amount,
          currency: v.currency,
          cadence: v.cadence,
          anchor: v.date,
        })
        putEdit(id, null)
        toast.success(`Tracking ${name}`)
        onAdded(added.id)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn’t save.")
    }
  }

  const upcoming = s?.active
    ? renewalsBetween([s], today, addDays(today, 400)).slice(0, 3)
    : []
  return (
    <Pane
      label={s ? `Subscription: ${s.name}` : "New subscription"}
      onClose={onClose}
      bar={
        s && (
          <>
            <span aria-hidden className="mx-1 h-4 w-px bg-border" />
            <Button
              variant="ghost"
              size="sm"
              className="text-[13px] max-md:h-10"
              onClick={() => onActive(s, !s.active)}
            >
              {s.active ? "Stop tracking" : "Track again"}
            </Button>
            <span className="flex-1" />
            <span className="truncate text-[12px] text-muted-foreground">
              {!s.active
                ? "Not tracked"
                : s.accountName
                  ? `Found in ${s.accountName}`
                  : "Added by you"}
            </span>
          </>
        )
      }
      foot={
        edit && (
          <footer className="flex shrink-0 items-center gap-2 border-t px-5 py-2.5">
            <p
              role="status"
              className={cn(
                "flex-1 text-[13px]",
                error ? "text-negative" : "text-muted-foreground"
              )}
            >
              {error ?? (s ? "Not saved yet" : "Not added yet")}
            </p>
            <Button
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setError(null)
                putEdit(id, null)
                if (!s) onClose()
              }}
            >
              Discard
            </Button>
            <Button
              className="min-w-16"
              disabled={saving}
              onClick={() => void submit()}
            >
              {saving && <Spinner />}
              {s ? "Save" : "Add"}
            </Button>
          </footer>
        )
      }
    >
      <div
        inert={saving}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return
          if (!(e.target instanceof HTMLInputElement)) return
          e.preventDefault()
          void submit()
        }}
      >
        <OpenName>
          <input
            aria-label="Name"
            autoComplete="off"
            autoFocus={!s}
            maxLength={120}
            placeholder="What do you pay for?"
            value={v.name}
            onChange={(e) => change({ name: e.target.value })}
            className={cn(
              FIELD,
              "h-10 w-[calc(100%+0.5rem)] truncate text-[25px] font-semibold tracking-tight max-md:text-[21px]"
            )}
          />
        </OpenName>
        <p className="mt-1.5 mb-5 min-h-7 text-[20px] leading-7 font-medium tracking-tight tabular-nums">
          {amount ? (
            <>
              {formatMoney(
                perMonth({ amount, cadence: v.cadence }),
                v.currency
              )}{" "}
              <span className="text-[14px] font-normal tracking-normal text-muted-foreground">
                a month,{" "}
                {formatMoney(amount * CADENCE[v.cadence].perYear, v.currency)} a
                year
              </span>
            </>
          ) : (
            <span className="text-[14px] font-normal tracking-normal text-muted-foreground">
              What it costs a month and a year shows here
            </span>
          )}
        </p>
        <Line label="Charge" htmlFor="s-amount">
          <input
            id="s-amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder={(0).toFixed(currencyDigits(v.currency))}
            value={v.amount}
            onChange={(e) => change({ amount: e.target.value })}
            className={cn(FIELD, "w-28 tabular-nums")}
          />
          <Pick
            id="s-currency"
            label="Currency"
            value={v.currency}
            choices={currencyChoices(
              v.currency,
              settings?.currency ?? "EUR",
              (accounts ?? []).map((a) => a.currency)
            ).map((c) => [c, c])}
            onChange={(currency) => change({ currency })}
          />
        </Line>
        <Line label="Every" htmlFor="s-cadence">
          <Pick
            id="s-cadence"
            value={v.cadence}
            choices={cadences.map((c) => [c, CADENCE[c].every])}
            onChange={(cadence) => change({ cadence: cadence as Cadence })}
          />
        </Line>
        <Line label="Renews" htmlFor="s-date">
          <DatePicker
            id="s-date"
            value={v.date}
            min={today}
            onChange={(date) => change({ date })}
          />
        </Line>
      </div>
      {s && upcoming.length > 0 && (
        <Part title="Expected">
          <Charges>
            {upcoming.map(({ date }) => (
              <Charge key={date} date={shortDate(date, today)}>
                <Money
                  cents={s.amount}
                  currency={s.currency}
                  className="text-muted-foreground"
                />
              </Charge>
            ))}
          </Charges>
        </Part>
      )}
      {s && s.charges.length > 0 && (
        <Part title="Charged">
          <Charges>
            {s.charges.map((c) => (
              <Charge key={c.date} date={shortDate(c.date, today)}>
                <Money cents={c.amount} currency={s.currency} />
              </Charge>
            ))}
          </Charges>
        </Part>
      )}
    </Pane>
  )
}

const Charges = ({ children }: { children: ReactNode }) => (
  <ul className="flex flex-col gap-1.5 tabular-nums">{children}</ul>
)
const Charge = ({ date, children }: { date: string; children: ReactNode }) => (
  <li className="flex max-w-72 justify-between">
    {date}
    {children}
  </li>
)

function Pick({
  id,
  label,
  value,
  choices,
  onChange,
}: {
  id: string
  label?: string
  value: string
  choices: [value: string, label: string][]
  onChange: (value: string) => void
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        id={id}
        aria-label={label}
        className={cn(QUIET, "data-[size=default]:h-8")}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map(([key, words]) => (
          <SelectItem key={key} value={key}>
            {words}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

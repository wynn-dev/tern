import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  MailSearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { onResume } from "@/embedded/navigation"
import { AccountDot } from "@/components/account-dot"
import { AmountInput } from "@/components/amount-input"
import { CategoryPicker } from "@/components/category-picker"
import { Money } from "@/components/money"
import { PayeePicker } from "@/components/payee-picker"
import { sourceName } from "@/components/source-label"
import { EmptyState, SectionError } from "@/components/states"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { Kbd } from "@/components/ui/kbd"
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
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ApiError, queries } from "@/lib/api"
import { openPalette } from "@/lib/commands"
import {
  currencySymbol,
  formatAmountInput,
  formatDate,
  formatDayHeading,
  formatDayTime,
  formatMoney,
  today,
} from "@/lib/format"
import { embedded } from "@/lib/platform"
import { cn } from "@/lib/utils"
import {
  changeDraft,
  clashes,
  dropDraft,
  getDraft,
  putDraft,
  rebase,
  useDrafts,
} from "./drafts"
import { payeeText, takesCategory, transferText } from "./parts"
import {
  entryNow,
  transactionQueries,
  useCategorise,
  useSaveTransaction,
} from "./queries"
import { initialValues, toInput } from "./values"
import type { ReactNode } from "react"
import type { CategoryChoice } from "@/components/category-picker"
import type { PayeeChoice } from "@/components/payee-picker"
import type { Account, Transaction } from "@/shared/types"
import type { Draft, EntryId } from "./drafts"
import type { Values } from "./values"

/** A value that reads as text and shows it can be changed when pointed at. */
const QUIET =
  "-ml-2 h-8 w-fit max-w-full justify-start gap-1 border-transparent bg-transparent! px-2 text-[13px] font-normal text-foreground shadow-none hover:bg-accent! aria-expanded:bg-accent! max-md:h-10 [&>svg]:opacity-0 [&>svg]:transition-opacity hover:[&>svg]:opacity-100 focus-visible:[&>svg]:opacity-100 aria-expanded:[&>svg]:opacity-100"

const LABELS: Record<keyof Values, string> = {
  date: "Date",
  accountId: "Account",
  payee: "Payee",
  category: "Category",
  budgetCategoryId: "Budget category",
  amount: "Amount",
  received: "Received",
  notes: "Memo",
}

/**
 * One entry beside the list, laid out as a letter beside Mail's: everything it
 * says is editable where it stands. A category alone is filed at once, with
 * Undo; any other change waits, kept wherever the person goes, for Save.
 */
export function EntryPane({
  id,
  row,
  defaultAccountId,
  onClose,
  onSaved,
  onDelete,
}: {
  id: EntryId
  /** The entry as the list has it, to show while its own request runs. */
  row?: Transaction
  /** The account a new entry starts in. */
  defaultAccountId?: number
  onClose: () => void
  /** A new entry now has an id. */
  onSaved: (id: number) => void
  onDelete: (t: Transaction) => void
}) {
  const client = useQueryClient()
  const accountList = useQuery(queries.accounts()).data
  const accounts = useMemo(
    () => new Map((accountList ?? []).map((a) => [a.id, a])),
    [accountList]
  )
  const budgetCurrency = useQuery(queries.settings()).data?.currency ?? "EUR"
  const currency = useCallback(
    (account: number | null) =>
      (account !== null && accounts.get(account)?.currency) || budgetCurrency,
    [accounts, budgetCurrency]
  )
  const adding = id === "new"
  const entry = useQuery({
    ...transactionQueries.entry(adding ? 0 : id),
    enabled: !adding,
    placeholderData: row,
  })
  const save = useSaveTransaction()
  const { categorise } = useCategorise()
  const draft = useDrafts().get(id)
  // What the edit began from, until it has been compared with what is saved now.
  const t = adding ? null : (draft?.base ?? entry.data ?? null)

  // The entry read again, on its own or on the way back from Mail or Calendar:
  // an unsaved edit moves onto it, or says what changed under it.
  useEffect(
    () =>
      onResume(
        () =>
          void client.invalidateQueries({ queryKey: ["transactions", "entry"] })
      ),
    [client]
  )
  const fresh = entry.isPlaceholderData ? undefined : entry.data
  useEffect(() => {
    const kept = getDraft(id)
    if (!fresh || !kept || kept.saving || !accountList) return
    if (kept.base === fresh || kept.theirs === fresh) return
    putDraft(id, rebase(kept, fresh, currency))
  }, [id, fresh, currency, accountList])

  const pane = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // braces: Chrome's scrollTo returns a promise, which an effect may not
  useLayoutEffect(() => {
    scroller.current?.scrollTo(0, 0)
  }, [id])

  const initial = () => ({
    base: t,
    initial: initialValues(t, defaultAccountId, currency),
  })
  const change = (
    patch: Partial<Values>,
    rest?: Pick<Draft, "followsRate">
  ) => changeDraft(id, initial, patch, rest)
  const submit = async () => {
    const mine = getDraft(id)
    if (!mine || mine.saving || mine.theirs) return
    const { accountId, amount } = mine.values
    if (accountId === null || !amount) {
      return putDraft(id, {
        ...mine,
        error: accountId === null ? "Pick an account." : "Enter an amount.",
      })
    }
    const input = toInput(mine.values, mine.base, mine.initial, currency)
    if (!input) return dropDraft(id)
    putDraft(id, { ...mine, saving: true, error: undefined })
    // the fields are inert while it saves, and the keys go on working after
    pane.current?.focus({ preventScroll: true })
    try {
      const saved = await save.mutateAsync(input)
      dropDraft(id)
      if (adding) onSaved(saved.id)
    } catch (e) {
      // Changed under the edit: nothing was written, and nothing is sent again
      // until the person has seen it and says so.
      const now = entryNow(e)
      const moved = now ? rebase(mine, now, currency) : mine
      putDraft(
        id,
        moved && {
          ...moved,
          saving: false,
          error: now
            ? "This entry changed as you saved. Check it, then save again."
            : e instanceof ApiError
              ? e.status === 404
                ? "This entry has been deleted."
                : e.message
              : `Couldn’t confirm the save. Check the ${adding ? "list" : "entry"} before trying again.`,
        }
      )
    }
  }

  let body: ReactNode
  if (!accountList || (!adding && !t && entry.isPending)) body = null
  else if (!adding && !t)
    body = entry.isError ? (
      <SectionError
        message="Couldn’t load this entry."
        onRetry={() => void entry.refetch()}
        retrying={entry.isFetching}
      />
    ) : (
      <EmptyState title="This entry has been deleted" />
    )
  else
    body = (
      <Fields
        key={id}
        t={t}
        draft={draft}
        values={draft?.values ?? initial().initial}
        accounts={accounts}
        currency={currency}
        onChange={change}
        onFile={(categoryId) => categorise([t!], categoryId)}
        onSubmit={() => void submit()}
      />
    )

  const account = accounts.get(
    draft?.values.accountId ?? t?.accountId ?? defaultAccountId ?? 0
  )
  const payee = draft?.values.payee?.name ?? (t ? payeeText(t) : "")
  return (
    <section
      ref={pane}
      tabIndex={-1}
      aria-label={adding ? "New entry" : `Entry: ${payee || "No payee"}`}
      className="flex min-w-0 flex-1 flex-col bg-background outline-none"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          void submit()
        }
      }}
    >
      <header className="flex h-14 shrink-0 items-center gap-0.5 px-5 max-md:px-2">
        <Action label="Close" keys="Esc" onClick={onClose}>
          <ArrowLeftIcon />
        </Action>
        {!adding && t && (
          <>
            <span aria-hidden className="mx-1 h-4 w-px bg-border" />
            {embedded && (
              <Action
                label="Find its receipt in Mail"
                onClick={() => openPalette(t.transferId ? "" : payee)}
              >
                <MailSearchIcon />
              </Action>
            )}
            <Action label="Delete" keys="#" onClick={() => onDelete(t)}>
              <Trash2Icon />
            </Action>
          </>
        )}
        <span className="flex-1" />
        {account && (
          <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
            <AccountDot id={account.id} />
            <span className="truncate">{account.name}</span>
          </span>
        )}
      </header>
      <div
        ref={scroller}
        inert={draft?.saving}
        className="scroll-thin min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto w-full max-w-[640px] px-8 pt-6 pb-10 max-md:px-5 max-md:pt-2">
          {body}
        </div>
      </div>
      {draft && (
        <Unsaved
          draft={draft}
          adding={adding}
          currency={currency}
          onDiscard={() => {
            dropDraft(id)
            if (adding) onClose()
          }}
          onSave={() => void submit()}
          onKeep={(keep) =>
            putDraft(id, rebase(draft, draft.theirs!, currency, keep))
          }
        />
      )}
    </section>
  )
}

function Action({
  label,
  keys,
  onClick,
  children,
}: {
  label: string
  keys?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="max-md:size-10"
          aria-label={label}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label} {keys && <Kbd>{keys}</Kbd>}
      </TooltipContent>
    </Tooltip>
  )
}

/** Save and Discard, there only while something is unsaved. */
function Unsaved({
  draft,
  adding,
  currency,
  onDiscard,
  onSave,
  onKeep,
}: {
  draft: Draft
  adding: boolean
  currency: (id: number | null) => string
  onDiscard: () => void
  onSave: () => void
  onKeep: (keep: "mine" | "saved") => void
}) {
  const { theirs, error, saving } = draft
  return (
    <footer className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-t px-5 py-2.5">
      <div role="status" className="min-w-40 flex-1 text-[13px]">
        {theirs ? (
          <>
            <p className="font-medium">Changed since you started</p>
            {clashes(draft, theirs, currency).map((key) => (
              <p key={key} className="truncate text-muted-foreground">
                {LABELS[key]} is now {savedText(key, theirs, currency)}
              </p>
            ))}
          </>
        ) : error ? (
          <p className="text-negative">{error}</p>
        ) : (
          <p className="text-muted-foreground">
            {adding ? "Not added yet" : "Not saved yet"}
          </p>
        )}
      </div>
      {theirs ? (
        <>
          <Button variant="ghost" onClick={() => onKeep("saved")}>
            Use current
          </Button>
          <Button variant="outline" onClick={() => onKeep("mine")}>
            Keep mine
          </Button>
        </>
      ) : (
        <>
          <Button variant="ghost" disabled={saving} onClick={onDiscard}>
            Discard
          </Button>
          <Button disabled={saving} className="min-w-16" onClick={onSave}>
            {saving && <Spinner />}
            {adding ? "Add" : "Save"}
          </Button>
        </>
      )}
    </footer>
  )
}

function savedText(
  key: keyof Values,
  t: Transaction,
  currency: (id: number | null) => string
) {
  if (key === "date") return formatDate(t.date)
  if (key === "accountId") return t.accountName
  if (key === "payee") return payeeText(t) || "empty"
  if (key === "notes") return t.notes ? `“${t.notes}”` : "empty"
  if (key === "amount")
    return formatMoney(t.amount, currency(t.accountId), { signed: true })
  if (key === "received")
    return t.transferAmount === null
      ? "empty"
      : formatMoney(
          Math.abs(t.transferAmount),
          currency(t.transferAccountId ?? null)
        )
  return t.categoryName ?? transferText(t) ?? "Uncategorised"
}

function Fields({
  t,
  draft,
  values: v,
  accounts,
  currency,
  onChange,
  onFile,
  onSubmit,
}: {
  t: Transaction | null
  draft?: Draft
  values: Values
  accounts: Map<number, Account>
  currency: (id: number | null) => string
  onChange: (patch: Partial<Values>, rest?: Pick<Draft, "followsRate">) => void
  /** Files the entry under a category at once. */
  onFile: (categoryId: number | null) => void
  onSubmit: () => void
}) {
  const client = useQueryClient()
  const [typingAmount, setTypingAmount] = useState(!t)
  const transfer = v.category?.type === "transfer" ? v.category : null
  const own = v.accountId === null ? undefined : accounts.get(v.accountId)
  const target = transfer && accounts.get(transfer.accountId)
  const from = currency(v.accountId)
  const into = transfer ? currency(transfer.accountId) : null

  const pickPayee = (payee: PayeeChoice | null) => {
    onChange({ payee })
    if (!payee || payee.id === null || v.category) return
    const entry: EntryId = t?.id ?? "new"
    // A known payee brings its last category when none is set.
    void client
      .fetchQuery(transactionQueries.lastForPayee(payee.id))
      .then((last) => {
        const now = getDraft(entry)
        if (
          last?.categoryId &&
          now &&
          !now.saving &&
          now.values.payee?.id === payee.id &&
          !now.values.category
        )
          onChange({ category: { type: "category", id: last.categoryId } })
      })
      .catch(() => {
        /* The suggestion is optional. */
      })
  }
  const pickCategory = (category: CategoryChoice | null) => {
    // By itself, a category is the whole edit and goes at once.
    if (
      t &&
      !draft &&
      !t.transferId &&
      takesCategory(t, accounts) &&
      category?.type !== "transfer"
    ) {
      const id = category?.type === "category" ? category.id : null
      if (id !== t.categoryId) onFile(id)
      return
    }
    // Received is in the destination's currency: a different one needs its
    // own amount, not the old one.
    const next = category?.type === "transfer" ? currency(category.accountId) : null
    onChange({ category, ...(next !== into && { received: "" }) })
  }

  return (
    <>
      <div className="group/line flex items-center gap-1">
        {transfer ? (
          <h2 className="min-h-9 py-0.5 text-[25px] leading-tight font-semibold tracking-tight max-md:text-[21px]">
            Transfer
          </h2>
        ) : (
          <h2 className="-ml-2 min-w-0">
            <PayeePicker
              id="t-payee"
              value={v.payee}
              placeholder={
                t?.importedPayee || (t ? "No payee" : "Who was it with?")
              }
              onChange={pickPayee}
              className={cn(
                QUIET,
                "ml-0 h-auto min-h-9 py-0.5 text-left text-[25px] leading-tight font-semibold tracking-tight whitespace-normal max-md:h-auto max-md:text-[21px] [&>span]:line-clamp-3 [&>span]:whitespace-normal"
              )}
            />
          </h2>
        )}
        {!transfer && v.payee && (
          <Clear label="Clear payee" onClick={() => pickPayee(null)} />
        )}
      </div>
      <div className="mt-1.5 mb-5 flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1">
        {typingAmount || v.amount === null ? (
          <div
            className="max-w-80"
            onBlur={(e) => {
              if (t && !e.currentTarget.contains(e.relatedTarget))
                setTypingAmount(false)
            }}
          >
            <AmountInput
              id="t-amount"
              autoFocus={!!t}
              value={v.amount}
              onChange={(amount) => onChange({ amount })}
              currency={from}
              invalid={!!draft?.error && !v.amount}
            />
          </div>
        ) : (
          <button
            type="button"
            aria-label={`Amount: ${formatMoney(v.amount, from, { signed: true })}. Change`}
            className="-ml-2 rounded-md px-2 py-0.5 text-[20px] leading-7 font-medium tracking-tight tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-brand"
            onClick={() => setTypingAmount(true)}
          >
            <Money cents={v.amount} currency={from} signed />
            {t?.status === "pending" && (
              <span className="ml-2 text-[13px] font-normal text-muted-foreground">
                Pending
              </span>
            )}
          </button>
        )}
        {/* Who, how much and when are what tell two entries apart. */}
        <DatePicker
          id="t-date"
          value={v.date}
          onChange={(date) => onChange({ date })}
        />
      </div>

      <div className="flex flex-col">
        <Line label="Category" htmlFor="t-category">
          <CategoryPicker
            id="t-category"
            variant="inline"
            value={v.category}
            placeholder={
              t && !takesCategory(t, accounts)
                ? "None"
                : t
                  ? "Uncategorised"
                  : "Category or transfer"
            }
            className={cn(
              "mx-0 -ml-2 h-8 text-[13px] hover:bg-accent focus-visible:ring-2 focus-visible:ring-brand aria-expanded:bg-accent max-md:h-10",
              !v.category &&
                t &&
                takesCategory(t, accounts) &&
                "text-warning no-underline!"
            )}
            onChange={pickCategory}
            transfers={{ excludeAccountId: v.accountId ?? undefined }}
          />
          {v.category?.type === "category" && (
            <Clear label="Clear category" onClick={() => pickCategory(null)} />
          )}
        </Line>
        {target && own?.onBudget && !target.onBudget && (
          <Line label="Budget as" htmlFor="t-budget-category">
            <CategoryPicker
              id="t-budget-category"
              variant="inline"
              placeholder="Uncategorised"
              className="mx-0 -ml-2 h-8 text-[13px] hover:bg-accent max-md:h-10"
              value={
                v.budgetCategoryId
                  ? { type: "category", id: v.budgetCategoryId }
                  : null
              }
              onChange={(c) =>
                c.type === "category" && onChange({ budgetCategoryId: c.id })
              }
            />
          </Line>
        )}
        <Line label="Account" htmlFor="t-account">
          <Select
            value={v.accountId?.toString() ?? ""}
            onValueChange={(value) => {
              const accountId = Number(value)
              // Minor units belong to the old currency, not the new one.
              onChange({
                accountId,
                ...(currency(accountId) !== from && {
                  amount: null,
                  received: "",
                }),
              })
            }}
          >
            <SelectTrigger
              id="t-account"
              className={cn(QUIET, "data-[size=default]:h-8")}
              aria-invalid={!!draft?.error && v.accountId === null}
            >
              <SelectValue placeholder="Pick an account" />
            </SelectTrigger>
            <SelectContent>
              {[...accounts.values()]
                .filter((a) => !a.closed || a.id === v.accountId)
                .map((a) => (
                  <SelectItem key={a.id} value={a.id.toString()}>
                    {a.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </Line>
        {into && into !== from && (
          <Line label="Received" htmlFor="t-received">
            <Received
              value={v.received}
              follows={!!draft && (v.received === "" || !!draft.followsRate)}
              onChange={(received, followsRate) =>
                onChange({ received }, { followsRate })
              }
              amount={v.amount}
              from={from}
              to={into}
              date={v.date}
            />
          </Line>
        )}
        <Line label="Memo" htmlFor="t-notes">
          <textarea
            id="t-notes"
            rows={1}
            autoComplete="off"
            placeholder="Add a memo"
            value={v.notes}
            onChange={(e) =>
              onChange({ notes: e.target.value.replace(/\s*\n\s*/g, " ") })
            }
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return
              e.preventDefault()
              if (!e.metaKey && !e.ctrlKey) onSubmit()
            }}
            className="-ml-2 field-sizing-content min-h-8 w-[calc(100%+0.5rem)] resize-none rounded-md px-2 py-1.5 text-[13px] leading-5 outline-none placeholder:text-muted-foreground hover:bg-accent focus:bg-transparent focus:ring-2 focus:ring-brand max-md:min-h-10 max-md:py-2.5 max-md:text-[16px]"
          />
        </Line>
      </div>
      {t && <FromYourBank t={t} />}
      {t && <History id={t.id} />}
    </>
  )
}

function Clear({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      className="opacity-0 group-hover/line:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
      onClick={onClick}
    >
      <XIcon />
    </Button>
  )
}

function Line({
  label,
  htmlFor,
  children,
}: {
  label: string
  htmlFor: string
  children: ReactNode
}) {
  return (
    <div className="group/line flex min-h-8 max-md:min-h-10">
      <label
        htmlFor={htmlFor}
        className="w-24 shrink-0 py-1.5 text-[13px] leading-5 text-muted-foreground max-md:py-2.5"
      >
        {label}
      </label>
      <div className="flex min-w-0 flex-1 items-center">{children}</div>
    </div>
  )
}

function DatePicker({
  id,
  value,
  onChange,
}: {
  id: string
  value: string
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="ghost"
          aria-label={`Date: ${formatDate(value)}. Change`}
          className={cn(QUIET, "text-[14px] tabular-nums")}
        >
          {formatDayHeading(value)}
          <ChevronDownIcon className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-1">
        <Calendar
          mode="single"
          weekStartsOn={1}
          selected={new Date(`${value}T00:00:00`)}
          defaultMonth={new Date(`${value}T00:00:00`)}
          onSelect={(date) => {
            if (!date) return
            onChange(today(date))
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/**
 * What a transfer into an account in another currency brings in, following
 * that day's ECB rate while the entry is edited and nobody has typed one.
 */
function Received({
  value,
  follows,
  onChange,
  amount,
  from,
  to,
  date,
}: {
  value: string
  follows: boolean
  onChange: (value: string, followsRate: boolean) => void
  amount: number | null
  from: string
  to: string
  date: string
}) {
  const [typing, setTyping] = useState(false)
  const converted = useQuery({
    ...transactionQueries.convert(Math.abs(amount ?? 0), from, to, date),
    enabled: follows && !typing && !!amount,
  }).data
  const suggestion =
    converted === null || converted === undefined
      ? ""
      : formatAmountInput(converted, to)
  const set = useRef(onChange)
  set.current = onChange
  useEffect(() => {
    if (follows && !typing && suggestion && suggestion !== value)
      set.current(suggestion, true)
  }, [follows, typing, suggestion, value])
  return (
    <InputGroup className="h-8 max-w-48 max-md:h-10">
      <InputGroupInput
        id="t-received"
        inputMode="decimal"
        autoComplete="off"
        className="text-right tabular-nums"
        placeholder={formatAmountInput(0, to)}
        value={value}
        onChange={(e) => {
          setTyping(true)
          onChange(e.target.value, false)
        }}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupText>{currencySymbol(to)}</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 border-t pt-4 text-[13px]">
      <h3 className="mb-2 text-[12px] font-medium text-muted-foreground">
        {title}
      </h3>
      {children}
    </section>
  )
}

/** What the bank (or the file) sent, read-only. */
function FromYourBank({ t }: { t: Transaction }) {
  const bankId = t.importedId?.startsWith("row:") ? null : t.importedId
  const facts = [
    ["Description", t.importedPayee],
    ["Booked", t.bookedDate !== t.date && t.bookedDate && formatDate(t.bookedDate)],
    ["Reference", bankId],
  ].filter(([, value]) => value)
  if (!facts.length) return null
  return (
    <Part title="From your bank">
      <dl className="flex flex-col gap-1.5">
        {facts.map(([label, value]) => (
          <div key={label as string} className="flex">
            <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </Part>
  )
}

/** "Added by Revolut sync, 10 Nov 06:12", oldest first. */
function History({ id }: { id: number }) {
  const history = useQuery(transactionQueries.history(id))
  if (!history.data?.length) return null
  return (
    <Part title="History">
      <ol className="flex flex-col gap-1.5">
        {history.data.map((line) => {
          const who = sourceName(line.actor)
          return (
            <li key={line.id} className="flex items-baseline gap-4">
              <span className="min-w-0 flex-1">
                {line.text} by {who === "You" ? "you" : who}
              </span>
              <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
                {formatDayTime(line.at)}
              </span>
            </li>
          )
        })}
      </ol>
    </Part>
  )
}

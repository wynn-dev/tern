import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useForm } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronDownIcon, XIcon } from "lucide-react"
import { DeleteDialog } from "./delete-dialog"
import { queries } from "@/lib/api"
import {
  currencySymbol,
  formatAmountInput,
  formatDate,
  formatDayTime,
  parseAmount,
  today,
} from "@/lib/format"
import { useEditorLayout, watchEditor } from "@/embedded/editor-layout"
import { trackEditor } from "@/embedded/navigation"
import { embedded } from "@/lib/platform"
import { AmountInput } from "@/components/amount-input"
import { CategoryPicker } from "@/components/category-picker"
import { PayeePicker } from "@/components/payee-picker"
import { sourceName } from "@/components/source-label"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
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
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import {
  transactionQueries,
  useDeleteTransactions,
  useSaveTransaction,
} from "./queries"
import type { ReactNode } from "react"
import type { CategoryChoice } from "@/components/category-picker"
import type { PayeeChoice } from "@/components/payee-picker"
import type {
  NewTransaction,
  Transaction,
  TransactionPatch,
} from "@/shared/types"

/**
 * Adds a transaction (no `transaction`) or edits one: a right Sheet on a
 * desktop, a Drawer on a phone. Editing also shows what the bank sent, the
 * transaction's history and Delete.
 */
export function TransactionSheet({
  open,
  onOpenChange,
  transaction,
  onNext,
  defaultAccountId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The transaction to edit; absent or null to add one. */
  transaction?: Transaction | null
  onNext?: () => void
  /** The account a new transaction starts in. */
  defaultAccountId?: number
}) {
  const isMobile = useEditorLayout(open)
  // Keep showing the last transaction while the sheet animates closed.
  const [shown, setShown] = useState(transaction)
  if (transaction && transaction !== shown) setShown(transaction)
  const editing = transaction === undefined ? null : (transaction ?? shown)
  const title = editing ? "Edit transaction" : "New transaction"
  const body = (
    <TransactionForm
      key={`${editing?.id ?? "new"}-${open}`}
      open={open}
      transaction={editing ?? null}
      defaultAccountId={defaultAccountId}
      onDone={() => onOpenChange(false)}
      onNext={onNext}
    />
  )

  if (isMobile)
    return (
      <Drawer
        open={open}
        repositionInputs={!embedded}
        onOpenChange={onOpenChange}
      >
        <DrawerContent className="gap-0 data-[vaul-drawer-direction=bottom]:max-h-[92dvh]">
          <DrawerHeader className="pb-2 text-left">
            <DrawerTitle>{title}</DrawerTitle>
          </DrawerHeader>
          {body}
        </DrawerContent>
      </Drawer>
    )
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className="w-full gap-0 data-[side=right]:sm:max-w-[440px]"
        // Editing opens to read; the first field isn't focused until clicked.
        onOpenAutoFocus={(e) => {
          if (transaction) e.preventDefault()
        }}
      >
        <SheetHeader className="px-6 pt-5 pb-2">
          <SheetTitle className="text-base">{title}</SheetTitle>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  )
}

type Values = {
  date: string
  accountId: number | null
  payee: PayeeChoice | null
  category: CategoryChoice | null
  /** For a transfer out of the budget (into a tracking account): the budget category it counts against. */
  budgetCategoryId: number | null
  amount: number | null
  /** What a transfer into an account in another currency receives, unsigned. */
  received: string
  notes: string
}

export function initialValues(
  t: Transaction | null,
  defaultAccountId: number | undefined,
  currency: (accountId: number) => string
): Values {
  if (!t)
    return {
      date: today(),
      accountId: defaultAccountId ?? null,
      payee: null,
      category: null,
      budgetCategoryId: null,
      amount: null,
      received: "",
      notes: "",
    }
  return {
    date: t.date,
    accountId: t.accountId,
    payee:
      t.payeeId && t.payeeName ? { id: t.payeeId, name: t.payeeName } : null,
    category: t.transferAccountId
      ? { type: "transfer", accountId: t.transferAccountId }
      : t.categoryId
        ? { type: "category", id: t.categoryId }
        : null,
    budgetCategoryId: t.transferAccountId ? t.categoryId : null,
    amount: t.amount,
    received:
      t.transferAmount !== null && t.transferAccountId
        ? formatAmountInput(t.transferAmount, currency(t.transferAccountId))
        : "",
    notes: t.notes,
  }
}

function TransactionForm({
  open,
  transaction: t,
  defaultAccountId,
  onDone,
  onNext,
}: {
  open: boolean
  transaction: Transaction | null
  defaultAccountId?: number
  onDone: () => void
  onNext?: () => void
}) {
  const client = useQueryClient()
  const accountList = useQuery(queries.accounts()).data ?? []
  const accounts = new Map(accountList.map((a) => [a.id, a]))
  const budgetCurrency = useQuery(queries.settings()).data?.currency ?? "EUR"
  const currency = (id: number | null) =>
    (id !== null && accounts.get(id)?.currency) || budgetCurrency
  const save = useSaveTransaction()
  const remove = useDeleteTransactions()
  const [error, setError] = useState<string | null>(null)
  const advance = useRef(false)
  const [deleting, setDeleting] = useState(false)
  const initial = initialValues(t, defaultAccountId, currency)

  const form = useForm({
    defaultValues: initial,
    onSubmit: async ({ value }) => {
      setError(null)
      const input = toInput(value, t, initial, currency)
      const finish = advance.current && onNext ? onNext : onDone
      if (!input) return finish()
      try {
        await save.mutateAsync(input)
        finish()
      } catch (e) {
        setError(e instanceof Error ? e.message : "That didn't save.")
      }
    },
  })
  // Tern closes it, once it has asked, when it sends Money to a place
  const done = useRef(onDone)
  done.current = onDone
  useLayoutEffect(() => {
    if (embedded && open)
      return trackEditor(t?.id ?? null, form.store, () => done.current())
  }, [open, t?.id, form.store])

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault()
        advance.current =
          e.nativeEvent.submitter?.getAttribute("name") === "next"
        void form.handleSubmit()
      }}
    >
      <div
        ref={watchEditor}
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-3 pb-5 sm:px-6"
      >
        <FieldGroup className="gap-4">
          <div className="grid grid-cols-2 gap-3">
            <form.Field name="date">
              {(field) => (
                <Field>
                  <FieldLabel htmlFor="t-date">Date</FieldLabel>
                  <DatePicker
                    id="t-date"
                    value={field.state.value}
                    onChange={field.handleChange}
                  />
                </Field>
              )}
            </form.Field>
            <form.Field
              name="accountId"
              validators={{
                onSubmit: ({ value }) =>
                  value === null ? "Pick an account" : undefined,
              }}
            >
              {(field) => (
                <Field data-invalid={field.state.meta.errors.length > 0}>
                  <FieldLabel htmlFor="t-account">Account</FieldLabel>
                  <Select
                    value={field.state.value?.toString() ?? ""}
                    onValueChange={(v) => {
                      const next = Number(v)
                      // Minor units belong to the old currency, not the new one.
                      if (currency(next) !== currency(field.state.value)) {
                        form.setFieldValue("amount", null)
                        form.setFieldValue("received", "")
                      }
                      field.handleChange(next)
                    }}
                  >
                    <SelectTrigger
                      id="t-account"
                      className="h-9! w-full"
                      aria-invalid={field.state.meta.errors.length > 0}
                    >
                      <SelectValue placeholder="Account" />
                    </SelectTrigger>
                    <SelectContent>
                      {accountList
                        .filter((a) => !a.closed || a.id === field.state.value)
                        .map((a) => (
                          <SelectItem key={a.id} value={a.id.toString()}>
                            {a.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <FieldError errors={toErrors(field.state.meta.errors)} />
                </Field>
              )}
            </form.Field>
          </div>

          <form.Subscribe selector={(s) => s.values.accountId}>
            {(accountId) => (
              <form.Field
                name="amount"
                validators={{
                  onSubmit: ({ value }) =>
                    value === null || value === 0
                      ? "Enter an amount"
                      : undefined,
                }}
              >
                {(field) => (
                  <Field data-invalid={field.state.meta.errors.length > 0}>
                    <FieldLabel htmlFor="t-amount">Amount</FieldLabel>
                    <AmountInput
                      id="t-amount"
                      value={field.state.value}
                      onChange={field.handleChange}
                      currency={currency(accountId)}
                      invalid={field.state.meta.errors.length > 0}
                    />
                    <FieldError errors={toErrors(field.state.meta.errors)} />
                  </Field>
                )}
              </form.Field>
            )}
          </form.Subscribe>

          <form.Subscribe selector={(s) => s.values.category}>
            {(category) =>
              category?.type !== "transfer" && (
                <form.Field name="payee">
                  {(field) => (
                    <Field>
                      <div className="flex items-center justify-between">
                        <FieldLabel htmlFor="t-payee">Payee</FieldLabel>
                        {field.state.value && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Clear payee"
                            className="-my-1"
                            onClick={() => field.handleChange(null)}
                          >
                            <XIcon />
                          </Button>
                        )}
                      </div>
                      <PayeePicker
                        id="t-payee"
                        value={field.state.value}
                        onChange={(choice) => {
                          field.handleChange(choice)
                          if (choice.id === null) return
                          // A known payee brings its last category when none is set.
                          void client
                            .fetchQuery(
                              transactionQueries.lastForPayee(choice.id)
                            )
                            .then((last) => {
                              if (
                                last?.categoryId &&
                                form.getFieldValue("payee")?.id === choice.id &&
                                !form.getFieldValue("category")
                              )
                                form.setFieldValue("category", {
                                  type: "category",
                                  id: last.categoryId,
                                })
                            })
                            .catch(() => {
                              /* The suggestion is optional. */
                            })
                        }}
                      />
                    </Field>
                  )}
                </form.Field>
              )
            }
          </form.Subscribe>

          <form.Subscribe selector={(s) => s.values.accountId}>
            {(accountId) => (
              <form.Field name="category">
                {(field) => (
                  <Field>
                    <div className="flex items-center justify-between">
                      <FieldLabel htmlFor="t-category">
                        Category or transfer
                      </FieldLabel>
                      {field.state.value?.type === "category" && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Clear category"
                          className="-my-1"
                          onClick={() => field.handleChange(null)}
                        >
                          <XIcon />
                        </Button>
                      )}
                    </div>
                    <CategoryPicker
                      id="t-category"
                      value={field.state.value}
                      onChange={(next) => {
                        // Received is in the destination's currency: a
                        // different one needs its own amount, not the old one.
                        const was = field.state.value
                        const into = (c: typeof was) =>
                          c?.type === "transfer" ? currency(c.accountId) : null
                        if (into(next) !== into(was))
                          form.setFieldValue("received", "")
                        field.handleChange(next)
                      }}
                      transfers={{ excludeAccountId: accountId ?? undefined }}
                    />
                  </Field>
                )}
              </form.Field>
            )}
          </form.Subscribe>

          <form.Subscribe
            selector={(s) => [s.values.accountId, s.values.category] as const}
          >
            {([accountId, category]) => {
              const target =
                category?.type === "transfer"
                  ? accounts.get(category.accountId)
                  : undefined
              const source =
                accountId === null ? undefined : accounts.get(accountId)
              if (!target || !source?.onBudget || target.onBudget) return null
              return (
                <form.Field name="budgetCategoryId">
                  {(field) => (
                    <Field>
                      <FieldLabel htmlFor="t-budget-category">
                        Budget category
                      </FieldLabel>
                      <CategoryPicker
                        id="t-budget-category"
                        value={
                          field.state.value
                            ? { type: "category", id: field.state.value }
                            : null
                        }
                        onChange={(c) =>
                          c.type === "category" && field.handleChange(c.id)
                        }
                      />
                    </Field>
                  )}
                </form.Field>
              )
            }}
          </form.Subscribe>

          <form.Subscribe
            selector={(s) =>
              [
                s.values.accountId,
                s.values.category,
                s.values.amount,
                s.values.date,
              ] as const
            }
          >
            {([accountId, category, amount, date]) => {
              if (category?.type !== "transfer" || accountId === null)
                return null
              const from = currency(accountId)
              const to = currency(category.accountId)
              if (from === to) return null
              return (
                <form.Field name="received">
                  {(field) => (
                    <ReceivedField
                      key={`${from}-${to}`}
                      value={field.state.value}
                      onChange={field.handleChange}
                      amount={amount}
                      from={from}
                      to={to}
                      date={date}
                    />
                  )}
                </form.Field>
              )
            }}
          </form.Subscribe>

          <form.Field name="notes">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="t-notes">Memo</FieldLabel>
                <Input
                  id="t-notes"
                  className="h-9"
                  autoComplete="off"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
              </Field>
            )}
          </form.Field>
        </FieldGroup>

        {t && <FromYourBank t={t} />}
        {t && <History id={t.id} />}
      </div>

      {t && deleting && (
        <DeleteDialog
          rows={[t]}
          onCancel={() => setDeleting(false)}
          onDelete={() => {
            remove.mutate([t])
            onDone()
          }}
        />
      )}
      {error && (
        <p
          role="alert"
          className="max-h-24 overflow-auto px-4 py-2 text-sm text-negative sm:px-6"
        >
          {error}
        </p>
      )}
      <form.Subscribe selector={(s) => [s.isSubmitting, s.isDirty] as const}>
        {([submitting, dirty]) => (
          <div className="flex shrink-0 items-center gap-2 border-t px-4 py-3 sm:px-6">
            {t && (
              <Button
                type="button"
                disabled={submitting}
                variant="ghost"
                className="-ml-2 text-muted-foreground hover:text-negative"
                onClick={() => setDeleting(true)}
              >
                Delete
              </Button>
            )}
            <Button
              type="submit"
              className="order-2 min-w-16"
              disabled={submitting}
            >
              {submitting && <Spinner />}
              {t ? "Save" : "Add"}
            </Button>
            <div className="order-1 ml-auto">
              {onNext && (
                <Button
                  type="submit"
                  name="next"
                  variant="outline"
                  disabled={submitting}
                >
                  {dirty ? "Save & next" : "Next"}
                </Button>
              )}
            </div>
          </div>
        )}
      </form.Subscribe>
    </form>
  )
}

function toErrors(errors: unknown[]): { message: string }[] {
  return errors.filter(Boolean).map((e) => ({ message: String(e) }))
}

/** The request the form's values make: a whole new transaction, or only what changed. */
export function toInput(
  v: Values,
  t: Transaction | null,
  initial: Values,
  currency: (id: number | null) => string
):
  | { id: number; patch: TransactionPatch }
  | { id?: undefined; create: NewTransaction }
  | null {
  const transfer = v.category?.type === "transfer" ? v.category : null
  const received =
    transfer && currency(v.accountId) !== currency(transfer.accountId)
      ? parseAmount(v.received, currency(transfer.accountId))
      : null
  // Money that leaves one account arrives in the other.
  const transferAmount =
    received === null ? undefined : (v.amount ?? 0) < 0 ? received : -received

  if (!t) {
    return {
      create: {
        accountId: v.accountId!,
        date: v.date,
        amount: v.amount!,
        ...(v.payee && !transfer
          ? v.payee.id !== null
            ? { payeeId: v.payee.id }
            : { payeeName: v.payee.name }
          : {}),
        categoryId:
          v.category?.type === "category"
            ? v.category.id
            : transfer
              ? v.budgetCategoryId
              : null,
        notes: v.notes.trim(),
        transferAccountId: transfer?.accountId,
        transferAmount,
      },
    }
  }

  const patch: TransactionPatch = {}
  if (v.date !== initial.date) patch.date = v.date
  if (v.accountId !== initial.accountId) patch.accountId = v.accountId!
  if (v.amount !== initial.amount) patch.amount = v.amount!
  if (v.notes.trim() !== initial.notes) patch.notes = v.notes.trim()
  if (!transfer && v.payee?.name !== initial.payee?.name) {
    if (v.payee === null) patch.payeeId = null
    else if (v.payee.id !== null) patch.payeeId = v.payee.id
    else patch.payeeName = v.payee.name
  }
  const was = initial.category
  if (transfer) {
    const sourceChanged = currency(v.accountId) !== currency(initial.accountId)
    if (was?.type !== "transfer" || was.accountId !== transfer.accountId)
      patch.transferAccountId = transfer.accountId
    // Into an account in the source's currency, the other leg mirrors the
    // amount again, not what it received in the old one's.
    if (
      (patch.transferAccountId || sourceChanged) &&
      !t.transferKept &&
      currency(v.accountId) === currency(transfer.accountId) &&
      t.transferAmount !== null &&
      t.transferAmount !== -v.amount!
    )
      patch.amount = v.amount!
    if (v.budgetCategoryId !== initial.budgetCategoryId)
      patch.categoryId = v.budgetCategoryId
    if (
      transferAmount !== undefined &&
      (v.received !== initial.received ||
        patch.transferAccountId ||
        sourceChanged)
    )
      patch.transferAmount = transferAmount
  } else {
    if (was?.type === "transfer") patch.transferAccountId = null
    const id = v.category?.type === "category" ? v.category.id : null
    if (id !== t.categoryId) patch.categoryId = id
  }
  return Object.keys(patch).length ? { id: t.id, patch } : null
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
 * "Received US$": what a transfer into an account in another currency
 * brings in, prefilled at that day's ECB rate until the person types.
 */
function ReceivedField({
  value,
  onChange,
  amount,
  from,
  to,
  date,
}: {
  value: string
  onChange: (value: string) => void
  amount: number | null
  from: string
  to: string
  date: string
}) {
  const [typed, setTyped] = useState(value !== "")
  const converted = useQuery({
    ...transactionQueries.convert(Math.abs(amount ?? 0), from, to, date),
    enabled: !typed && !!amount,
  }).data
  const suggestion =
    converted === null || converted === undefined
      ? ""
      : formatAmountInput(converted, to)
  const shown = typed ? value : suggestion
  useEffect(() => {
    if (!typed && suggestion !== value) onChange(suggestion)
  }, [typed, suggestion, value, onChange])
  return (
    <Field>
      <FieldLabel htmlFor="t-received">Received</FieldLabel>
      <InputGroup className="h-9">
        <InputGroupInput
          id="t-received"
          inputMode="decimal"
          autoComplete="off"
          className="text-right tabular-nums"
          placeholder={formatAmountInput(0, to)}
          value={shown}
          onChange={(e) => {
            setTyped(true)
            onChange(e.target.value)
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText>{currencySymbol(to)}</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
    </Field>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right wrap-anywhere">{children}</dd>
    </div>
  )
}

/** What the bank (or the file) sent, read-only. */
function FromYourBank({ t }: { t: Transaction }) {
  const bankId = t.importedId?.startsWith("row:") ? null : t.importedId
  if (!t.importedPayee && !t.bookedDate && !bankId) return null
  return (
    <Section title="From your bank">
      <dl className="flex flex-col gap-1.5">
        {t.importedPayee && <Row label="Description">{t.importedPayee}</Row>}
        {t.bookedDate && t.bookedDate !== t.date && (
          <Row label="Booked">{formatDate(t.bookedDate)}</Row>
        )}
        {bankId && (
          <Row label="Transaction ID">
            <span className="font-mono text-xs">{bankId}</span>
          </Row>
        )}
      </dl>
    </Section>
  )
}

/** "Added by Revolut sync · 10 Nov 06:12", oldest first. */
function History({ id }: { id: number }) {
  const history = useQuery(transactionQueries.history(id))
  if (!history.data?.length) return null
  return (
    <Section title="History">
      <ol className="flex flex-col gap-1.5 text-sm">
        {history.data.map((line) => {
          const who = sourceName(line.actor)
          return (
            <li key={line.id} className="flex items-baseline gap-4">
              <span className="min-w-0 flex-1">
                {line.text} by {who === "You" ? "you" : who}
              </span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {formatDayTime(line.at)}
              </span>
            </li>
          )
        })}
      </ol>
    </Section>
  )
}

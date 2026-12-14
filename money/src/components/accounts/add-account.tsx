import { useForm } from "@tanstack/react-form"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { ChevronRightIcon } from "lucide-react"
import { TYPE_LABELS, useCreateAccount } from "./queries"
import type { AccountType } from "@/shared/types"
import { queries } from "@/lib/api"
import { ConnectSnapTradeDialog } from "@/components/connections/snaptrade/connect-snaptrade-dialog"
import { useSnapTradeStatus } from "@/components/connections/snaptrade/use-snaptrade"
import { QueryState, SkeletonRows } from "@/components/states"
import { ConnectBankDialog } from "@/components/connections/enable-banking/connect-bank-dialog"
import { canManage } from "@/lib/platform"
import { ConnectIbkrDialog } from "@/components/connections/ibkr/connect-ibkr-dialog"
import { formatAmountInput, parseAmount } from "@/lib/format"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
} from "@/components/ui/input-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"

/** Which step of Add account is open: the choices, or one of them. */
export type AddStep =
  "choose" | "bank" | "ibkr" | "snaptrade" | "manual" | "schwab"

/** The ECB's reference currencies, which florin can convert. */
const CURRENCIES = [
  "EUR",
  "USD",
  "GBP",
  "CHF",
  "JPY",
  "CAD",
  "AUD",
  "NZD",
  "SEK",
  "NOK",
  "DKK",
  "PLN",
  "CZK",
  "HUF",
  "RON",
  "ISK",
  "TRY",
  "CNY",
  "HKD",
  "SGD",
  "KRW",
  "INR",
  "IDR",
  "MYR",
  "PHP",
  "THB",
  "ILS",
  "MXN",
  "BRL",
  "ZAR",
]

const TYPES: AccountType[] = [
  "checking",
  "savings",
  "credit",
  "cash",
  "investment",
  "loan",
]

export function AddAccountDialog({
  step,
  onStepChange,
}: {
  step: AddStep | null
  onStepChange: (step: AddStep | null) => void
}) {
  const close = (open: boolean) => {
    if (!open) onStepChange(null)
  }
  // A ledger-only client in Tern adds accounts by hand; connecting is an owner's.
  const limited = !canManage()
  const manual = limited || step === "manual" || step === "schwab"
  if (!limited && step === "snaptrade")
    return <AddBrokerage onOpenChange={close} />
  return (
    <>
      <Dialog
        open={limited ? step !== null : step === "choose" || manual}
        onOpenChange={close}
      >
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
          aria-describedby={undefined}
        >
          <DialogHeader>
            <DialogTitle>
              {!limited && step === "schwab"
                ? "Add a Schwab file account"
                : manual
                  ? "Add manually"
                  : "Add account"}
            </DialogTitle>
          </DialogHeader>
          {manual ? (
            <ManualForm
              schwab={!limited && step === "schwab"}
              onDone={() => onStepChange(null)}
              onBack={() => onStepChange(limited ? null : "choose")}
            />
          ) : (
            <div className="divide-y">
              {(
                [
                  [
                    "manual",
                    "Add manually",
                    "Start with a balance or import a CSV.",
                  ],
                  [
                    "bank",
                    "Connect a bank",
                    "Bring in bank transactions with Enable Banking.",
                  ],
                  [
                    "snaptrade",
                    "Schwab, tastytrade and more",
                    "Link a brokerage account through SnapTrade.",
                  ],
                  [
                    "schwab",
                    "Schwab files",
                    "Create a USD investment account for your exports.",
                  ],
                  [
                    "ibkr",
                    "Interactive Brokers",
                    "Pull end-of-day reports with IBKR Flex.",
                  ],
                ] as const
              ).map(([next, label, detail]) => (
                <button
                  key={next}
                  type="button"
                  onClick={() => onStepChange(next)}
                  className="flex w-full items-center justify-between gap-4 py-3 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="space-y-1">
                    <span className="block font-medium">{label}</span>
                    <span className="block text-sm text-muted-foreground">
                      {detail}
                    </span>
                  </span>
                  <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
      {!limited && (
        <ConnectBankDialog open={step === "bank"} onOpenChange={close} />
      )}
      {!limited && (
        <ConnectIbkrDialog open={step === "ibkr"} onOpenChange={close} />
      )}
    </>
  )
}

function AddBrokerage({
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void
}) {
  const status = useSnapTradeStatus()
  if (status.data)
    return (
      <ConnectSnapTradeDialog
        open
        onOpenChange={onOpenChange}
        mode={status.data.keys.set ? "link" : "connect"}
        linkedExternalIds={status.data.accounts.map((a) => a.externalId)}
      />
    )
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>SnapTrade</DialogTitle>
        </DialogHeader>
        <QueryState
          query={status}
          error="Couldn't load your linked brokerages."
          skeleton={<SkeletonRows rows={2} />}
        >
          {() => null}
        </QueryState>
      </DialogContent>
    </Dialog>
  )
}

function ManualForm(props: ManualProps) {
  const settings = useQuery(queries.settings())
  return (
    <QueryState
      query={settings}
      error="Couldn't load your budget currency."
      skeleton={<SkeletonRows rows={3} />}
    >
      {({ currency }) => <AccountForm {...props} budgetCurrency={currency} />}
    </QueryState>
  )
}

type ManualProps = { schwab: boolean; onDone: () => void; onBack: () => void }

function AccountForm({
  schwab,
  budgetCurrency,
  onDone,
  onBack,
}: ManualProps & { budgetCurrency: string }) {
  const create = useCreateAccount()
  const navigate = useNavigate()
  const currencies = [
    budgetCurrency,
    ...CURRENCIES.filter((c) => c !== budgetCurrency),
  ]

  const form = useForm({
    defaultValues: {
      name: "",
      type: (schwab ? "investment" : "checking") as AccountType,
      balance: "",
      currency: schwab ? "USD" : budgetCurrency,
    },
    onSubmit: async ({ value, formApi }) => {
      const owed = value.type === "credit" || value.type === "loan"
      const text = value.balance.trim()
      const negative = /^[-−]/.test(text)
      const amount =
        text === "" ? 0 : parseAmount(text.replace(/^[-−]/, ""), value.currency)
      if (amount === null) return
      try {
        const account = await create.mutateAsync({
          name: value.name.trim(),
          type: value.type,
          currency: value.currency,
          startingBalance: owed || negative ? -amount : amount,
        })
        onDone()
        await navigate({
          to: "/accounts/$id",
          params: { id: String(account.id) },
        })
      } catch (error) {
        formApi.setErrorMap({
          onSubmit: { fields: { name: (error as Error).message } },
        })
      }
    },
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
      className="flex flex-col gap-6"
    >
      <FieldGroup className="gap-4">
        <form.Field
          name="name"
          validators={{
            onSubmit: ({ value }) =>
              value.trim() ? undefined : "Give the account a name",
          }}
        >
          {(field) => (
            <Field data-invalid={field.state.meta.errors.length > 0}>
              <FieldLabel htmlFor="account-name">Name</FieldLabel>
              <Input
                id="account-name"
                autoFocus
                autoComplete="off"
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
                aria-invalid={field.state.meta.errors.length > 0}
              />
              <FieldError>{field.state.meta.errors.join(", ")}</FieldError>
            </Field>
          )}
        </form.Field>
        <form.Field name="type">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="account-type">Type</FieldLabel>
              <Select
                value={field.state.value}
                onValueChange={(v) => field.handleChange(v as AccountType)}
              >
                <SelectTrigger id="account-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        </form.Field>
        <form.Subscribe selector={(s) => [s.values.type, s.values.currency]}>
          {([type, currency]) => (
            <form.Field
              name="balance"
              validators={{
                onChange: ({ value }) =>
                  value.trim() === "" ||
                  parseAmount(value.trim().replace(/^[-−]/, ""), currency) !==
                    null
                    ? undefined
                    : "Enter a plain number, like 1250.00",
              }}
            >
              {(field) => (
                <Field data-invalid={field.state.meta.errors.length > 0}>
                  <FieldLabel htmlFor="account-balance">
                    {type === "credit" || type === "loan"
                      ? "Amount owed"
                      : "Current balance"}
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupInput
                      id="account-balance"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={formatAmountInput(0, currency)}
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      aria-invalid={field.state.meta.errors.length > 0}
                      className="tabular-nums"
                    />
                    <InputGroupAddon align="inline-end" className="pr-1">
                      <form.Field name="currency">
                        {(currencyField) => (
                          <Select
                            value={currencyField.state.value}
                            onValueChange={currencyField.handleChange}
                          >
                            <SelectTrigger
                              size="sm"
                              aria-label="Currency"
                              className="border-0 bg-transparent shadow-none hover:bg-muted dark:bg-transparent"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent align="end" className="max-h-72">
                              {currencies.map((c) => (
                                <SelectItem key={c} value={c}>
                                  {c}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </form.Field>
                    </InputGroupAddon>
                  </InputGroup>
                  <FieldError>{field.state.meta.errors.join(", ")}</FieldError>
                  <p className="text-sm text-muted-foreground">
                    {currency !== budgetCurrency ||
                    type === "investment" ||
                    type === "loan"
                      ? "Tracking only · not part of the budget"
                      : "Included in your budget"}
                  </p>
                  {schwab && (
                    <p className="text-sm text-muted-foreground">
                      {type === "investment" && currency === "USD"
                        ? "Leave the balance blank if you’ll import positions."
                        : "Schwab files require a USD investment account."}
                    </p>
                  )}
                </Field>
              )}
            </form.Field>
          )}
        </form.Subscribe>
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onBack}>
          {canManage() ? "Back" : "Cancel"}
        </Button>
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(submitting) => (
            <Button type="submit" disabled={submitting}>
              {submitting && <Spinner />}
              Add account
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}

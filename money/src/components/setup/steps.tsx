// First run in two screens. 1: the setup code, a password and the budget
// currency. 2: everything else on one page, each part optional and only
// where it still applies: accounts (by hand, a bank, Interactive Brokers,
// SnapTrade), the starter categories, an assistant over MCP. One button opens
// florin; with nothing chosen it opens an empty, working florin.
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "@tanstack/react-router"
import { PlusIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { CreatedMcpToken } from "@/shared/mcp"
import type { SetupStatus, StarterCategories } from "@/shared/setup"
import { openAccounts } from "@/components/nav"
import { Money } from "@/components/money"
import { AddAccountForm } from "@/components/setup/add-account-form"
import {
  CURRENCIES,
  browserCurrency,
  browserLocale,
  currencyName,
} from "@/components/settings/choices"
import { ConnectBankDialog } from "@/components/connections/enable-banking/connect-bank-dialog"
import { ConnectIbkrDialog } from "@/components/connections/ibkr/connect-ibkr-dialog"
import { ConnectSnapTradeDialog } from "@/components/connections/snaptrade/connect-snaptrade-dialog"
import {
  CopyField,
  CreatedToken,
  NewTokenForm,
  capitalise,
  useMcpUrl,
} from "@/components/settings/mcp"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { api, queries } from "@/lib/api"
import { embedded } from "@/lib/platform"
import { cn } from "@/lib/utils"

/** A step: its title, its parts, its one button at the end. */
export function StepCard({
  title,
  children,
  footer,
}: {
  title: string
  children: ReactNode
  footer: ReactNode
}) {
  return (
    <div className="flex flex-col gap-8">
      {/* Inside Tern the page already has its title: this is a part of it. */}
      {embedded ? (
        <h2 className="text-title text-balance">{title}</h2>
      ) : (
        <h1 className="text-headline text-balance">{title}</h1>
      )}
      {children}
      <div className="flex justify-end gap-2">{footer}</div>
    </div>
  )
}

/** One optional part of step 2, under a small label. */
function Part({
  title,
  aside,
  children,
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4 border-b border-rule pb-2">
        {embedded ? (
          <h3 className="text-kicker">{title}</h3>
        ) : (
          <h2 className="text-kicker">{title}</h2>
        )}
        {aside}
      </div>
      {children}
    </section>
  )
}

// ------------------------------------------------------------- 1. password

export function PasswordStep({
  status,
  onDone,
}: {
  status: SetupStatus
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const [code, setCode] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [currency, setCurrency] = useState(() =>
    status.currencyFixed ? status.currency : browserCurrency()
  )
  const [error, setError] = useState<{ field: string; text: string } | null>(
    null
  )
  const submit = useMutation({
    mutationFn: () =>
      api("/session", {
        method: "POST",
        body: {
          setupCode: code,
          password,
          locale: browserLocale(),
          ...(status.currencyFixed ? {} : { currency }),
        },
      }),
    onSuccess: async () => {
      queryClient.clear()
      // Reloads the root route's locale for the signed-in app.
      await router.invalidate()
      onDone()
    },
    onError: (e) =>
      setError({
        field: e.message.includes("setup code")
          ? "code"
          : e.message.includes("password")
            ? "password"
            : "currency",
        text: capitalise(e.message.replace(/; run florin setup-code.*/, "")),
      }),
  })
  const invalid = (field: string) => error?.field === field || undefined
  const clear = () => setError(null)

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!code.trim())
          return setError({ field: "code", text: "Enter the setup code" })
        if (password.length < 8)
          return setError({ field: "password", text: "At least 8 characters" })
        if (password !== confirm)
          return setError({ field: "confirm", text: "Doesn't match" })
        submit.mutate()
      }}
    >
      <StepCard
        title="Set up florin"
        footer={
          <Button type="submit" className="w-full" disabled={submit.isPending}>
            {submit.isPending && <Spinner />}
            Continue
          </Button>
        }
      >
        <FieldGroup className="gap-5">
          <Field data-invalid={invalid("code")}>
            <FieldLabel htmlFor="setup-code">Setup code</FieldLabel>
            <Input
              id="setup-code"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder="XXXX-XXXX-XXXX"
              className="font-mono tracking-wider uppercase placeholder:tracking-wider"
              value={code}
              aria-invalid={invalid("code")}
              onChange={(e) => {
                setCode(e.target.value)
                clear()
              }}
            />
            {invalid("code") ? (
              <FieldError>{error!.text}</FieldError>
            ) : (
              <FieldDescription>
                florin printed it when it started.{" "}
                <code className="font-mono text-[12px]">florin setup-code</code>{" "}
                shows it again.
              </FieldDescription>
            )}
          </Field>
          <Field data-invalid={invalid("password")}>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              value={password}
              aria-invalid={invalid("password")}
              onChange={(e) => {
                setPassword(e.target.value)
                clear()
              }}
            />
            {invalid("password") && <FieldError>{error!.text}</FieldError>}
          </Field>
          <Field data-invalid={invalid("confirm")}>
            <FieldLabel htmlFor="confirm">Confirm password</FieldLabel>
            <Input
              id="confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              aria-invalid={invalid("confirm")}
              onChange={(e) => {
                setConfirm(e.target.value)
                clear()
              }}
            />
            {invalid("confirm") && <FieldError>{error!.text}</FieldError>}
          </Field>
          <Field data-invalid={invalid("currency")}>
            <FieldLabel htmlFor="currency">Budget currency</FieldLabel>
            {status.currencyFixed ? (
              <p className="flex h-8 items-center gap-2 text-sm">
                <span className="font-medium">{status.currency}</span>
                <span className="text-muted-foreground">
                  Fixed once transactions exist
                </span>
              </p>
            ) : (
              <Select value={currency} onValueChange={setCurrency}>
                <SelectTrigger id="currency" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-72">
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      <span className="w-9 font-medium">{c}</span>
                      <span className="text-muted-foreground">
                        {currencyName(c, browserLocale())}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {invalid("currency") && <FieldError>{error!.text}</FieldError>}
          </Field>
        </FieldGroup>
      </StepCard>
    </form>
  )
}

// ------------------------------------------------- 2. accounts, categories

/** What step 2 shows: the parts that still apply when it opens. */
export type StartParts = {
  accounts: boolean
  categories: boolean
  assistant: boolean
}

export function StartStep({
  parts,
  onDone,
}: {
  parts: StartParts
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const [groups, setGroups] = useState(starterGroups)
  const apply = useMutation({
    mutationFn: (body: StarterCategories) =>
      api("/setup/categories", { method: "POST", body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["categories"] })
      void queryClient.invalidateQueries({ queryKey: ["budget"] })
      onDone()
    },
  })
  // Unticking every category starts empty, as "Start empty" did.
  const finish = () =>
    parts.categories ? apply.mutate({ groups: chosen(groups) }) : onDone()

  return (
    <StepCard
      title="Start with what you have"
      footer={
        <Button disabled={apply.isPending} onClick={finish}>
          {apply.isPending && <Spinner />}
          {embedded ? "Open Money" : "Open florin"}
        </Button>
      }
    >
      <AccountsPart />
      {parts.categories && (
        <CategoriesPart groups={groups} onChange={setGroups} />
      )}
      {apply.error && (
        <p role="alert" className="text-sm text-negative">
          {capitalise(apply.error.message)}
        </p>
      )}
      {parts.assistant && <AssistantPart />}
    </StepCard>
  )
}

// ------------------------------------------------------------- accounts

type Adding = "manual" | "bank" | "ibkr" | "snaptrade" | null

function AccountsPart() {
  const accounts = openAccounts(useQuery(queries.accounts()).data)
  const budgetCurrency = useQuery(queries.settings()).data?.currency
  const [adding, setAdding] = useState<Adding>(null)
  const open = (to: Adding) => () => setAdding(to)
  const close = (o: boolean) => !o && setAdding(null)

  return (
    <Part title="Accounts">
      {accounts.length > 0 && (
        <ul className="flex flex-col">
          {accounts.map((a) => (
            <li
              key={a.id}
              className="flex h-10 items-center justify-between gap-4 border-b border-rule text-sm"
            >
              <span className="truncate">{a.name}</span>
              <Money
                cents={a.balance}
                currency={a.currency}
                symbol={a.currency !== budgetCurrency}
                className="text-muted-foreground"
              />
            </li>
          ))}
        </ul>
      )}
      {adding === "manual" ? (
        <div className="pt-2">
          <AddAccountForm
            onAdded={() => setAdding(null)}
            onCancel={() => setAdding(null)}
          />
        </div>
      ) : (
        <ul className="flex flex-wrap gap-x-6">
          <Way onClick={open("manual")}>
            {accounts.length ? "Add another" : "Add by hand"}
          </Way>
          <Way onClick={open("bank")}>Link a bank</Way>
          <Way onClick={open("ibkr")}>Interactive Brokers</Way>
          <Way onClick={open("snaptrade")}>SnapTrade</Way>
        </ul>
      )}
      {/* Always mounted: the bank's redirect comes back here and the dialog
          reopens itself to link the accounts. */}
      <ConnectBankDialog open={adding === "bank"} onOpenChange={close} />
      <ConnectIbkrDialog open={adding === "ibkr"} onOpenChange={close} />
      {adding === "snaptrade" && (
        <ConnectSnapTradeDialog
          open
          onOpenChange={close}
          mode="connect"
          linkedExternalIds={[]}
        />
      )}
    </Part>
  )
}

/** One way to add accounts: a quiet text button with a plus. */
function Way({
  onClick,
  children,
}: {
  onClick: () => void
  children: ReactNode
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="-mx-1 flex h-11 items-center gap-1.5 rounded-md px-1 text-left text-sm font-medium outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <PlusIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span>{children}</span>
      </button>
    </li>
  )
}

// ----------------------------------------------------------- categories

const STARTER: StarterCategories["groups"] = [
  {
    name: "Bills",
    categories: ["Rent", "Utilities", "Phone & internet", "Insurance"],
  },
  {
    name: "Everyday",
    categories: ["Groceries", "Eating out", "Transport", "Household"],
  },
  {
    name: "Lifestyle",
    categories: ["Shopping", "Entertainment", "Health", "Subscriptions"],
  },
  { name: "Savings", categories: ["Emergency fund", "Holidays"] },
]

type Item = { name: string; on: boolean }
type Group = { name: string; items: Item[] }

const starterGroups = (): Group[] =>
  STARTER.map((g) => ({
    name: g.name,
    items: g.categories.map((name): Item => ({ name, on: true })),
  }))

/** The ticked, named categories, by group; groups left empty dropped. */
function chosen(groups: Group[]): StarterCategories["groups"] {
  return groups
    .map((g) => ({
      name: g.name,
      categories: g.items
        .filter((i) => i.on && i.name.trim())
        .map((i) => i.name.trim()),
    }))
    .filter((g) => g.categories.length)
}

function CategoriesPart({
  groups,
  onChange,
}: {
  groups: Group[]
  onChange: (groups: Group[]) => void
}) {
  const count = chosen(groups).reduce((n, g) => n + g.categories.length, 0)
  const update = (gi: number, ii: number, item: Partial<Item>) =>
    onChange(
      groups.map((g, j) =>
        j !== gi
          ? g
          : {
              ...g,
              items: g.items.map((it, k) =>
                k === ii ? { ...it, ...item } : it
              ),
            }
      )
    )
  const all = count > 0

  return (
    <Part
      title="Categories"
      aside={
        <button
          type="button"
          className="text-xs text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:underline"
          onClick={() =>
            onChange(
              groups.map((g) => ({
                ...g,
                items: g.items.map((i) => ({ ...i, on: !all })),
              }))
            )
          }
        >
          {all ? "Start empty" : "Use all"}
        </button>
      }
    >
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 pt-1 sm:grid-cols-4">
        {groups.map((g, gi) => (
          <fieldset key={g.name} className="flex min-w-0 flex-col">
            <legend className="mb-1 text-[13px] font-medium">{g.name}</legend>
            {g.items.map((item, ii) => (
              <div key={ii} className="flex h-8 items-center gap-2">
                <Checkbox
                  checked={item.on}
                  onCheckedChange={(v) => update(gi, ii, { on: v === true })}
                  aria-label={`Use ${item.name}`}
                />
                <input
                  value={item.name}
                  onChange={(e) => update(gi, ii, { name: e.target.value })}
                  aria-label={`${g.name} category name`}
                  className={cn(
                    "-mx-1 h-7 min-w-0 flex-1 rounded-md bg-transparent px-1 text-sm outline-none hover:bg-muted/60 focus-visible:bg-muted focus-visible:ring-0",
                    !item.on && "text-muted-foreground line-through"
                  )}
                />
              </div>
            ))}
          </fieldset>
        ))}
      </div>
    </Part>
  )
}

// ------------------------------------------------------------ assistant

function AssistantPart() {
  const url = useMcpUrl()
  const [open, setOpen] = useState(false)
  const [created, setCreated] = useState<CreatedMcpToken | null>(null)
  return (
    <Part title="Assistant">
      {!open ? (
        <ul className="flex flex-wrap gap-x-6">
          <Way onClick={() => setOpen(true)}>Connect over MCP</Way>
        </ul>
      ) : (
        <div className="flex flex-col gap-5 pt-2">
          <Field>
            <FieldLabel>Endpoint</FieldLabel>
            {url && <CopyField value={url} label="Endpoint" />}
          </Field>
          {created ? (
            <CreatedToken token={created} />
          ) : (
            <NewTokenForm
              inline
              onCreated={setCreated}
              footer={(pending) => (
                <Button type="submit" variant="outline" disabled={pending}>
                  {pending && <Spinner />}
                  Create
                </Button>
              )}
            />
          )}
        </div>
      )}
    </Part>
  )
}

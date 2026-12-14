// Connecting SnapTrade: the two keys from SnapTrade's API Key page (skipped
// when linking another account with the saved keys), then SnapTrade's account
// and the florin investment account to keep it in (or a new one). florin
// checks both with SnapTrade before it keeps anything, then syncs.
import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  useConnectSnapTrade,
  useSnapTradeAccounts,
  useUpdateSnapTradeKeys,
} from "./use-snaptrade"
import type { SnapTradeAccount, SnapTradeKeys } from "@/shared/snaptrade"
import type { Account } from "@/shared/types"
import { queries } from "@/lib/api"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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

export type SnapTradeDialogMode = "connect" | "link" | "keys"

type DialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: SnapTradeDialogMode
  /** SnapTrade account ids already linked in florin, hidden from the picker. */
  linkedExternalIds?: string[]
}

export function ConnectSnapTradeDialog({
  open,
  onOpenChange,
  mode,
  linkedExternalIds = [],
}: DialogProps) {
  const title =
    mode === "link"
      ? "Link an account"
      : mode === "keys"
        ? "Change SnapTrade keys"
        : "Connect SnapTrade"
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {mode !== "link" && (
            <DialogDescription>
              Paste the Client ID and Consumer Key from SnapTrade&rsquo;s
              dashboard, under API Key.
            </DialogDescription>
          )}
        </DialogHeader>
        {open &&
          (mode === "keys" ? (
            <UpdateKeysStep onDone={() => onOpenChange(false)} />
          ) : (
            <Steps
              savedKeys={mode === "link"}
              linkedExternalIds={linkedExternalIds}
              onDone={() => onOpenChange(false)}
            />
          ))}
      </DialogContent>
    </Dialog>
  )
}

function UpdateKeysStep({ onDone }: { onDone: () => void }) {
  const update = useUpdateSnapTradeKeys()
  return (
    <KeysForm
      submitLabel="Save"
      pendingLabel="Syncing with SnapTrade…"
      pending={update.isPending}
      error={update.isError ? update.error.message : null}
      onSubmit={(keys) => update.mutate(keys, { onSuccess: onDone })}
    />
  )
}

function Steps({
  savedKeys,
  linkedExternalIds,
  onDone,
}: {
  savedKeys: boolean
  linkedExternalIds: string[]
  onDone: () => void
}) {
  const [keys, setKeys] = useState<SnapTradeKeys | null>(null)
  const accounts = useSnapTradeAccounts()
  const { mutate } = accounts
  // With saved keys, ask SnapTrade for the accounts straight away.
  useEffect(() => {
    if (savedKeys) mutate({})
  }, [savedKeys, mutate])
  if (accounts.data)
    return (
      <Pick
        keys={keys}
        choices={accounts.data}
        linkedExternalIds={linkedExternalIds}
        submitLabel={savedKeys ? "Link" : "Connect"}
        onDone={onDone}
      />
    )
  if (savedKeys)
    return accounts.isError ? (
      <FieldError>{accounts.error.message}</FieldError>
    ) : (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner /> Asking SnapTrade for your accounts…
      </p>
    )
  return (
    <KeysForm
      submitLabel="Next"
      pending={accounts.isPending}
      error={accounts.isError ? accounts.error.message : null}
      onSubmit={(k) => {
        setKeys(k)
        accounts.mutate(k)
      }}
    />
  )
}

function KeysForm({
  submitLabel,
  pendingLabel,
  pending,
  error,
  onSubmit,
}: {
  submitLabel: string
  pendingLabel?: string
  pending: boolean
  error: string | null
  onSubmit: (keys: SnapTradeKeys) => void
}) {
  const [clientId, setClientId] = useState("")
  const [consumerKey, setConsumerKey] = useState("")
  const ready = clientId.trim() !== "" && consumerKey.trim() !== ""
  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready && !pending)
          onSubmit({
            clientId: clientId.trim(),
            consumerKey: consumerKey.trim(),
          })
      }}
    >
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="snaptrade-client">Client ID</FieldLabel>
          <Input
            id="snaptrade-client"
            autoComplete="off"
            spellCheck={false}
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            disabled={pending}
            autoFocus
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="snaptrade-key">Consumer Key</FieldLabel>
          <Input
            id="snaptrade-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={consumerKey}
            onChange={(e) => setConsumerKey(e.target.value)}
            disabled={pending}
          />
        </Field>
        {error && <FieldError>{error}</FieldError>}
      </FieldGroup>
      <DialogFooter className="items-center">
        {pending && pendingLabel && (
          <span className="mr-auto text-sm text-muted-foreground">
            {pendingLabel}
          </span>
        )}
        <Button type="submit" disabled={!ready || pending}>
          {pending && <Spinner />}
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** A florin account SnapTrade's account can go into: an unlinked investment account in its currency. */
function fits(a: Account, choice: SnapTradeAccount | undefined): boolean {
  return (
    a.type === "investment" &&
    !a.closed &&
    !a.provider &&
    (!choice?.currency || a.currency === choice.currency)
  )
}

function Pick({
  keys,
  choices,
  linkedExternalIds,
  submitLabel,
  onDone,
}: {
  keys: SnapTradeKeys | null
  choices: SnapTradeAccount[]
  linkedExternalIds: string[]
  submitLabel: string
  onDone: () => void
}) {
  const all = useQuery(queries.accounts()).data ?? []
  const connect = useConnectSnapTrade()
  const linked = new Set(linkedExternalIds)
  const available = choices.filter((c) => !linked.has(c.id))
  const [remoteId, setRemoteId] = useState(available[0]?.id ?? "")
  const remote = available.find((c) => c.id === remoteId) ?? available[0]
  const options = all.filter((a) => fits(a, remote))
  // Suggest an unlinked account named like the broker (e.g. one filled from
  // Schwab's files), else create a new one named after the brokerage.
  const brokerName = remote?.name.split(" · ")[0] ?? ""
  const broker = brokerName.toLowerCase()
  const suggested = options.find(
    (a) => broker && a.name.toLowerCase().includes(broker)
  )
  const [picked, setPicked] = useState<string | null>(null)
  const target = picked ?? (suggested ? String(suggested.id) : "new")
  const newLabel =
    brokerName && brokerName !== "the brokerage"
      ? `New ${brokerName} account`
      : "New investment account"

  if (!choices.length)
    return (
      <p className="text-sm">
        SnapTrade has no investment account for these keys yet. Link your
        brokerage in SnapTrade&rsquo;s dashboard under Connections first, then
        come back.
      </p>
    )
  if (!available.length)
    return (
      <p className="text-sm">
        Every investment account in SnapTrade is already linked in florin. Link
        another brokerage in SnapTrade&rsquo;s dashboard under Connections
        first, then come back.
      </p>
    )
  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        if (connect.isPending || !remote) return
        connect.mutate(
          {
            ...(keys ?? {}),
            snaptradeAccountId: remote.id,
            accountId: target === "new" ? null : Number(target),
          },
          { onSuccess: onDone }
        )
      }}
    >
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="snaptrade-remote">In SnapTrade</FieldLabel>
          {available.length === 1 ? (
            <p id="snaptrade-remote" className="text-sm">
              {remote?.name}
            </p>
          ) : (
            <Select
              value={remote?.id ?? ""}
              onValueChange={(id) => {
                setRemoteId(id)
                setPicked(null)
              }}
            >
              <SelectTrigger id="snaptrade-remote" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {available.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor="snaptrade-target">In florin</FieldLabel>
          <Select value={target} onValueChange={setPicked}>
            <SelectTrigger id="snaptrade-target" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="new">{newLabel}</SelectItem>
              {options.map((a) => (
                <SelectItem key={a.id} value={String(a.id)}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            An existing account keeps its history; florin adds only what it
            doesn&rsquo;t have.
          </FieldDescription>
        </Field>
        {connect.isError && <FieldError>{connect.error.message}</FieldError>}
      </FieldGroup>
      <DialogFooter className="items-center">
        {connect.isPending && (
          <span className="mr-auto text-sm text-muted-foreground">
            Syncing with SnapTrade…
          </span>
        )}
        <Button type="submit" disabled={connect.isPending || !remote}>
          {connect.isPending && <Spinner />}
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  )
}

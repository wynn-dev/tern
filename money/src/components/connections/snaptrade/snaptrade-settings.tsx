// Settings › Connections › SnapTrade: every brokerage account it keeps up to
// date with its value, and only when something is wrong that account's error
// and the one step that fixes it. Link account adds another; Sync now, the
// keys and Disconnect sit in the section's ⋯ menu, Unlink in each account's.
import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { toast } from "sonner"
import { ConnectSnapTradeDialog } from "./connect-snaptrade-dialog"
import {
  useDisconnectSnapTrade,
  useSnapTradeStatus,
  useSyncSnapTrade,
  useUnlinkSnapTradeAccount,
} from "./use-snaptrade"
import type { SnapTradeDialogMode } from "./connect-snaptrade-dialog"
import type { SnapTradeLinked, SnapTradeStatus } from "@/shared/snaptrade"
import { formatDate } from "@/lib/format"
import {
  firstSentence,
  snaptradeRecovery,
} from "@/components/connections/recovery"
import { LinkedRow, RowMenu, Synced } from "@/components/connections/linked-row"
import { Money } from "@/components/money"
import { Aside, SettingsRow, SettingsSection } from "@/components/settings/row"
import { SectionError, SkeletonRows } from "@/components/states"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"

/** Whether florin has anything of SnapTrade's: keys, or linked accounts. */
export function snaptradeStarted(s: SnapTradeStatus): boolean {
  return s.keys.set || s.accounts.length > 0
}

/** The section, with its #snaptrade anchor. */
export function SnapTradeSettings() {
  const status = useSnapTradeStatus()
  if (status.isPending || status.isError)
    return (
      <SettingsSection id="snaptrade" title="SnapTrade">
        {status.isPending ? (
          <SkeletonRows rows={2} />
        ) : (
          <SectionError
            onRetry={() => void status.refetch()}
            retrying={status.isFetching}
          />
        )}
      </SettingsSection>
    )
  return <Accounts status={status.data} />
}

/** SnapTrade before its keys are saved: one row in the "Link" group. */
export function SnapTradeLinkRow() {
  const [open, setOpen] = useState(false)
  return (
    <div
      id="snaptrade"
      className="scroll-mt-20 border-b border-rule last:border-b-0"
    >
      <SettingsRow title="Brokerage accounts">
        <Aside>SnapTrade</Aside>
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          Connect
        </Button>
      </SettingsRow>
      {open && (
        <ConnectSnapTradeDialog
          open
          onOpenChange={setOpen}
          mode="connect"
          linkedExternalIds={[]}
        />
      )}
    </div>
  )
}

type Confirm = { kind: "unlink"; account: SnapTradeLinked } | { kind: "all" }

function Accounts({ status }: { status: SnapTradeStatus }) {
  const [dialog, setDialog] = useState<SnapTradeDialogMode | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const sync = useSyncSnapTrade()
  const unlink = useUnlinkSnapTradeAccount()
  const disconnect = useDisconnectSnapTrade()
  const running = status.running || sync.isPending
  const hasAccountErrors = status.accounts.some((a) => a.lastError)
  const generalError =
    status.keys.set && status.lastError && !hasAccountErrors
      ? status.lastError
      : null

  /**
   * What went wrong and its step: new keys, a retry, or, for a connection
   * lost in SnapTrade, where to reconnect it (no button: a retry can't).
   */
  const problemFor = (error: string) =>
    snaptradeRecovery(error).kind === "elsewhere"
      ? {
          text: `${firstSentence(error, Infinity)}.`,
          tone: "negative" as const,
          next: "Reconnect it in SnapTrade’s dashboard, under Connections. florin syncs again on its own.",
        }
      : { text: error, tone: "negative" as const }
  const fixFor = (error: string) => {
    const recovery = snaptradeRecovery(error)
    if (recovery.kind === "elsewhere") return undefined
    if (recovery.kind === "settings")
      return (
        <Button variant="outline" size="sm" onClick={() => setDialog("keys")}>
          {recovery.label}
        </Button>
      )
    return (
      <Button
        variant="outline"
        size="sm"
        disabled={running}
        onClick={() => sync.mutate()}
      >
        {running && <Spinner />}
        Retry
      </Button>
    )
  }

  return (
    <SettingsSection
      id="snaptrade"
      title="SnapTrade"
      aside="Brokerage accounts"
      action={
        <>
          {status.keys.set && (
            <Button
              variant="outline"
              size="sm"
              disabled={running}
              onClick={() => setDialog("link")}
            >
              Link account
            </Button>
          )}
          <RowMenu label="SnapTrade">
            <DropdownMenuItem
              disabled={running || !status.configured}
              onSelect={() => sync.mutate()}
            >
              {running ? "Syncing…" : "Sync now"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() =>
                setDialog(
                  status.keys.set && status.accounts.length > 0
                    ? "keys"
                    : "connect"
                )
              }
            >
              {status.keys.set ? "Change keys…" : "Add keys…"}
            </DropdownMenuItem>
            {status.keys.setAt && (
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                Keys added {formatDate(status.keys.setAt.slice(0, 10))}
              </DropdownMenuLabel>
            )}
            {status.keys.set && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={disconnect.isPending || running}
                  onSelect={() => setConfirm({ kind: "all" })}
                >
                  Disconnect…
                </DropdownMenuItem>
              </>
            )}
          </RowMenu>
        </>
      }
    >
      {!status.keys.set && (
        <LinkedRow
          label="SnapTrade keys"
          title="SnapTrade keys"
          problem={{ text: "No keys saved", tone: "negative" }}
          fix={
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDialog("connect")}
            >
              Add keys
            </Button>
          }
        />
      )}
      {generalError && (
        <LinkedRow
          label="Last sync"
          title="Last sync failed"
          problem={problemFor(generalError)}
          fix={fixFor(generalError)}
        />
      )}
      {status.accounts.map((account) => (
        <LinkedRow
          key={account.id}
          label={account.name}
          title={
            <Link
              to="/accounts/$id"
              params={{ id: String(account.id) }}
              className="hover:underline"
            >
              {account.name}
            </Link>
          }
          detail={running ? "Syncing…" : <Synced at={account.lastSyncAt} />}
          value={
            account.value !== null ? (
              <Money cents={account.value} currency={account.currency} />
            ) : undefined
          }
          problem={account.lastError ? problemFor(account.lastError) : null}
          fix={account.lastError ? fixFor(account.lastError) : undefined}
          menu={
            <DropdownMenuItem
              variant="destructive"
              disabled={unlink.isPending || running}
              onSelect={() => setConfirm({ kind: "unlink", account })}
            >
              Unlink…
            </DropdownMenuItem>
          }
        />
      ))}
      {status.keys.set && !status.accounts.length && (
        <SettingsRow title="No account linked">
          <Aside>Link one to sync it daily</Aside>
        </SettingsRow>
      )}
      {dialog && (
        <ConnectSnapTradeDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          mode={dialog}
          linkedExternalIds={status.accounts.map((a) => a.externalId)}
        />
      )}
      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "unlink"
                ? `Unlink ${confirm.account.name}?`
                : "Disconnect SnapTrade?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "unlink"
                ? "florin stops syncing this account. It keeps its history."
                : "florin forgets the keys and stops syncing every account. They keep their history."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirm?.kind === "unlink")
                  unlink.mutate(confirm.account.id, {
                    onError: (e) => toast.error(e.message),
                  })
                else
                  disconnect.mutate(undefined, {
                    onError: (e) => toast.error(e.message),
                  })
              }}
            >
              {confirm?.kind === "unlink" ? "Unlink" : "Disconnect"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  )
}

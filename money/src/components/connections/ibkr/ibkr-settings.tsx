// Settings › Connections › Interactive Brokers: the accounts the Flex report
// keeps up to date, and only when something is wrong (a failed report,
// sections the query lacks) what and the one step that fixes it: a new
// token, another query, or a retry. Pull now, the token, the query id and
// Disconnect sit in the section's ⋯ menu.
import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { ConnectIbkrDialog, CredentialsDialog } from "./connect-ibkr-dialog"
import {
  useDisconnectIbkr,
  useIbkrStatus,
  usePullIbkr,
  useUntil,
} from "./use-ibkr"
import type { IbkrStatus } from "@/shared/ibkr"
import { formatDate, formatTime } from "@/lib/format"
import { ibkrRecovery } from "@/components/connections/recovery"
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

/** Whether florin has anything of IBKR's: a token, or a working connection. */
export function ibkrStarted(s: IbkrStatus): boolean {
  return s.configured || s.token.set
}

/** The section, with its #ibkr anchor. */
export function IbkrSettings() {
  const status = useIbkrStatus()
  if (status.isPending || status.isError)
    return (
      <SettingsSection id="ibkr" title="Interactive Brokers">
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
  return <Connected status={status.data} />
}

/** Interactive Brokers before it's connected: one row in the "Link" group. */
export function IbkrLinkRow() {
  const [open, setOpen] = useState(false)
  return (
    <div
      id="ibkr"
      className="scroll-mt-20 border-b border-rule last:border-b-0"
    >
      <SettingsRow title="Interactive Brokers">
        <Aside>Flex report</Aside>
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          Connect
        </Button>
      </SettingsRow>
      <ConnectIbkrDialog open={open} onOpenChange={setOpen} />
    </div>
  )
}

function Connected({ status }: { status: IbkrStatus }) {
  const [change, setChange] = useState<"token" | "query" | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const pull = usePullIbkr()
  const disconnect = useDisconnectIbkr()
  const waiting = useUntil(status.nextPullAllowedAt)
  const running = status.running || pull.isPending
  // A refused pull (IBKR's limit) isn't stored as the connection's error; show it here.
  const pullError =
    pull.isError && pull.error.message !== status.lastError
      ? pull.error.message
      : null
  const error = pullError ?? status.lastError
  const recovery = error ? ibkrRecovery(error) : null

  const fix =
    recovery?.kind === "settings" ? (
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          status.token.set
            ? setChange(recovery.label === "Update token" ? "token" : "query")
            : setConnecting(true)
        }
      >
        {recovery.label}
      </Button>
    ) : recovery ? (
      <Button
        variant="outline"
        size="sm"
        disabled={running || waiting}
        onClick={() => pull.mutate()}
      >
        {running && <Spinner />}
        {waiting && status.nextPullAllowedAt
          ? `Retry at ${formatTime(status.nextPullAllowedAt)}`
          : "Retry"}
      </Button>
    ) : null

  return (
    <SettingsSection
      id="ibkr"
      title="Interactive Brokers"
      aside={status.queryId ? `Flex query ${status.queryId}` : "Flex report"}
      action={
        <RowMenu label="Interactive Brokers">
          <DropdownMenuItem
            disabled={running || waiting || !status.configured}
            onSelect={() => pull.mutate()}
          >
            {running ? "Pulling…" : "Pull now"}
          </DropdownMenuItem>
          {waiting && status.nextPullAllowedAt && (
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Next pull allowed at {formatTime(status.nextPullAllowedAt)}
            </DropdownMenuLabel>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setChange("token")}>
            Change Flex token…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setChange("query")}>
            Change query ID…
          </DropdownMenuItem>
          {status.token.setAt && (
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Token added {formatDate(status.token.setAt.slice(0, 10))}
            </DropdownMenuLabel>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={disconnect.isPending || running}
            onSelect={() => setConfirming(true)}
          >
            Disconnect…
          </DropdownMenuItem>
        </RowMenu>
      }
    >
      {error && (
        <LinkedRow
          label="Last report"
          title="Last report failed"
          problem={{ text: error, tone: "negative" }}
          fix={fix}
        />
      )}
      {status.missingSections.length > 0 && (
        <LinkedRow
          label="Flex query"
          title="Flex query"
          problem={{
            text: `It lacks ${listText(status.missingSections)}. Tick ${
              status.missingSections.length === 1 ? "it" : "them"
            } in IBKR's Flex query so florin gets everything.`,
            tone: "warning",
          }}
        />
      )}
      {status.accounts.map((a) => (
        <LinkedRow
          key={a.id}
          label={a.name}
          title={
            <Link
              to="/accounts/$id"
              params={{ id: String(a.id) }}
              className="hover:underline"
            >
              {a.name}
            </Link>
          }
          detail={
            <>
              {a.maskedId} ·{" "}
              {running ? (
                "pulling…"
              ) : (
                <Synced at={status.lastReportAt} verb="report" />
              )}
            </>
          }
          value={
            a.value !== null ? (
              <Money cents={a.value} currency={a.currency} />
            ) : undefined
          }
        />
      ))}
      {!status.accounts.length && !error && (
        <SettingsRow title="No account yet">
          <Aside>
            {running ? "Pulling the first report…" : "Waiting for a report"}
          </Aside>
        </SettingsRow>
      )}
      {change && (
        <CredentialsDialog
          open
          onOpenChange={(open) => !open && setChange(null)}
          change={change}
          queryId={status.queryId ?? ""}
        />
      )}
      <ConnectIbkrDialog open={connecting} onOpenChange={setConnecting} />
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Interactive Brokers?</AlertDialogTitle>
            <AlertDialogDescription>
              florin forgets the Flex token and stops pulling reports. The
              accounts keep their history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => disconnect.mutate()}
            >
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  )
}

function listText(items: string[]): string {
  if (items.length < 2) return items.join("")
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`
}

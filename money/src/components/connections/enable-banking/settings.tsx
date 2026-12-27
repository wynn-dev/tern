import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { ConnectBankDialog } from "./connect-bank-dialog"
import { CopyField } from "./copy-field"
import { CredentialsForm } from "./credentials-form"
import {
  describeSync,
  disconnectLink,
  ebQueries,
  renewLink,
  setSyncHours,
  syncLink,
} from "./api"
import type {
  BankLink,
  EnableBankingStatus,
  SyncHours,
} from "@/shared/enablebanking"
import { formatDate } from "@/lib/format"
import { useCopy } from "@/components/settings/mcp"
import { LinkedRow, RowMenu, Synced } from "@/components/connections/linked-row"
import { SectionError, SkeletonRows } from "@/components/states"
import { Aside, SettingsRow, SettingsSection } from "@/components/settings/row"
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
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"

const INTERVALS: { hours: SyncHours; label: string }[] = [
  { hours: 6, label: "Every 6 hours" },
  { hours: 12, label: "Every 12 hours" },
  { hours: 24, label: "Daily" },
]

type Editing = "appId" | "privateKey" | "both"

/** Whether florin has anything of Enable Banking's: keys or a linked bank. */
export function bankingStarted(s: EnableBankingStatus): boolean {
  return s.appId.set || s.privateKey.set || s.links.length > 0
}

/**
 * Settings › Connections › Banks: every linked bank with the accounts it
 * feeds, and only when something is wrong (access ending, a failed sync, the
 * application's setup) what and the one step that fixes it. The application
 * id, private key, redirect URL and sync interval sit in the section's ⋯
 * menu; Renew, Choose accounts and Disconnect in each bank's. The key values
 * are never shown. Renders its own section, with the #enable-banking anchor.
 */
export function EnableBankingSettings() {
  const status = useQuery(ebQueries.status())
  if (status.isPending)
    return (
      <SettingsSection id="enable-banking" title="Banks">
        <SkeletonRows rows={3} />
      </SettingsSection>
    )
  if (status.error)
    return (
      <SettingsSection id="enable-banking" title="Banks">
        <SectionError
          onRetry={() => void status.refetch()}
          retrying={status.isFetching}
        />
      </SettingsSection>
    )
  return <Banks status={status.data} />
}

function Banks({ status: s }: { status: EnableBankingStatus }) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<Editing | null>(null)
  const [connecting, setConnecting] = useState(false)
  const interval = useMutation({
    mutationFn: setSyncHours,
    onSuccess: (next) =>
      queryClient.setQueryData(ebQueries.status().queryKey, next),
    onError: (e) => toast.error(e.message),
  })
  const app = s.application
  const keysSet = s.appId.set && s.privateKey.set
  const [, copy] = useCopy("Copied the redirect URL")

  return (
    <SettingsSection
      id="enable-banking"
      title="Banks"
      aside={[
        "Enable Banking",
        app && (app.environment === "SANDBOX" ? "Sandbox" : null),
        INTERVALS.find((i) => i.hours === s.syncHours)?.label.toLowerCase(),
      ]
        .filter(Boolean)
        .join(", ")}
      action={
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setConnecting(true)}
          >
            Link a bank
          </Button>
          <RowMenu label="Enable Banking">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Sync
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={String(s.syncHours)}
              onValueChange={(v) => interval.mutate(Number(v) as SyncHours)}
            >
              {INTERVALS.map((i) => (
                <DropdownMenuRadioItem key={i.hours} value={String(i.hours)}>
                  {i.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => setEditing(s.privateKey.set ? "appId" : "both")}
            >
              {s.appId.set ? "Change application ID…" : "Add application ID…"}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => setEditing(s.appId.set ? "privateKey" : "both")}
            >
              {s.privateKey.set ? "Replace private key…" : "Add private key…"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(s.redirectUrl)}>
              Copy redirect URL
            </DropdownMenuItem>
            {s.privateKey.setAt && (
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                Key added {formatDate(s.privateKey.setAt.slice(0, 10))}
                {app && `, ${app.name}`}
              </DropdownMenuLabel>
            )}
          </RowMenu>
        </>
      }
    >
      {/* The application's own problems first: no bank syncs until they're fixed. */}
      {!keysSet && (
        <LinkedRow
          label="Enable Banking keys"
          title="Enable Banking keys"
          problem={{
            text: s.appId.set
              ? "The private key is missing"
              : s.privateKey.set
                ? "The application ID is missing"
                : "No application ID or private key",
            tone: "negative",
          }}
          fix={
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setEditing(
                  s.appId.set
                    ? "privateKey"
                    : s.privateKey.set
                      ? "appId"
                      : "both"
                )
              }
            >
              Add keys
            </Button>
          }
        />
      )}
      {keysSet && !app && s.applicationError && (
        <LinkedRow
          label="Enable Banking application"
          title="Enable Banking application"
          problem={{ text: s.applicationError, tone: "negative" }}
          fix={
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditing("both")}
            >
              Update keys
            </Button>
          }
        />
      )}
      {app && !app.active && (
        <LinkedRow
          label={app.name}
          title={app.name}
          problem={{
            text: "Inactive at Enable Banking: activate it there to link banks",
            tone: "warning",
          }}
        />
      )}
      {app && !app.redirectRegistered && (
        <SettingsRow title="Register this URL" htmlFor="eb-redirect">
          <span className="shrink-0 text-[13px] text-warning max-sm:hidden @max-xs:inline">
            Not registered
          </span>
          <CopyField
            id="eb-redirect"
            value={s.redirectUrl}
            className="w-[24rem] min-w-0 shrink @max-xs:w-full"
          />
        </SettingsRow>
      )}
      {s.links.map((link) => (
        <LinkRow key={link.id} link={link} />
      ))}
      {!s.links.length && (
        <SettingsRow title="No bank linked">
          <Aside>Link one to sync its accounts</Aside>
        </SettingsRow>
      )}

      <Dialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editing === "appId"
                ? "Application ID"
                : editing === "privateKey"
                  ? "Private key"
                  : "Enable Banking application"}
            </DialogTitle>
          </DialogHeader>
          {editing && (
            <CredentialsForm
              fields={editing}
              onDone={() => setEditing(null)}
              onCancel={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      {/* Always mounted: the bank's redirect comes back here and the dialog
          reopens itself to link the accounts. */}
      <ConnectBankDialog open={connecting} onOpenChange={setConnecting} />
    </SettingsSection>
  )
}

/**
 * Banks before any Enable Banking setup: one row in the "Link" group. Its
 * dialog asks for the application's keys first. Carries #enable-banking.
 */
export function EnableBankingLinkRow() {
  const [connecting, setConnecting] = useState(false)
  return (
    <div
      id="enable-banking"
      className="scroll-mt-20 border-b border-rule last:border-b-0"
    >
      <SettingsRow title="Banks">
        <Aside>Enable Banking</Aside>
        <Button variant="outline" size="sm" onClick={() => setConnecting(true)}>
          Link a bank
        </Button>
      </SettingsRow>
      <ConnectBankDialog open={connecting} onOpenChange={setConnecting} />
    </div>
  )
}

/** What's wrong with a link, worst first; null when nothing is. */
function linkProblem(
  link: BankLink
): { text: string; tone: "warning" | "negative"; renew: boolean } | null {
  const day = formatDate(link.validUntil.slice(0, 10))
  if (link.state === "revoked")
    return {
      text: "The bank revoked Money's access",
      tone: "negative",
      renew: true,
    }
  if (link.state === "expired")
    return { text: `Access ended ${day}`, tone: "negative", renew: true }
  if (link.state === "expiring")
    return {
      text:
        link.daysLeft <= 0
          ? "Access ends today"
          : `Access ends in ${link.daysLeft} ${link.daysLeft === 1 ? "day" : "days"}, on ${day}`,
      tone: "warning",
      renew: true,
    }
  if (link.lastError)
    return { text: link.lastError, tone: "negative", renew: false }
  return null
}

function LinkRow({ link }: { link: BankLink }) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const [mapping, setMapping] = useState(false)
  const refresh = () => void queryClient.invalidateQueries()
  const sync = useMutation({
    mutationFn: () => syncLink(link.id),
    onSuccess: (r) =>
      r.error
        ? toast.error(r.error)
        : toast(`${link.bank}: ${describeSync(r).toLowerCase()}`),
    onError: (e) => toast.error(e.message),
    onSettled: refresh,
  })
  const renew = useMutation({
    mutationFn: () => renewLink(link.id),
    onError: (e) => toast.error(e.message),
  })
  const disconnect = useMutation({
    mutationFn: () => disconnectLink(link.id),
    onError: (e) => toast.error(e.message),
    onSettled: refresh,
  })
  const linked = link.accounts.filter((a) => a.accountName)
  const unlinked = link.accounts.filter((a) => !a.accountName)
  const problem = linkProblem(link)
  const ended = link.state === "expired" || link.state === "revoked"
  const syncing = sync.isPending || link.syncing
  const canSync = linked.length > 0 && !ended

  const fix = problem?.renew ? (
    <Button
      variant="outline"
      size="sm"
      disabled={renew.isPending}
      onClick={() => renew.mutate()}
    >
      {renew.isPending && <Spinner />}
      Renew access
    </Button>
  ) : problem && canSync ? (
    <Button
      variant="outline"
      size="sm"
      disabled={syncing}
      onClick={() => sync.mutate()}
    >
      {syncing && <Spinner />}
      Retry
    </Button>
  ) : !linked.length && link.accounts.length ? (
    <Button variant="outline" size="sm" onClick={() => setMapping(true)}>
      Choose accounts
    </Button>
  ) : syncing ? (
    <Spinner className="text-muted-foreground" />
  ) : null

  return (
    <>
      <LinkedRow
        label={link.bank}
        title={link.bank}
        detail={
          <>
            {linked.length
              ? linked.map((a) => a.accountName).join(", ")
              : "No accounts chosen"}
            {unlinked.length > 0 &&
              linked.length > 0 &&
              `, ${
                unlinked.length <= 2
                  ? unlinked.map((a) => a.name).join(", ")
                  : `${unlinked.length} others`
              } not synced`}
            {", "}
            {syncing ? "syncing…" : <Synced at={link.lastSyncAt} />}
          </>
        }
        problem={problem}
        fix={fix}
        menu={
          <>
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              {ended ? "Access ended" : "Access until"}{" "}
              {formatDate(link.validUntil.slice(0, 10))}
            </DropdownMenuLabel>
            <DropdownMenuItem
              disabled={!canSync || syncing}
              onSelect={() => sync.mutate()}
            >
              Sync now
            </DropdownMenuItem>
            {!problem?.renew && (
              <DropdownMenuItem
                disabled={renew.isPending}
                onSelect={() => renew.mutate()}
              >
                Renew access
              </DropdownMenuItem>
            )}
            {link.accounts.length > 0 && (
              <DropdownMenuItem onSelect={() => setMapping(true)}>
                Choose accounts…
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={disconnect.isPending}
              onSelect={() => setConfirming(true)}
            >
              Disconnect…
            </DropdownMenuItem>
          </>
        }
      />
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {link.bank}?</AlertDialogTitle>
            <AlertDialogDescription>
              Money stops syncing it and ends its access at Enable Banking. Its
              accounts keep their transactions.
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
      {mapping && (
        <ConnectBankDialog
          open={mapping}
          onOpenChange={setMapping}
          linkId={link.id}
        />
      )}
    </>
  )
}

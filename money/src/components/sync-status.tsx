// The one global place sync state shows: a line in the sidebar footer (and in
// the phone's ⋯ menu) that opens a popover listing each connection, the ones
// that need the person first, each with the one step that fixes it (Renew,
// Retry, or the setting to change). Healthy connections stay quiet: a muted
// "Synced 2 hr ago". It reads the connectors' own status endpoints; with
// nothing connected there is no line at all.
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type { QueryClient } from "@tanstack/react-query"
import { Link, useRouterState } from "@tanstack/react-router"
import { toast } from "sonner"
import { ApiError, api } from "@/lib/api"
import { canManage } from "@/lib/platform"
import { followBank } from "@/components/connections/enable-banking/api"
import { formatDateTime, formatRelative } from "@/lib/format"
import { cn } from "@/lib/utils"
import {
  firstSentence,
  ibkrRecovery,
  snaptradeProblem,
} from "@/components/connections/recovery"
import type { Provider } from "@/components/connections/recovery"
import { invalidateAfterEdit } from "@/components/transactions/queries"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

// The parts of the connectors' status answers this reads
// (src/shared/enablebanking.ts, src/shared/ibkr.ts, src/shared/snaptrade.ts).
type BankLink = {
  id: number
  bank: string
  state: "active" | "expiring" | "expired" | "revoked"
  validUntil: string | null
  daysLeft: number | null
  lastSyncAt: string | null
  lastError: string | null
  syncing: boolean
}
type EnableBankingStatus = { links: BankLink[] }
type IbkrStatus = {
  configured: boolean
  lastPullAt: string | null
  lastError: string | null
  running: boolean
  nextPullAllowedAt: string | null
}
type SnapTradeStatus = {
  configured: boolean
  accounts: {
    id: number
    name: string
    lastSyncAt: string | null
    lastError: string | null
  }[]
  lastSyncAt: string | null
  lastError: string | null
  running: boolean
}

/** A connector's status, or null when it isn't part of this florin (404). */
async function optional<T>(path: string): Promise<T | null> {
  try {
    return await api<T>(path)
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

export type Connection = {
  key: string
  scope: string
  name: string
  lastSyncAt: string | null
  syncing: boolean
  /** What's wrong or about to be, in a few words; null when all is well. */
  problem: string | null
  tone: "ok" | "warning" | "negative"
  action: "sync" | "renew"
  /**
   * When only the person can fix the problem, in the connection's settings
   * (an expired token, keys SnapTrade refuses, a brokerage to reconnect):
   * the button that goes there instead of running `run`.
   */
  fix: { label: string; provider: Provider } | null
  /** When the action can't run yet, why: "Next at 14:20". */
  wait: string | null
  run: () => Promise<unknown>
}

/** Worst first, so a problem is never below the fold of a long list. */
const RANK: Record<Connection["tone"], number> = {
  negative: 0,
  warning: 1,
  ok: 2,
}

const EB_KEY = ["enable-banking"]
const IBKR_KEY = ["connections", "ibkr"]
const SNAPTRADE_KEY = ["connections", "snaptrade"]

/**
 * Each connection florin has, from the connectors' status endpoints. Only an
 * owner sees connections: a ledger-only client in Tern asks for none.
 */
export function useConnections(): Connection[] {
  const enabled = canManage()
  const bank = useQuery({
    enabled,
    queryKey: EB_KEY,
    queryFn: () => optional<EnableBankingStatus>("/connections/enable-banking"),
    refetchInterval: (q) =>
      q.state.data?.links.some((l) => l.syncing) ? 2_000 : 60_000,
  })
  const ibkr = useQuery({
    enabled,
    queryKey: IBKR_KEY,
    queryFn: () => optional<IbkrStatus>("/connections/ibkr"),
    refetchInterval: (q) => (q.state.data?.running ? 2_000 : 60_000),
  })
  const snaptrade = useQuery({
    enabled,
    queryKey: SNAPTRADE_KEY,
    queryFn: () => optional<SnapTradeStatus>("/connections/snaptrade"),
    refetchInterval: (q) => (q.state.data?.running ? 2_000 : 60_000),
  })
  const returnTo = useRouterState({ select: (s) => s.location.href })
  const pending = useMutationState({
    filters: { mutationKey: ["run-connections"], status: "pending" },
    select: (mutation) => mutation.state.variables as Connection[],
  })
  const busy = new Set(pending.flat().map((connection) => connection.scope))
  return connectionRows(bank.data, ibkr.data, snaptrade.data, returnTo, busy)
}

export function connectionRows(
  bank: EnableBankingStatus | null | undefined,
  ibkr: IbkrStatus | null | undefined,
  snaptrade: SnapTradeStatus | null | undefined,
  returnTo: string,
  busy = new Set<string>()
) {
  const connections: Connection[] = []
  for (const link of bank?.links ?? []) {
    if (link.state === "revoked") continue
    const ended = link.state === "expired"
    const ending =
      !ended && link.daysLeft !== null && link.daysLeft <= 7
        ? link.daysLeft
        : null
    const scope = `bank-${link.id}`
    connections.push({
      key: scope,
      scope,
      name: link.bank,
      lastSyncAt: link.lastSyncAt,
      syncing: link.syncing || busy.has(scope),
      problem: ended
        ? "Access ended"
        : ending !== null
          ? ending <= 0
            ? "Access ends today"
            : `Access ends in ${ending} ${ending === 1 ? "day" : "days"}`
          : link.lastError
            ? `Sync failed: ${link.lastError}`
            : null,
      tone:
        ended || link.lastError
          ? "negative"
          : ending !== null
            ? "warning"
            : "ok",
      action: ended || ending !== null ? "renew" : "sync",
      fix: null,
      wait: null,
      run:
        ended || ending !== null
          ? async () => {
              followBank(
                await api<{ url: string; flow?: string }>(
                  `/connections/enable-banking/links/${link.id}/renew`,
                  { method: "POST", body: { returnTo } }
                )
              )
            }
          : () =>
              api(`/connections/enable-banking/links/${link.id}/sync`, {
                method: "POST",
              }),
    })
  }
  if (ibkr?.configured) {
    const next = ibkr.nextPullAllowedAt
    const error = ibkr.lastError
    const recovery = error ? ibkrRecovery(error) : null
    connections.push({
      key: "ibkr",
      scope: "ibkr",
      name: "Interactive Brokers",
      lastSyncAt: ibkr.lastPullAt,
      syncing: ibkr.running || busy.has("ibkr"),
      problem: error ? `Report failed: ${firstSentence(error)}` : null,
      tone: error ? "negative" : "ok",
      action: "sync",
      fix: recovery?.kind === "settings" ? recovery : null,
      wait:
        next && new Date(next) > new Date()
          ? `Next at ${formatDateTime(next).split(", ").at(-1)}`
          : null,
      run: () => api("/connections/ibkr/pull", { method: "POST" }),
    })
  }
  if (snaptrade?.configured) {
    const anyAccountError = snaptrade.accounts.some((a) => a.lastError)
    for (const account of snaptrade.accounts) {
      const error =
        account.lastError ?? (anyAccountError ? null : snaptrade.lastError)
      const said = error ? snaptradeProblem(error) : null
      connections.push({
        key: `snaptrade-${account.id}`,
        scope: "snaptrade",
        name: account.name,
        lastSyncAt: account.lastSyncAt,
        syncing: snaptrade.running || busy.has("snaptrade"),
        problem: said?.problem ?? null,
        tone: error ? "negative" : "ok",
        action: "sync",
        fix: said?.fix ?? null,
        wait: null,
        run: () => api("/connections/snaptrade/sync", { method: "POST" }),
      })
    }
  }
  // Stable within a tone: banks, then IBKR, then SnapTrade, as listed.
  return connections
    .map((c, i) => [c, i] as const)
    .sort(([a, i], [b, j]) => RANK[a.tone] - RANK[b.tone] || i - j)
    .map(([c]) => c)
}

export function runnableSyncs(connections: Connection[]) {
  const actions = new Map<string, Connection>()
  for (const connection of connections) {
    if (
      connection.action === "sync" &&
      !connection.fix &&
      !connection.wait &&
      !connection.syncing
    )
      actions.set(connection.scope, connection)
  }
  return [...actions.values()]
}

export async function runConnections(
  client: QueryClient,
  actions: Connection[]
) {
  const results = await Promise.allSettled(
    actions.map((action) => action.run())
  )
  if (actions.some((action) => action.action === "sync"))
    invalidateAfterEdit(client)
  await Promise.all(
    [EB_KEY, IBKR_KEY, SNAPTRADE_KEY].map((queryKey) =>
      client.invalidateQueries({ queryKey })
    )
  )
  const failed = results.find((result) => result.status === "rejected")
  if (failed) throw failed.reason
}

export function useRunConnections() {
  const client = useQueryClient()
  return useMutation({
    mutationKey: ["run-connections"],
    mutationFn: (actions: Connection[]) => runConnections(client, actions),
    onError: (error) => toast.error(error.message),
  })
}

/** The footer line's state: syncing, the worst problem, or the oldest sync. */
export function syncSummary(connections: Connection[]): {
  text: string
  tone: Connection["tone"]
  syncing: boolean
  at: string | null
  /** How many connections need the person (a problem, or access ending). */
  needsYou: number
} | null {
  if (!connections.length) return null
  const problems = connections.filter((c) => c.tone !== "ok")
  const needsYou = problems.length
  if (connections.some((c) => c.syncing))
    return { text: "Syncing…", tone: "ok", syncing: true, at: null, needsYou }
  const worst =
    problems.find((c) => c.tone === "negative") ??
    problems.find((c) => c.tone === "warning")
  if (worst) {
    const text =
      needsYou > 1
        ? `${needsYou} connections need you`
        : worst.action === "renew"
          ? `${worst.name} ${worst.problem!.charAt(0).toLowerCase()}${worst.problem!.slice(1)}`
          : `${worst.name} sync failed`
    return { text, tone: worst.tone, syncing: false, at: null, needsYou }
  }
  const times = connections
    .map((c) => c.lastSyncAt)
    .filter((t): t is string => !!t)
    .sort()
  const oldest = times.length === connections.length ? times[0] : null
  return {
    text: oldest ? `Synced ${formatRelative(oldest)}` : "Not synced yet",
    tone: "ok",
    syncing: false,
    at: oldest,
    needsYou: 0,
  }
}

export function StatusDot({ tone }: { tone: Connection["tone"] }) {
  if (tone === "ok") return null
  return (
    <span
      aria-hidden
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        tone === "warning" ? "bg-warning" : "bg-negative"
      )}
    />
  )
}

/**
 * Every connection with its state and its one action: problems first, each
 * with what fixes it; the healthy ones quiet below them. Ends with the way to
 * manage them all.
 */
export function ConnectionList({
  connections,
  onNavigate,
}: {
  connections: Connection[]
  /** Called when a link in the list leaves for Settings: close the popover. */
  onNavigate?: () => void
}) {
  return (
    <div className="flex flex-col">
      <ul className="flex flex-col">
        {connections.map((c) => (
          <ConnectionRow key={c.key} connection={c} onNavigate={onNavigate} />
        ))}
      </ul>
      <Link
        to="/settings"
        search={{ section: "connections" }}
        onClick={onNavigate}
        className="-mx-1 flex h-10 items-center rounded-sm border-t px-1 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        Manage connections
      </Link>
    </div>
  )
}

function ConnectionRow({
  connection: c,
  onNavigate,
}: {
  connection: Connection
  onNavigate?: () => void
}) {
  const run = useRunConnections()
  const busy = c.syncing || run.isPending
  const label =
    c.action === "renew" ? "Renew" : c.problem ? "Retry" : "Sync now"
  return (
    <li className="flex min-h-12 items-center gap-3 py-2 not-last:border-b not-last:border-rule">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{c.name}</span>
        <span
          className={cn(
            "flex items-start gap-1.5 text-xs",
            c.tone === "ok" && "text-muted-foreground",
            c.tone === "warning" && "text-warning",
            c.tone === "negative" && "text-negative"
          )}
        >
          {c.problem && !busy ? (
            <span className="line-clamp-2" title={c.problem}>
              {c.problem}
            </span>
          ) : busy ? (
            "Syncing…"
          ) : c.lastSyncAt ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="tabular-nums">
                  Synced {formatRelative(c.lastSyncAt)}
                </span>
              </TooltipTrigger>
              <TooltipContent>{formatDateTime(c.lastSyncAt)}</TooltipContent>
            </Tooltip>
          ) : (
            "Not synced yet"
          )}
        </span>
      </div>
      {c.fix ? (
        <Button variant="outline" size="sm" asChild>
          <Link
            to="/settings"
            search={{ section: "connections" }}
            hash={c.fix.provider}
            onClick={onNavigate}
          >
            {c.fix.label}
          </Link>
        </Button>
      ) : (
        <>
          {c.wait && !busy && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {c.wait}
            </span>
          )}
          <Button
            variant={c.problem ? "outline" : "ghost"}
            size="sm"
            className={cn(!c.problem && "text-muted-foreground")}
            disabled={busy || !!c.wait}
            onClick={() => run.mutate([c])}
          >
            {busy && <Spinner />}
            {label}
          </Button>
        </>
      )}
    </li>
  )
}

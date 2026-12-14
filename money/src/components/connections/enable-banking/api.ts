// The dashboard's side of /api/connections/enable-banking: query options and
// the calls the bank sync pieces make. Other parts of the dashboard (the
// sidebar's sync line, Needs attention) read the same query.
import { queryOptions } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { embedded, openExternal } from "@/lib/platform"
import type {
  AccountMapping,
  Bank,
  BankLink,
  EnableBankingStatus,
  SetCredentials,
  SyncHours,
  SyncResult,
} from "@/shared/enablebanking"

const BASE = "/connections/enable-banking"

export const ebQueries = {
  status: () =>
    queryOptions({
      queryKey: ["enable-banking"],
      queryFn: () => api<EnableBankingStatus>(BASE),
    }),
  /** The links alone, without asking Enable Banking: for account pages and lists. */
  links: () =>
    queryOptions({
      queryKey: ["enable-banking", "links"],
      queryFn: () => api<BankLink[]>(`${BASE}/links`),
      // While a sync runs (scheduled, or started elsewhere), watch it finish.
      refetchInterval: (query) =>
        query.state.data?.some((l) => l.syncing) ? 2_000 : false,
    }),
  banks: (country: string) =>
    queryOptions({
      queryKey: ["enable-banking", "banks", country],
      queryFn: () => api<Bank[]>(`${BASE}/banks?country=${country}`),
      staleTime: 60 * 60_000,
    }),
}

export const setCredentials = (input: SetCredentials) =>
  api<EnableBankingStatus>(`${BASE}/credentials`, {
    method: "PUT",
    body: input,
  })

export const setSyncHours = (hours: SyncHours) =>
  api<EnableBankingStatus>(`${BASE}/interval`, {
    method: "PUT",
    body: { hours },
  })

/**
 * The page to come back to after the bank: where the person is now, query
 * included (setup's ?step=2), without a previous return's link params.
 */
const here = () => {
  // Inside Tern, Money's page isn't the browser's: Tern reports the return.
  if (embedded) return "/"
  const url = new URL(window.location.href)
  for (const p of ["link", "linkError", "linked"]) url.searchParams.delete(p)
  return url.pathname + url.search
}

/** What the bank's return said: accounts to map, a renewal, or an error. */
export type BankReturn = { link?: number; linked?: number; linkError?: string }

let returned: BankReturn | null = null
const listeners = new Set<() => void>()
let watching = 0

/** The return Tern reported, until a dialog takes it. */
export function takeBankReturn(): BankReturn | null {
  const answer = returned
  returned = null
  return answer
}

export function onBankReturn(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function report(answer: BankReturn) {
  returned = answer
  listeners.forEach((listener) => listener())
}

/**
 * How long Tern keeps a bank flow open: the server's PENDING_MS. Past it Tern
 * answers "Start the bank link again"; the extra minute here is a backstop for
 * a Tern that stops answering at all.
 */
export const FLOW_MS = 30 * 60_000
export const FLOW_EXPIRED =
  "The bank didn't answer within 30 minutes. Start the bank link again."

/**
 * Inside Tern the bank opens outside Money and comes back to Tern, which keeps
 * the outcome for this flow. Ask for it until it's there, as long as Tern
 * keeps the flow, and say so when it runs out.
 */
export async function awaitBank(flow: string, interval = 2_000) {
  const run = ++watching
  const until = Date.now() + FLOW_MS + 60_000
  while (run === watching) {
    if (Date.now() >= until) {
      report({ linkError: FLOW_EXPIRED })
      return
    }
    await new Promise((resolve) => setTimeout(resolve, interval))
    if (run !== watching) return
    let answer: BankReturn
    try {
      answer = await api<BankReturn>(
        `${BASE}/result?flow=${encodeURIComponent(flow)}`
      )
    } catch {
      report({ linkError: "The bank link didn't finish. Try again." })
      return
    }
    const link = Number(answer?.link) || undefined
    const linked = Number(answer?.linked) || undefined
    const error =
      typeof answer?.linkError === "string" ? answer.linkError : undefined
    if (link || linked || error) {
      report({ link, linked, linkError: error })
      return
    }
  }
}

/** Sends the person to the bank: this page standalone, a confirmed new tab in Tern. */
function leaveForBank({ url, flow }: { url: string; flow?: string }) {
  if (embedded && typeof flow === "string" && flow) void awaitBank(flow)
  openExternal(url)
}

/** Starts linking a bank and sends the browser to it. */
export async function startLink(
  country: string,
  bank: string,
  returnTo = here()
): Promise<void> {
  leaveForBank(
    await api<{ url: string; flow?: string }>(`${BASE}/links`, {
      method: "POST",
      body: { country, bank, returnTo },
    })
  )
}

/** Renews a link's access at the bank: sends the browser there and back to `returnTo`. */
export async function renewLink(
  linkId: number,
  returnTo = here()
): Promise<void> {
  leaveForBank(
    await api<{ url: string; flow?: string }>(`${BASE}/links/${linkId}/renew`, {
      method: "POST",
      body: { returnTo },
    })
  )
}

/** A renewal some other control started (Needs attention, the sync line). */
export function followBank(answer: { url?: string; flow?: string }) {
  if (answer.url) leaveForBank({ url: answer.url, flow: answer.flow })
}

export const mapAccounts = (linkId: number, accounts: AccountMapping[]) =>
  api<SyncResult>(`${BASE}/links/${linkId}/accounts`, {
    method: "POST",
    body: { accounts },
  })

export const syncLink = (linkId: number) =>
  api<SyncResult>(`${BASE}/links/${linkId}/sync`, { method: "POST" })

export const syncAllBanks = () =>
  api<SyncResult>(`${BASE}/sync`, { method: "POST" })

export const disconnectLink = (linkId: number) =>
  api<void>(`${BASE}/links/${linkId}`, { method: "DELETE" })

/** "Added 12 transactions", for a toast after a sync the person started. */
export function describeSync(result: SyncResult): string {
  const parts = [
    result.added && `added ${result.added}`,
    result.updated && `updated ${result.updated}`,
    result.removed && `removed ${result.removed} pending`,
    result.matched && `matched ${result.matched}`,
  ].filter(Boolean)
  if (!parts.length) return "No new transactions"
  const text = parts.join(", ")
  return (
    text[0].toUpperCase() +
    text.slice(1) +
    (result.added + result.updated + result.matched === 1
      ? " transaction"
      : " transactions")
  )
}

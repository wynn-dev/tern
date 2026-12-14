// SnapTrade's API with a Personal key: every request carries the Client ID
// and a timestamp in its query and an HMAC-SHA256 signature of
// {"content":null,"path":…,"query":…} keyed with the Consumer Key. A
// Personal key is the SnapTrade user itself, so no userId or userSecret is
// sent. Only reads (GET) are made. SnapTrade's own error text can echo the
// Client ID, so florin never shows or logs it: each failure is told in
// florin's words, without the keys, a URL or account data.
import { createHmac } from "node:crypto"
import { florinVersion } from "../version"
import type { SnapTradeKeys } from "@/shared/snaptrade"

const BASE_URL = "https://api.snaptrade.com"

/** The API's address; FLORIN_SNAPTRADE_URL points florin at a fake one for tests and development. */
export function snaptradeBaseUrl(): string {
  return (process.env.FLORIN_SNAPTRADE_URL || BASE_URL).replace(/\/$/, "")
}

export class SnapTradeError extends Error {}

export const RELINK =
  "Open SnapTrade's dashboard, go to Connections and reconnect the brokerage; florin syncs again on its own once it's fixed."

const NEW_KEYS =
  "In SnapTrade's dashboard open API Key, copy the Client ID and Consumer Key again, and paste them in florin."

// ---------------------------------------------------------------- answers

/** A decimal as SnapTrade sends it: a string, sometimes a number. */
export type Dec = string | number | null | undefined

export type RawAccount = {
  id: string
  kind?: string
  connection_id?: string
  display_name?: string | null
  masked_account_number?: string | null
  status?: string | null
  net_value?: { amount: Dec; currency: string | null } | null
}

export type RawConnection = {
  id: string
  disabled?: boolean
  brokerage?: { name?: string; display_name?: string } | null
}

export type RawBalances = {
  net_value?: { amount: Dec; currency: string } | null
  cash?: { currency: string; amount: Dec }[] | null
  data_freshness?: { as_of?: string | null } | null
}

export type RawInstrument = {
  kind?: string
  symbol?: string
  code?: string
  description?: string | null
  currency?: string | null
  /** Units of the underlying per contract (options, futures). */
  multiplier?: Dec
}

export type RawPosition = {
  instrument?: RawInstrument | null
  units?: Dec
  price?: Dec
  cost_basis?: Dec
  currency?: string | null
  cash_equivalent?: boolean
}

export type RawPositions = {
  results?: RawPosition[]
  data_freshness?: { as_of?: string | null } | null
}

export type RawActivity = {
  transaction_id?: string | null
  type?: string
  date?: string
  description?: string
  instrument?: RawInstrument | null
  priced_in?: { kind?: string; code?: string; symbol?: string } | null
  amount?: Dec
  price?: Dec
  units?: Dec
  fee?: Dec
}

// ---------------------------------------------------------------- requests

/** One signed GET; answers the parsed JSON. */
export async function snaptradeGet<T>(
  keys: SnapTradeKeys,
  path: string,
  params: Record<string, string> = {}
): Promise<T> {
  const query = new URLSearchParams({
    clientId: keys.clientId,
    timestamp: String(Math.floor(Date.now() / 1000)),
    ...params,
  }).toString()
  const signature = createHmac("sha256", keys.consumerKey)
    .update(JSON.stringify({ content: null, path, query }))
    .digest("base64")
  let response: Response
  try {
    response = await fetch(`${snaptradeBaseUrl()}${path}?${query}`, {
      headers: {
        Signature: signature,
        Accept: "application/json",
        "User-Agent": `florin/${florinVersion()}`,
      },
      signal: AbortSignal.timeout(60_000),
    })
  } catch {
    throw new SnapTradeError(
      "florin couldn't reach SnapTrade. Check the internet connection and try again."
    )
  }
  if (!response.ok) throw httpError(response.status)
  try {
    return (await response.json()) as T
  } catch {
    throw new SnapTradeError("SnapTrade's answer was garbled. Try again later.")
  }
}

function httpError(status: number): SnapTradeError {
  if (status === 401)
    return new SnapTradeError(
      `SnapTrade doesn't accept these keys. ${NEW_KEYS}`
    )
  if (status === 403)
    return new SnapTradeError(
      "SnapTrade refused to share this data with this key. Check the key in SnapTrade's dashboard under API Key."
    )
  if (status === 404)
    return new SnapTradeError(
      `SnapTrade no longer has the linked account. ${RELINK}`
    )
  if (status === 429)
    return new SnapTradeError(
      "SnapTrade says too many requests were made. Try again in a minute."
    )
  if (status >= 500)
    return new SnapTradeError(
      "SnapTrade or the brokerage is busy right now. florin tries again tomorrow, or use Sync now later."
    )
  return new SnapTradeError(
    `SnapTrade answered HTTP ${status}. Try again later.`
  )
}

export const listAccounts = (keys: SnapTradeKeys) =>
  snaptradeGet<{ results?: RawAccount[] }>(keys, "/accounts/all").then(
    (r) => r.results ?? []
  )

export const listConnections = (keys: SnapTradeKeys) =>
  snaptradeGet<RawConnection[]>(keys, "/authorizations")

export const getBalances = (keys: SnapTradeKeys, accountId: string) =>
  snaptradeGet<RawBalances>(
    keys,
    `/accounts/${encodeURIComponent(accountId)}/balances/v2`
  )

export const getPositions = (keys: SnapTradeKeys, accountId: string) =>
  snaptradeGet<RawPositions>(
    keys,
    `/accounts/${encodeURIComponent(accountId)}/positions/all`
  )

/** Every transaction from `startDate` (YYYY-MM-DD; all when absent), page by page. */
export async function getTransactions(
  keys: SnapTradeKeys,
  accountId: string,
  startDate?: string
): Promise<RawActivity[]> {
  const all: RawActivity[] = []
  for (let offset = 0; ;) {
    const page = await snaptradeGet<{
      data?: RawActivity[]
      pagination?: { total?: number }
    }>(keys, `/accounts/${encodeURIComponent(accountId)}/transactions`, {
      ...(startDate ? { startDate } : {}),
      offset: String(offset),
      limit: "1000",
    })
    const data = page.data ?? []
    all.push(...data)
    offset += data.length
    if (!data.length || offset >= (page.pagination?.total ?? 0)) return all
  }
}

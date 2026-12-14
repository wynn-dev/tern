// API types for the SnapTrade connector (/api/connections/snaptrade). With a
// SnapTrade Personal key (Client ID + Consumer Key) florin reads brokerage
// accounts the person linked in SnapTrade's dashboard (Schwab, tastytrade,
// etc.) into their own florin investment accounts, once a day: holdings,
// each account's value and transactions. The keys are never sent back. Times
// are ISO timestamps, UTC.

/** The two values on SnapTrade's dashboard › API Key page. */
export type SnapTradeKeys = {
  clientId: string
  consumerKey: string
}

/** A brokerage account SnapTrade holds for the person, to choose from. */
export type SnapTradeAccount = {
  /** SnapTrade's id for the account. */
  id: string
  /** "Schwab · Individual ****505". */
  name: string
  /** The account's currency at the broker; null when SnapTrade doesn't say. */
  currency: string | null
}

/** A florin account the SnapTrade connection keeps up to date. */
export type SnapTradeLinked = {
  id: number
  name: string
  /** SnapTrade's id for the brokerage account. */
  externalId: string
  currency: string
  /** Latest value in minor units of `currency`; null before the first sync. */
  value: number | null
  /** The date of that value. */
  asOf: string | null
  /** When this account last synced; null before its first sync. */
  lastSyncAt: string | null
  /** Why this account's last sync failed, in plain words; null after a successful one. */
  lastError: string | null
}

export type SnapTradeStatus = {
  /** Keys are saved and at least one account is linked: the daily sync runs. */
  configured: boolean
  /** Whether keys are saved and when; the keys themselves are never sent. */
  keys: { set: boolean; setAt: string | null }
  accounts: SnapTradeLinked[]
  /** When the last successful sync finished. */
  lastSyncAt: string | null
  /** Why the last sync failed, in plain words; null after a successful one. */
  lastError: string | null
  /** A sync is in progress. */
  running: boolean
}

/**
 * PUT /api/connections/snaptrade: the keys (omit both to keep the saved
 * ones), SnapTrade's account to read, and the florin investment account to
 * keep it in (null creates one). florin checks the keys and the account with
 * SnapTrade before it keeps anything, then syncs.
 */
export type SnapTradeConnect = Partial<SnapTradeKeys> & {
  snaptradeAccountId: string
  accountId: number | null
}

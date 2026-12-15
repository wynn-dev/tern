// Syncing brokerage accounts through SnapTrade into florin investment
// accounts (provider "snaptrade", externalId = SnapTrade's account id). The
// keys live in config.json (secrets.ts). The daily job ("snaptrade", in
// job-list.ts) and Sync now both run syncSnapTrade through the job runner,
// syncing each linked account independently so one failure doesn't stop the
// others. Each account's sync replaces its holdings, records the day's value
// and brings in new transactions through importTransactions (rules,
// duplicate-skipping, transfers on arrival), in one database transaction and
// one Activity entry. Rows already brought in from Schwab's files take
// SnapTrade's id instead of coming in twice.
import { and, asc, eq, inArray, like, sql } from "drizzle-orm"
import { db, schema } from "../db"
import { connectorError } from "../connector-error"
import { getJob, runJobNow } from "../jobs"
import { deleteSecret, getSecret, secretInfo, setSecret } from "../secrets"
import {
  MAX_DAYS,
  addDays,
  createAccount,
  getAccount,
  importTransactions,
  inBatch,
  linkAccount,
  listAccounts as listFlorinAccounts,
  pairOneToOne,
  replaceHoldings,
  setAccountValue,
} from "../data"
import { InvalidInput, checkObject, today } from "../data/validate"
import { adoptLegs } from "../schwab"
import { SCHWAB_ID_PREFIX } from "@/shared/schwab"
import {
  RELINK,
  SnapTradeError,
  getBalances,
  getPositions,
  getTransactions,
  listAccounts,
  listConnections,
} from "./client"
import {
  SNAPTRADE_ID_PREFIX,
  readHoldings,
  readTransactions,
  readValue,
} from "./map"
import type { RawAccount, RawConnection } from "./client"
import type { SnapTradeRow } from "./map"
import type { Account, Actor } from "@/shared/types"
import type {
  SnapTradeAccount,
  SnapTradeConnect,
  SnapTradeKeys,
  SnapTradeLinked,
  SnapTradeStatus,
} from "@/shared/snaptrade"

export const SNAPTRADE_JOB = "snaptrade"
export const SNAPTRADE_EVERY_MS = 24 * 60 * 60 * 1000
export const KEYS_KEY = "snaptrade.keys"
const STATE_KEY = "snaptrade.state"
/** Days of overlap with the newest transaction florin has, so late postings are caught. */
const OVERLAP_DAYS = 30

const { accounts, accountValues, jobs, settings, transactions } = schema

type AccountSyncState = {
  lastSyncAt: string | null
  lastError: string | null
}

type SnapTradeState = {
  /** Error that stopped the whole sync before individual accounts (bad keys, SnapTrade down). */
  connectionError: string | null
  accounts: Record<string, AccountSyncState>
}

function savedKeys(): SnapTradeKeys | null {
  const saved = getSecret(KEYS_KEY)
  return saved ? (JSON.parse(saved) as SnapTradeKeys) : null
}

function readState(): SnapTradeState {
  const row = db()
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, STATE_KEY))
    .get()
  if (!row) {
    const linked = linkedAccounts()
    if (linked.length !== 1) return { connectionError: null, accounts: {} }
    const job = getJob(SNAPTRADE_JOB)
    return {
      connectionError: null,
      accounts: {
        [linked[0].id]: {
          lastSyncAt: job.lastSuccessAt,
          lastError: job.lastError,
        },
      },
    }
  }
  try {
    const parsed = JSON.parse(row.value) as Partial<SnapTradeState>
    return {
      connectionError:
        typeof parsed.connectionError === "string"
          ? parsed.connectionError
          : null,
      accounts:
        parsed.accounts && typeof parsed.accounts === "object"
          ? parsed.accounts
          : {},
    }
  } catch {
    return { connectionError: null, accounts: {} }
  }
}

function saveState(state: SnapTradeState): void {
  const value = JSON.stringify(state)
  db()
    .insert(settings)
    .values({ key: STATE_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } })
    .run()
}

function clearState(): void {
  db().delete(settings).where(eq(settings.key, STATE_KEY)).run()
}

function setJobError(error: string | null): void {
  db()
    .update(jobs)
    .set({ lastError: error })
    .where(eq(jobs.name, SNAPTRADE_JOB))
    .run()
}

function linkedAccounts(): Account[] {
  return db()
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.provider, "snaptrade"))
    .orderBy(asc(accounts.id))
    .all()
    .map((r) => getAccount(r.id))
}

export function getSnapTradeStatus(): SnapTradeStatus {
  const keys = secretInfo(KEYS_KEY)
  const linked = linkedAccounts()
  const state = readState()
  const job = getJob(SNAPTRADE_JOB)
  const items: SnapTradeLinked[] = linked.map((account) => {
    const latest = db()
      .select({ date: accountValues.date, value: accountValues.value })
      .from(accountValues)
      .where(eq(accountValues.accountId, account.id))
      .orderBy(sql`${accountValues.date} desc`)
      .get()
    const per = state.accounts[String(account.id)]
    return {
      id: account.id,
      name: account.name,
      externalId: account.externalId ?? "",
      currency: account.currency,
      value: latest?.value ?? null,
      asOf: latest?.date ?? null,
      lastSyncAt: per?.lastSyncAt ?? null,
      lastError: connectorError(per?.lastError ?? null),
    }
  })
  const syncTimes = items
    .map((a) => a.lastSyncAt)
    .filter((t): t is string => !!t)
  const lastSyncAt = syncTimes.length ? syncTimes.sort().at(-1)! : null
  return {
    configured: keys.set && items.length > 0,
    keys,
    accounts: items,
    lastSyncAt,
    lastError: job.lastError,
    running: job.running,
  }
}

function checkKeys(input: Partial<SnapTradeKeys>): SnapTradeKeys | null {
  const clientId =
    typeof input.clientId === "string" ? input.clientId.trim() : ""
  const consumerKey =
    typeof input.consumerKey === "string" ? input.consumerKey.trim() : ""
  if (!clientId && !consumerKey) return null
  if (!/^[\w-]{4,100}$/.test(clientId))
    throw new InvalidInput(
      "The Client ID is the short code on SnapTrade's API Key page. Copy it again."
    )
  if (!/^[\w+/=-]{16,200}$/.test(consumerKey))
    throw new InvalidInput(
      "The Consumer Key is the long code on SnapTrade's API Key page. Copy it again."
    )
  return { clientId, consumerKey }
}

function keysFrom(input: unknown): SnapTradeKeys {
  checkObject(input, "the body")
  const keys = checkKeys(input as Partial<SnapTradeKeys>) ?? savedKeys()
  if (!keys)
    throw new InvalidInput(
      "Paste the Client ID and Consumer Key from SnapTrade's API Key page."
    )
  return keys
}

/** "Schwab", from the connection an account belongs to. */
function brokerName(connection: RawConnection | undefined): string {
  return (
    connection?.brokerage?.display_name?.trim() ||
    connection?.brokerage?.name?.trim() ||
    "the brokerage"
  )
}

type RemoteAccount = {
  account: RawAccount
  broker: string
  connection?: RawConnection
}

async function remoteAccounts(keys: SnapTradeKeys): Promise<RemoteAccount[]> {
  const [list, connections] = await Promise.all([
    listAccounts(keys),
    listConnections(keys),
  ])
  return list
    .filter((a) => !a.kind || a.kind === "investment")
    .map((account) => {
      const connection = connections.find((c) => c.id === account.connection_id)
      return { account, connection, broker: brokerName(connection) }
    })
}

/** The investment accounts SnapTrade holds for these keys (or the saved ones), to pick one. */
export async function listSnapTradeAccounts(
  input: unknown
): Promise<SnapTradeAccount[]> {
  const found = await remoteAccounts(keysFrom(input))
  return found.map(({ account, broker }) => ({
    id: account.id,
    name: [
      broker,
      account.display_name?.trim() || account.masked_account_number || "",
    ]
      .filter(Boolean)
      .join(" · "),
    currency: account.net_value?.currency ?? null,
  }))
}

/** A clear name for a newly created investment account: the broker, or broker · display name if that name is already taken. */
function newAccountName(found: RemoteAccount): string {
  const base = found.broker === "the brokerage" ? "Brokerage" : found.broker
  const taken = listFlorinAccounts().some(
    (a) => !a.closed && a.name.toLowerCase() === base.toLowerCase()
  )
  if (!taken) return base
  const extra =
    found.account.display_name?.trim() ||
    found.account.masked_account_number?.trim() ||
    ""
  return extra ? `${base} · ${extra}` : base
}

/**
 * Keeps the keys (checked with SnapTrade first), links SnapTrade's account
 * to the chosen florin investment account (or a new one named after the
 * brokerage) without disturbing any other linked SnapTrade account, and syncs.
 * Nothing is kept when the keys or the account don't check out.
 */
export async function connectSnapTrade(
  actor: Actor,
  input: SnapTradeConnect
): Promise<SnapTradeStatus> {
  const keys = keysFrom(input)
  const fresh = checkKeys(input)
  if (
    typeof input.snaptradeAccountId !== "string" ||
    !input.snaptradeAccountId.trim()
  )
    throw new InvalidInput("Pick SnapTrade's account to sync.")
  const found = (await remoteAccounts(keys)).find(
    (r) => r.account.id === input.snaptradeAccountId
  )
  if (!found)
    throw new InvalidInput(
      "SnapTrade has no such account for these keys. Pick one from the list."
    )
  const currency =
    found.account.net_value?.currency ??
    (await getBalances(keys, found.account.id)).net_value?.currency
  if (!currency)
    throw new SnapTradeError(
      "SnapTrade doesn't say which currency the account is in. Try again later."
    )

  const alreadyLinked = db()
    .select({ id: accounts.id, name: accounts.name })
    .from(accounts)
    .where(
      and(
        eq(accounts.provider, "snaptrade"),
        eq(accounts.externalId, found.account.id)
      )
    )
    .get()

  let target: Account | null = null
  if (input.accountId !== null && input.accountId !== undefined) {
    if (
      typeof input.accountId !== "number" ||
      !Number.isSafeInteger(input.accountId)
    )
      throw new InvalidInput("Pick an investment account, or create one.")
    target = getAccount(input.accountId)
    if (target.type !== "investment")
      throw new InvalidInput(
        `${target.name} isn't an investment account. Pick an investment account, or create one.`
      )
    if (target.closed)
      throw new InvalidInput(
        `${target.name} is closed. Pick an open investment account, or create one.`
      )
    if (target.currency !== currency)
      throw new InvalidInput(
        `${found.broker}'s account is in ${currency} and ${target.name} is in ${target.currency}. Pick a ${currency} investment account, or create one.`
      )
    if (target.provider && target.provider !== "snaptrade")
      throw new InvalidInput(
        `${target.name} is kept up to date by another connection. Pick another account, or create one.`
      )
    if (
      target.provider === "snaptrade" &&
      target.externalId !== found.account.id
    )
      throw new InvalidInput(
        `${target.name} is already linked to another SnapTrade account. Pick another account, or create one.`
      )
  }
  if (alreadyLinked && alreadyLinked.id !== target?.id)
    throw new InvalidInput(
      `${found.broker}'s account is already linked to ${alreadyLinked.name}. Unlink it first to move it.`
    )

  if (fresh) setSecret(KEYS_KEY, JSON.stringify(fresh))
  target ??= createAccount(actor, {
    name: newAccountName(found),
    type: "investment",
    currency,
    onBudget: false,
  })
  if (!alreadyLinked) {
    const state = readState()
    delete state.accounts[String(target.id)]
    saveState(state)
  }
  linkAccount(actor, target.id, {
    provider: "snaptrade",
    externalId: found.account.id,
  })
  await runJobNow(SNAPTRADE_JOB)
  // If a sync was already in flight before this account was linked, run once
  // more so the new account syncs right away.
  const after = readState()
  if (!after.connectionError && !after.accounts[String(target.id)])
    await runJobNow(SNAPTRADE_JOB)
  return getSnapTradeStatus()
}

/** Replaces the saved SnapTrade keys after checking them with SnapTrade, keeping all linked accounts intact. */
export async function updateSnapTradeKeys(
  input: unknown
): Promise<SnapTradeStatus> {
  checkObject(input, "the body")
  const keys = checkKeys(input as Partial<SnapTradeKeys>)
  if (!keys)
    throw new InvalidInput(
      "Paste the Client ID and Consumer Key from SnapTrade's API Key page."
    )
  await remoteAccounts(keys)
  setSecret(KEYS_KEY, JSON.stringify(keys))
  if (linkedAccounts().length) await runJobNow(SNAPTRADE_JOB)
  return getSnapTradeStatus()
}

/** Unlinks one florin account from SnapTrade; other linked accounts and the saved keys stay intact. */
export function unlinkSnapTradeAccount(
  actor: Actor,
  accountId: number
): SnapTradeStatus {
  const account = getAccount(accountId)
  if (account.provider !== "snaptrade")
    throw new InvalidInput(`${account.name} isn't linked to SnapTrade.`)
  linkAccount(actor, account.id, { provider: null, externalId: null })
  const state = readState()
  delete state.accounts[String(account.id)]
  saveState(state)
  const remaining = linkedAccounts()
  if (!state.connectionError) {
    const errors = remaining
      .map((a) => {
        const err = state.accounts[String(a.id)]?.lastError
        if (!err) return null
        return remaining.length > 1 && !err.includes(a.name)
          ? `${a.name}: ${err}`
          : err
      })
      .filter((e): e is string => !!e)
    setJobError(errors.length ? errors.join(" ") : null)
  }
  return getSnapTradeStatus()
}

/** Forgets the keys and unlinks every SnapTrade account. The accounts and their history stay, kept by hand from now on. */
export function disconnectSnapTrade(actor: Actor): SnapTradeStatus {
  deleteSecret(KEYS_KEY)
  for (const account of linkedAccounts())
    linkAccount(actor, account.id, { provider: null, externalId: null })
  clearState()
  setJobError(null)
  return getSnapTradeStatus()
}

/** Sync now: runs the job and answers the status once it's done (its error, if any, is in lastError). */
export async function syncSnapTradeNow(): Promise<SnapTradeStatus> {
  await runJobNow(SNAPTRADE_JOB)
  return getSnapTradeStatus()
}

/** The job: syncs every linked account independently; does nothing until one is connected. */
export async function syncSnapTrade(): Promise<void> {
  const keys = savedKeys()
  const linked = linkedAccounts().filter((a) => a.externalId)
  if (!keys || !linked.length) return

  const state = readState()

  let remotes: RemoteAccount[]
  try {
    remotes = await remoteAccounts(keys)
  } catch (error) {
    const message =
      error instanceof SnapTradeError
        ? error.message
        : "Something went wrong talking to SnapTrade."
    if (!(error instanceof SnapTradeError))
      console.error("[money] SnapTrade sync failed:", error)
    const cleared: Record<string, AccountSyncState> = {}
    for (const account of linked) {
      const prev = state.accounts[String(account.id)]
      cleared[String(account.id)] = {
        lastSyncAt: prev?.lastSyncAt ?? null,
        lastError: null,
      }
    }
    saveState({ connectionError: message, accounts: cleared })
    throw error instanceof SnapTradeError ? error : new SnapTradeError(message)
  }

  const next: SnapTradeState = { connectionError: null, accounts: {} }
  const errors: string[] = []
  for (const account of linked) {
    const prev = state.accounts[String(account.id)]
    try {
      await syncOneAccount(keys, account, remotes)
      next.accounts[String(account.id)] = {
        lastSyncAt: new Date().toISOString(),
        lastError: null,
      }
    } catch (error) {
      const raw =
        error instanceof SnapTradeError
          ? error.message
          : "Something went wrong syncing with SnapTrade."
      if (!(error instanceof SnapTradeError))
        console.error(
          `[money] SnapTrade sync of ${account.name} failed:`,
          error
        )
      next.accounts[String(account.id)] = {
        lastSyncAt: prev?.lastSyncAt ?? null,
        lastError: raw,
      }
      const labeled =
        linked.length > 1 && !raw.includes(account.name)
          ? `${account.name}: ${raw}`
          : raw
      errors.push(labeled)
    }
  }
  saveState(next)
  if (errors.length) throw new SnapTradeError(errors.join(" "))
}

async function syncOneAccount(
  keys: SnapTradeKeys,
  account: Account,
  remotes: RemoteAccount[]
): Promise<void> {
  const found = remotes.find((r) => r.account.id === account.externalId)
  if (!found)
    throw new SnapTradeError(
      `SnapTrade no longer has the brokerage account behind ${account.name}. ${RELINK}`
    )
  const { broker, connection } = found
  if (
    connection?.disabled ||
    found.account.status === "unavailable" ||
    found.account.status === "closed"
  )
    throw new SnapTradeError(
      `SnapTrade's link to ${broker} is broken, so ${account.name} isn't up to date. ${RELINK}`
    )

  const newest = db()
    .select({ date: sql<string | null>`max(${transactions.date})` })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, account.id),
        like(transactions.importedId, `${SNAPTRADE_ID_PREFIX}%`)
      )
    )
    .get()?.date
  const id = found.account.id
  // One at a time: SnapTrade allows a few requests a minute per account.
  const balances = await getBalances(keys, id)
  const positions = await getPositions(keys, id)
  const activities = await getTransactions(
    keys,
    id,
    newest ? addDays(newest, -OVERLAP_DAYS) : undefined
  )

  const day = today()
  const holdings = readHoldings(positions, balances, account.currency, day)
  const value = readValue(balances, account.currency, day)
  const rows = readTransactions(activities, account.currency)
  const actor: Actor = `bank-sync:${broker.slice(0, 80)}`
  inBatch(() =>
    db().transaction((tx) => {
      replaceHoldings(actor, account.id, holdings)
      if (value) setAccountValue(actor, account.id, value.date, value.value)
      adoptFileRows(tx, account.id, rows)
      adoptLegs(tx, actor, account, rows, broker)
      importTransactions(actor, account.id, rows)
    })
  )
}

type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0]

/**
 * Rows that came in from Schwab's files before the account was connected
 * take the id of SnapTrade's matching row, so importTransactions skips it
 * and the person's edits stay. Only touches rows whose importedId starts
 * with "schwab:"; non-Schwab accounts have none and return at once. A match
 * has the same amount within a few days; a row without money (a split, a
 * journal of shares) the same symbol, as the two word its kind differently
 * ("Stock Split" in the file, "Split" from SnapTrade). Rows pair one to one:
 * as many pairs as can be made, then the same payee text, then the same
 * shares, then the closest dates.
 */
function adoptFileRows(tx: Tx, accountId: number, rows: SnapTradeRow[]) {
  const files = tx
    .select({
      id: transactions.id,
      date: transactions.date,
      amount: transactions.amount,
      payee: transactions.importedPayee,
      notes: transactions.notes,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        like(transactions.importedId, `${SCHWAB_ID_PREFIX}%`)
      )
    )
    .all()
  if (!files.length) return
  const ids = rows.map((r) => r.importedId)
  const known = new Set<string>()
  for (let i = 0; i < ids.length; i += 500)
    tx.select({ id: transactions.importedId })
      .from(transactions)
      .where(
        and(
          eq(transactions.accountId, accountId),
          inArray(transactions.importedId, ids.slice(i, i + 500))
        )
      )
      .all()
      .forEach((r) => known.add(r.id!))
  const fresh = rows.filter((r) => !known.has(r.importedId))
  const day = (d: string) => Date.parse(d) / 86_400_000
  // A row without money is named for its kind and then its symbol on both
  // sides ("Stock Split ABCD" in the file, "Split ABCD" from SnapTrade),
  // and the person can't edit that name; its notes begin with the shares
  // ("30 ABCD · …"), but those they can.
  const symbol = (payee: string | null | undefined) =>
    (payee ?? "").trim().split(/\s+/).pop() ?? ""
  const shares = (notes: string | null | undefined) =>
    (notes ?? "").split(" · ")[0]
  const pairs = pairOneToOne(fresh, files, (row, f) => {
    if (f.amount !== row.amount) return null
    const days = Math.abs(day(f.date) - day(row.date))
    if (days > MAX_DAYS) return null
    const samePayee = f.payee === row.payee
    if (row.amount === 0 && !samePayee && symbol(f.payee) !== symbol(row.payee))
      return null
    const sameShares = row.amount !== 0 || shares(f.notes) === shares(row.notes)
    return [samePayee ? 0 : 1, sameShares ? 0 : 1, days]
  })
  for (const [r, f] of pairs)
    tx.update(transactions)
      .set({ importedId: fresh[r].importedId })
      .where(eq(transactions.id, files[f].id))
      .run()
}

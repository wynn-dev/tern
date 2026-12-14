// Brings Schwab's two CSV downloads into an investment account kept by
// hand: the positions file replaces its holdings and records its value on
// the file's date; the transactions file goes through importTransactions
// (rules, duplicate-skipping, transfers on arrival). No connector: the
// account's provider stays empty and the person downloads the files when
// they want it brought up to date.
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/sqlite-core"
import { db, schema } from "../db"
import {
  MAX_DAYS,
  RATE_SLACK,
  addDays,
  getAccount,
  importTransactions,
  inBatch,
  logChange,
  money,
  pairOneToOne,
  replaceHoldings,
  setAccountValue,
} from "../data"
import { InvalidInput, checkObject } from "../data/validate"
import { CASH_MOVES } from "../ibkr/flex"
import { SCHWAB_CURRENCY, parsePositions, parseTransactions } from "./csv"
import type { SchwabRow } from "./csv"
import type { Database } from "../db"
import type { Account, Actor } from "@/shared/types"
import type { SchwabFiles, SchwabImportResult } from "@/shared/schwab"

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0]

/** A leg's other side and its account, for adoptLegs. */
const other = alias(schema.transactions, "other_leg")
const otherAccount = alias(schema.accounts, "other_account")

/**
 * Imports Schwab's Positions CSV, Transactions CSV, or both, into an
 * investment account, all or nothing, as one Activity entry. Both files are
 * read before anything is written, so an unreadable file changes nothing.
 */
export function importSchwabFiles(
  actor: Actor,
  accountId: number,
  files: SchwabFiles
): SchwabImportResult {
  checkObject(files, "files")
  const { positions, transactions } = files
  for (const [name, text] of [
    ["positions", positions],
    ["transactions", transactions],
  ] as const)
    if (text !== undefined && typeof text !== "string")
      throw new InvalidInput(`${name} must be the file's text`)
  if (!positions?.trim() && !transactions?.trim())
    throw new InvalidInput(
      "Give Schwab's positions file, its transactions file, or both."
    )
  const account = getAccount(accountId)
  if (account.type !== "investment")
    throw new InvalidInput(
      `${account.name} isn't an investment account. Schwab's files go into an investment account.`
    )
  if (account.provider)
    throw new InvalidInput(
      `${account.name} is kept up to date by its connection, so Schwab's files can't be imported into it.`
    )
  if (account.currency !== SCHWAB_CURRENCY)
    throw new InvalidInput(
      `Schwab's files are in US dollars and ${account.name} is in ${account.currency}. Import them into a USD investment account.`
    )
  const held = positions?.trim() ? parsePositions(positions) : null
  const rows = transactions?.trim() ? parseTransactions(transactions) : null

  return inBatch(() =>
    db().transaction((tx) => {
      if (held) {
        replaceHoldings(actor, accountId, held.holdings)
        setAccountValue(actor, accountId, held.total.date, held.total.value)
      }
      const adopted = rows ? adoptLegs(tx, actor, account, rows) : 0
      const imported = rows
        ? importTransactions(actor, accountId, rows)
        : { added: 0, skipped: 0 }
      // Every line above is in one batch (inBatch): the newest line's.
      const change =
        held || adopted || imported.added
          ? (tx
              .select({ batch: schema.changes.batch })
              .from(schema.changes)
              .orderBy(desc(schema.changes.id))
              .limit(1)
              .get()?.batch ?? undefined)
          : undefined
      return {
        holdings: held ? held.holdings.length : null,
        value: held ? held.total : null,
        added: imported.added,
        skipped: imported.skipped,
        change,
      }
    })
  )
}

/**
 * Schwab's deposits and withdrawals that a rule transfer already put in the
 * account as a leg it made (before the account had any of Schwab's rows, so
 * it was still kept by hand), take that leg over: it gets the row's
 * importedId, date and notes, so importTransactions skips the row and the
 * money is in the account once, linked to the other side. A row can take a
 * leg within the transfer window with the same amount, or, when the other
 * side is in another currency (made at the day's rate, while the money
 * arrived at the bank's), within 3% of it, and then takes Schwab's amount.
 * Rows and legs pair one to one: as many pairs as can be made, then the
 * closest amounts, then the closest dates (so a few days' delay, or two
 * euro transfers close in amount, never leave a leg for a row that came in
 * a second time). Answers how many were taken over. The SnapTrade connector
 * uses it too, naming its brokerage as the `source`.
 */
export function adoptLegs(
  tx: Tx,
  actor: Actor,
  account: Account,
  rows: SchwabRow[],
  source = "Schwab"
): number {
  const moves = rows
    .filter((r) => r.payee === CASH_MOVES.in || r.payee === CASH_MOVES.out)
    .filter(
      (r) =>
        !tx
          .select({ id: schema.transactions.id })
          .from(schema.transactions)
          .where(
            and(
              eq(schema.transactions.accountId, account.id),
              eq(schema.transactions.importedId, r.importedId)
            )
          )
          .get()
    )
    .sort((x, y) => x.date.localeCompare(y.date))
  if (!moves.length) return 0
  const legs = tx
    .select({
      id: schema.transactions.id,
      date: schema.transactions.date,
      amount: schema.transactions.amount,
      currency: otherAccount.currency,
    })
    .from(schema.transactions)
    .innerJoin(other, eq(other.id, schema.transactions.transferId))
    .innerJoin(otherAccount, eq(otherAccount.id, other.accountId))
    .where(
      and(
        eq(schema.transactions.accountId, account.id),
        isNull(schema.transactions.importedId),
        sql`${schema.transactions.date} between ${addDays(moves[0].date, -MAX_DAYS)} and ${addDays(moves[moves.length - 1].date, MAX_DAYS)}`
      )
    )
    .orderBy(asc(schema.transactions.date), asc(schema.transactions.id))
    .all()
  const day = (d: string) => Date.parse(d) / 86_400_000
  const pairs = pairOneToOne(moves, legs, (row, leg) => {
    const days = Math.abs(day(leg.date) - day(row.date))
    const off = Math.abs(leg.amount - row.amount)
    const fits =
      Math.sign(leg.amount) === Math.sign(row.amount) &&
      (leg.currency === account.currency
        ? off === 0
        : off <= RATE_SLACK * Math.abs(row.amount))
    return fits && days <= MAX_DAYS ? [off, days] : null
  })
  for (const [r, l] of pairs) {
    const row = moves[r]
    const leg = legs[l]
    tx.update(schema.transactions)
      .set({
        importedId: row.importedId,
        importedPayee: row.payee,
        date: row.date,
        amount: row.amount,
        notes: row.notes ?? "",
        status: "cleared",
      })
      .where(eq(schema.transactions.id, leg.id))
      .run()
    logChange(tx, actor, {
      action: "update",
      entity: "transaction",
      entityId: leg.id,
      summary: `Matched ${money(row.amount, account.currency)} in ${account.name} on ${row.date} to ${source}'s ${row.payee.toLowerCase()}`,
      detail: `Matched to ${source}'s ${row.payee.toLowerCase()} on ${row.date}`,
    })
  }
  return pairs.length
}

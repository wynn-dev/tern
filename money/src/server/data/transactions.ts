import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/sqlite-core"
import { STARTING_BALANCES, db, schema } from "../db"
import { getAccount } from "./accounts"
import { getCategory } from "./categories"
import { liveTransactionChange, logChange, money } from "./changes"
import { minorDigits } from "./fx"
import { payeeCategory, payeeIdForName } from "./payees"
import { checkAccountIds, transactionScope } from "./reports"
import {
  checkAmount,
  checkDate,
  checkList,
  checkObject,
  found,
  InvalidInput,
} from "./validate"
import { deletionCheck } from "@/shared/deletion"
import type { SQL } from "drizzle-orm"
import type { Database } from "../db"
import type {
  Actor,
  ExpectedTransaction,
  NewTransaction,
  Transaction,
  TransactionFilter,
  TransactionPage,
  TransactionPatch,
} from "@/shared/types"

const {
  transactions,
  accounts,
  payees,
  categories,
  categoryGroups,
  changes,
  deletedImports,
} = schema

/** Ids florin gives bank rows (Enable Banking); a deleted one is remembered so a sync doesn't add it back. */
export const BANK_ROW_ID = /^(er|h|pend):/
const transferLeg = alias(transactions, "transfer_leg")
const transferAccount = alias(accounts, "transfer_account")

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0]

/**
 * Whether the other leg stays when this one goes (is deleted or stops being a
 * transfer): always when it came from a bank or an import, so nothing a bank
 * sent is lost; and when the two were linked, each a transaction of its own.
 * A transfer florin made goes as a whole.
 */
function keepsLeg(): SQL {
  return sql`(${transferLeg.importedId} is not null or exists (
    select 1 from ${changes} where ${changes.entity} = 'transaction'
    and ${changes.entityId} = ${transactions.id} and ${changes.relatedId} = ${transferLeg.id}
    and not exists (
      select 1 from ${changes} boundary where boundary.entity = 'transaction'
      and boundary.entity_id in (${transactions.id}, ${transferLeg.id})
      and boundary.action in ('create', 'delete') and boundary.id > ${changes.id}
    )
  ))`
}

/**
 * Whether a row is an account's opening balance: in the starting balances
 * category, the bank sync's opening row, or the "Starting balance" florin
 * books (with no category off budget) when an account is added. Needs the
 * row's payee and category joined.
 */
export function startingBalanceRow(): SQL {
  return sql`(coalesce(${categories.key}, '') = ${STARTING_BALANCES} or coalesce(${transactions.importedId}, '') = 'eb:opening' or (${payees.name} = 'Starting balance' and ${transactions.categoryId} is null and ${transactions.importedId} is null))`
}

/** One account's balance after each row, in the list's own order (date, then id). */
function runningBalances(accountId: number) {
  return db()
    .select({
      id: transactions.id,
      balance:
        sql<number>`sum(${transactions.amount}) over (order by ${transactions.date}, ${transactions.id} rows unbounded preceding)`.as(
          "balance"
        ),
    })
    .from(transactions)
    .where(eq(transactions.accountId, accountId))
    .as("running")
}

function selectTransactions(
  tx: Pick<Database, "select"> = db(),
  change?: number,
  running?: ReturnType<typeof runningBalances>
) {
  return tx
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      accountName: accounts.name,
      date: transactions.date,
      amount: transactions.amount,
      payeeId: transactions.payeeId,
      payeeName: payees.name,
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      notes: transactions.notes,
      status: transactions.status,
      transferId: transactions.transferId,
      transferAccountId: transferLeg.accountId,
      transferAccountName: transferAccount.name,
      importedId: transactions.importedId,
      importedPayee: transactions.importedPayee,
      bookedDate: transactions.bookedDate,
      transferAmount: transferLeg.amount,
      transferKept:
        sql<boolean>`${transactions.transferId} is not null and ${keepsLeg()}`.mapWith(
          Boolean
        ),
      startingBalance: startingBalanceRow().mapWith(Boolean),
      ...(change !== undefined && {
        createdInChange: sql<boolean>`exists (
          select 1 from ${changes} where ${liveTransactionChange()}
          and ${changes.batch} = ${change} and ${changes.action} = 'create'
        )`.mapWith(Boolean),
      }),
      ...(running && { balance: running.balance }),
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(payees, eq(transactions.payeeId, payees.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(transferLeg, eq(transactions.transferId, transferLeg.id))
    .leftJoin(transferAccount, eq(transferLeg.accountId, transferAccount.id))
}

function filterConditions(f: TransactionFilter): SQL | undefined {
  const where: (SQL | undefined)[] = []
  if (f.transactionId !== undefined)
    where.push(eq(transactions.id, f.transactionId))
  if (f.accountId !== undefined)
    where.push(eq(transactions.accountId, f.accountId))
  const ids = checkAccountIds(f.accountIds)
  if (ids.length) where.push(inArray(transactions.accountId, ids))
  if (f.scope !== undefined)
    where.push(
      transactionScope(
        f.scope,
        f.accountId === undefined ? ids : [f.accountId],
        transferLeg.accountId
      )
    )
  if (f.categoryId !== undefined)
    where.push(eq(transactions.categoryId, f.categoryId))
  if (f.categoryIds?.length)
    where.push(inArray(transactions.categoryId, f.categoryIds))
  if (f.change !== undefined)
    where.push(
      inArray(
        transactions.id,
        db()
          .select({ id: changes.entityId })
          .from(changes)
          .innerJoin(transactions, liveTransactionChange())
          .where(eq(changes.batch, f.change))
      )
    )
  if (f.payeeId !== undefined) where.push(eq(transactions.payeeId, f.payeeId))
  if (f.status !== undefined) where.push(eq(transactions.status, f.status))
  // Tracking accounts are outside the budget, so their transactions need no category.
  if (f.uncategorized)
    where.push(
      isNull(transactions.categoryId),
      isNull(transactions.transferId),
      eq(accounts.onBudget, true)
    )
  if (f.from !== undefined)
    where.push(gte(transactions.date, checkDate(f.from, "from")))
  if (f.to !== undefined)
    where.push(lte(transactions.date, checkDate(f.to, "to")))
  if (f.minAmount !== undefined)
    where.push(gte(transactions.amount, checkAmount(f.minAmount, "minAmount")))
  if (f.maxAmount !== undefined)
    where.push(lte(transactions.amount, checkAmount(f.maxAmount, "maxAmount")))
  if (f.search?.trim()) {
    const term = `%${f.search.trim().replace(/[\\%_]/g, (c) => "\\" + c)}%`
    where.push(
      or(
        sql`${payees.name} like ${term} escape '\\'`,
        sql`${transactions.notes} like ${term} escape '\\'`,
        sql`${transactions.importedPayee} like ${term} escape '\\'`,
        sql`${categories.name} like ${term} escape '\\'`,
        amountMatch(f.search.trim())
      )
    )
  }
  return and(...where)
}

/**
 * A search that reads as an amount ("42.10", "42,10", "1200") matches it
 * either way round, in each account's own currency: "1200" is ¥1,200 in a
 * JPY account and €1,200.00 in a EUR one; "12.50" matches no JPY row.
 */
function amountMatch(term: string): SQL | undefined {
  const match = /^[+\-−]?(\d+)(?:[.,](\d{1,3}))?$/.exec(term)
  if (!match) return undefined
  const [, whole, fraction = ""] = match
  const currencies = db()
    .selectDistinct({ currency: accounts.currency })
    .from(accounts)
    .all()
    .map((a) => a.currency)
  const byCurrency = currencies.flatMap((currency) => {
    const digits = minorDigits(currency)
    if (fraction.replace(/0+$/, "").length > digits) return []
    const minor = Number(whole + fraction.padEnd(digits, "0").slice(0, digits))
    if (!Number.isSafeInteger(minor)) return []
    return [
      sql`(${accounts.currency} = ${currency} and abs(${transactions.amount}) = ${minor})`,
    ]
  })
  return byCurrency.length ? or(...byCurrency) : undefined
}

/**
 * Transactions matching the filter, newest first, with the total count and
 * sum for paging. Listing one account adds each row's running balance.
 */
export function listTransactions(
  filter: TransactionFilter = {}
): TransactionPage {
  const where = filterConditions(filter)
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 1000)
  const offset = Math.max(filter.offset ?? 0, 0)
  const running =
    filter.accountId === undefined
      ? undefined
      : runningBalances(filter.accountId)
  const rows = selectTransactions(db(), filter.change, running)
  if (running) rows.innerJoin(running, eq(running.id, transactions.id))
  const totals = db()
    .select({
      currency: accounts.currency,
      n: sql<number>`count(*)`,
      amount: sql<number>`coalesce(sum(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(payees, eq(transactions.payeeId, payees.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
  // Scope joins are intentionally absent from ordinary ledger reads. The row
  // select already joins the other leg; the aggregate needs it only for cash.
  if (filter.scope === "cash") {
    totals.leftJoin(transferLeg, eq(transactions.transferId, transferLeg.id))
  } else if (filter.scope) {
    const group = eq(categories.groupId, categoryGroups.id)
    rows.leftJoin(categoryGroups, group)
    totals.leftJoin(categoryGroups, group)
  }
  const items = rows
    .where(where)
    .orderBy(desc(transactions.date), desc(transactions.id))
    .limit(limit)
    .offset(offset)
    .all()
  const sums = totals
    .where(where)
    .groupBy(accounts.currency)
    .orderBy(desc(sql`count(*)`))
    .all()
  return {
    items,
    total: sums.reduce((n, s) => n + s.n, 0),
    sums: sums.map(({ currency, amount }) => ({ currency, amount })),
  }
}

export function getTransaction(
  id: number,
  tx?: Pick<Database, "select">
): Transaction {
  return found(
    selectTransactions(tx).where(eq(transactions.id, id)).get(),
    `transaction ${id}`
  )
}

function resolvePayee(
  tx: Tx,
  input: { payeeId?: number | null; payeeName?: string | null }
): number | null | undefined {
  if (input.payeeName?.trim()) return payeeIdForName(input.payeeName, tx)
  if (input.payeeId === null || input.payeeName === null) return null
  if (input.payeeId !== undefined) {
    found(
      tx
        .select({ id: payees.id })
        .from(payees)
        .where(eq(payees.id, input.payeeId))
        .get(),
      `payee ${input.payeeId}`
    )
    return input.payeeId
  }
  return undefined
}

function checkCategory(
  categoryId: number | null | undefined
): number | null | undefined {
  if (categoryId === undefined || categoryId === null) return categoryId
  return getCategory(categoryId).id
}

/** "−€42.50 at Lidl in Current account on 2026-03-02" */
export function describeTransaction(t: Transaction): string {
  const where = t.transferAccountName
    ? `from ${t.accountName} to ${t.transferAccountName}`
    : `${t.payeeName ? `at ${t.payeeName} ` : ""}in ${t.accountName}`
  return `${money(t.amount, getAccount(t.accountId).currency)} ${where} on ${t.date}`
}

function mirrorAmount(amount: number, received: number | undefined): number {
  if (received !== undefined && received !== -amount)
    throw new InvalidInput("same-currency transfer amounts must balance")
  return -amount
}

function insertTransaction(tx: Tx, input: NewTransaction): number {
  checkObject(input, "a transaction")
  getAccount(input.accountId)
  const date = checkDate(input.date)
  const amount = checkAmount(input.amount)
  const categoryId = checkCategory(input.categoryId) ?? null
  const isTransfer =
    input.transferAccountId !== undefined && input.transferAccountId !== null
  if (isTransfer) {
    if (input.transferAccountId === input.accountId)
      throw new InvalidInput("a transfer needs two different accounts")
    if (
      getAccount(input.transferAccountId!).currency !==
        getAccount(input.accountId).currency &&
      input.transferAmount === undefined
    ) {
      throw new InvalidInput(
        "a transfer between currencies needs transferAmount, what arrives in the other account"
      )
    }
  }
  const payeeId = isTransfer ? null : (resolvePayee(tx, input) ?? null)
  const row = tx
    .insert(transactions)
    .values({
      accountId: input.accountId,
      date,
      amount,
      payeeId,
      // No category given: the payee's default, if it has one.
      categoryId:
        input.categoryId === undefined && !isTransfer
          ? payeeCategory(payeeId, tx)
          : categoryId,
      notes: input.notes ?? "",
      status: input.status === "pending" ? "pending" : "cleared",
      importedId: input.importedId || null,
      importedPayee: input.importedPayee || null,
      bookedDate: input.bookedDate ? checkDate(input.bookedDate) : null,
    })
    .returning({ id: transactions.id })
    .get()
  // Putting a deleted bank row back (Undo) lets later syncs see it again.
  if (input.importedId)
    tx.delete(deletedImports)
      .where(
        and(
          eq(deletedImports.accountId, input.accountId),
          eq(deletedImports.importedId, input.importedId)
        )
      )
      .run()
  if (isTransfer) {
    addTransferLeg(tx, row.id, input.transferAccountId!, input.transferAmount)
    transferCategories(tx, row.id)
  }
  return row.id
}

export function createTransaction(
  actor: Actor,
  input: NewTransaction
): Transaction {
  return createTransactions(actor, [input])[0]
}

/** Adds several transactions in one database transaction: all of them or none. */
export function createTransactions(
  actor: Actor,
  inputs: NewTransaction[]
): Transaction[] {
  checkList(inputs, "transactions")
  const ids = db().transaction((tx) =>
    inputs.map((input, i) =>
      eachItem(inputs.length, i, () => {
        const id = insertTransaction(tx, input)
        const t = getTransaction(id, tx)
        logChange(tx, actor, {
          action: "create",
          entity: "transaction",
          entityId: id,
          summary: `Added ${describeTransaction(t)}`,
          detail: "Added",
        })
        return id
      })
    )
  )
  return ids.map((id) => getTransaction(id))
}

/** Runs one item of a bulk write; when there are several, an error names the item. */
export function eachItem<T>(count: number, i: number, fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    if (count > 1 && error instanceof Error) {
      const prefix = `item ${i + 1} of ${count}: `
      error.message = prefix + error.message
    }
    throw error
  }
}

/** Creates the mirrored leg of transaction `id` in `accountId` and links the two. */
function addTransferLeg(
  tx: Tx,
  id: number,
  accountId: number,
  amount?: number
) {
  const source = tx
    .select()
    .from(transactions)
    .where(eq(transactions.id, id))
    .get()!
  const leg = tx
    .insert(transactions)
    .values({
      accountId,
      date: source.date,
      amount:
        getAccount(source.accountId).currency === getAccount(accountId).currency
          ? mirrorAmount(source.amount, amount)
          : checkAmount(amount, "transferAmount"),
      notes: source.notes,
      status: source.status,
      transferId: id,
    })
    .returning({ id: transactions.id })
    .get()
  tx.update(transactions)
    .set({ transferId: leg.id, payeeId: null })
    .where(eq(transactions.id, id))
    .run()
}

/**
 * A transfer's categories, however it was made: none on either leg between
 * two on-budget accounts; when the other account is off budget the on-budget
 * leg keeps its category and the off-budget one has none.
 */
export function transferCategories(tx: Tx, id: number) {
  const legs = tx
    .select({ id: transactions.id, onBudget: accounts.onBudget })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(
      or(
        eq(transactions.id, id),
        eq(
          transactions.id,
          sql`(select ${transactions.transferId} from ${transactions} where ${transactions.id} = ${id})`
        )
      )
    )
    .all()
  if (legs.length !== 2) return
  const both = legs.every((l) => l.onBudget)
  for (const leg of legs)
    if (both || !leg.onBudget)
      tx.update(transactions)
        .set({ categoryId: null })
        .where(eq(transactions.id, leg.id))
        .run()
}

/**
 * Makes row `id` a transfer to `accountId` inside the caller's database
 * transaction by creating the other leg there (`amount` what arrives, for
 * another currency), logged as an edit of the row.
 */
export function makeTransfer(
  tx: Tx,
  actor: Actor,
  id: number,
  accountId: number,
  amount?: number
): void {
  const before = getTransaction(id, tx)
  applyPatch(tx, id, {
    transferAccountId: accountId,
    ...(amount === undefined ? {} : { transferAmount: amount }),
  })
  logUpdate(tx, actor, before, getTransaction(id, tx))
}

/**
 * The other leg of a transfer that is going away (deleted, or no longer a
 * transfer): kept as a plain row when `keep` (the row's transferKept),
 * deleted otherwise.
 */
export function releaseLeg(tx: Tx, legId: number, keep: boolean) {
  if (keep)
    tx.update(transactions)
      .set({ transferId: null })
      .where(eq(transactions.id, legId))
      .run()
  else tx.delete(transactions).where(eq(transactions.id, legId)).run()
}

function applyPatch(tx: Tx, id: number, patch: TransactionPatch): string[] {
  checkObject(patch, "patch")
  const current = getTransaction(id, tx)
  const set: Partial<typeof transactions.$inferInsert> = {}
  if (patch.accountId !== undefined)
    set.accountId = getAccount(patch.accountId).id
  if (patch.date !== undefined) set.date = checkDate(patch.date)
  if (patch.amount !== undefined) set.amount = checkAmount(patch.amount)
  if (patch.notes !== undefined) set.notes = String(patch.notes)
  if (patch.status !== undefined)
    set.status = patch.status === "pending" ? "pending" : "cleared"
  if (patch.categoryId !== undefined)
    set.categoryId = checkCategory(patch.categoryId)
  const transferAccountId =
    patch.transferAccountId === undefined
      ? current.transferAccountId
      : patch.transferAccountId
  if (patch.transferAccountId) getAccount(patch.transferAccountId)
  if (
    transferAccountId !== null &&
    transferAccountId === (set.accountId ?? current.accountId)
  ) {
    throw new InvalidInput("a transfer needs two different accounts")
  }
  // A leg moved (or a transfer made) across currencies can't mirror the
  // amount: what arrives in the other account has to be said.
  const moved =
    (set.accountId !== undefined && set.accountId !== current.accountId) ||
    transferAccountId !== current.transferAccountId
  if (
    moved &&
    transferAccountId !== null &&
    patch.transferAmount === undefined
  ) {
    const from = getAccount(set.accountId ?? current.accountId).currency
    const to = getAccount(transferAccountId).currency
    const was =
      current.transferAccountId !== null &&
      getAccount(current.accountId).currency === from &&
      getAccount(current.transferAccountId).currency === to
    if (from !== to && !was)
      throw new InvalidInput(
        "a transfer between currencies needs transferAmount, what arrives in the other account"
      )
  }
  const payeeId = resolvePayee(tx, patch)
  if (payeeId !== undefined) set.payeeId = payeeId
  if (Object.keys(set).length)
    tx.update(transactions).set(set).where(eq(transactions.id, id)).run()

  const legId = current.transferId
  if (patch.transferAccountId === null && legId) {
    // No longer a transfer: drop the other leg florin made, keep a bank's.
    releaseLeg(tx, legId, current.transferKept)
    tx.update(transactions)
      .set({ transferId: null })
      .where(eq(transactions.id, id))
      .run()
  } else if (patch.transferAccountId && !legId) {
    addTransferLeg(tx, id, patch.transferAccountId, patch.transferAmount)
  } else if (legId) {
    // Keep the other leg mirrored; across currencies only transferAmount
    // moves its amount. A linked transaction of its own keeps its own date,
    // notes and status, as its bank gave them.
    const mirror: Partial<typeof transactions.$inferInsert> = {}
    const own = !current.transferKept
    const legAccount = getAccount(
      patch.transferAccountId ?? current.transferAccountId!
    )
    const sameCurrency =
      legAccount.currency ===
      getAccount(set.accountId ?? current.accountId).currency
    if (set.date !== undefined && own) mirror.date = set.date
    if (
      sameCurrency &&
      (moved || set.amount !== undefined || patch.transferAmount !== undefined)
    ) {
      const amount = mirrorAmount(
        set.amount ?? current.amount,
        patch.transferAmount
      )
      if (
        !own &&
        amount !== current.transferAmount &&
        patch.transferAmount === undefined
      )
        throw new InvalidInput(
          "unlink the transfer before changing the other transaction's amount"
        )
      mirror.amount = amount
    } else if (patch.transferAmount !== undefined)
      mirror.amount = checkAmount(patch.transferAmount, "transferAmount")
    if (set.notes !== undefined && own) mirror.notes = set.notes
    if (set.status !== undefined && own) mirror.status = set.status
    if (patch.transferAccountId) mirror.accountId = patch.transferAccountId
    if (Object.keys(mirror).length)
      tx.update(transactions)
        .set(mirror)
        .where(eq(transactions.id, legId))
        .run()
  }
  if (moved) transferCategories(tx, id)
  return Object.keys(patch)
}

/** A checked save or delete refused: what it would change is no longer what was seen. */
export class EntryChanged extends Error {
  constructor(
    message: string,
    /** For a save, the entry as it is now. */
    readonly current?: Transaction
  ) {
    super(message)
  }
}

const TRANSFER = ["accountId", "transferId", "transferAccountId"] as const
const MONEY = [...TRANSFER, "amount", "transferAmount"] as const
const MOVE = [...MONEY, "categoryId", "payeeId"] as const

/**
 * What each edit depends on, as applyPatch works: a category or payee means
 * something else once an entry moves or becomes a transfer, an amount is in
 * its account's currency and mirrored on the other leg, and moving an entry
 * or changing its transfer can clear its category and payee. Anything else
 * changed in the meantime is unrelated: both changes stay.
 */
const dependsOn: Record<
  keyof TransactionPatch,
  readonly (keyof ExpectedTransaction)[]
> = {
  date: ["date"],
  notes: ["notes"],
  status: ["status"],
  categoryId: ["categoryId", ...TRANSFER],
  payeeId: ["payeeId", ...TRANSFER],
  payeeName: ["payeeId", ...TRANSFER],
  amount: MONEY,
  transferAmount: MONEY,
  accountId: MOVE,
  transferAccountId: MOVE,
}

/** Changes one entry; with `expected`, only if nothing the change depends on differs from it. */
export function updateTransaction(
  actor: Actor,
  id: number,
  patch: TransactionPatch,
  expected?: ExpectedTransaction
): Transaction {
  return db().transaction((tx) => {
    if (expected) {
      const current = getTransaction(id, tx)
      const fields = Object.keys(patch) as (keyof TransactionPatch)[]
      if (
        fields.some((field) =>
          dependsOn[field].some((name) => current[name] !== expected[name])
        )
      )
        throw new EntryChanged(
          "This entry changed since you opened it.",
          current
        )
    }
    return updateTransactions(actor, [id], patch)[0]
  })
}

/** Applies one change (e.g. a category or payee) to several transactions in one database transaction. */
export function updateTransactions(
  actor: Actor,
  ids: number[],
  patch: TransactionPatch
): Transaction[] {
  checkList(ids, "ids")
  db().transaction((tx) => {
    for (const id of ids) {
      const before = getTransaction(id, tx)
      applyPatch(tx, id, patch)
      logUpdate(tx, actor, before, getTransaction(id, tx))
    }
  })
  return ids.map((id) => getTransaction(id))
}

/**
 * Applies a different change to each transaction (e.g. a category per
 * transaction) in one database transaction: all of them or none.
 */
export function patchTransactions(
  actor: Actor,
  updates: (TransactionPatch & { id: number })[]
): Transaction[] {
  checkList(updates, "updates")
  const ids = db().transaction((tx) =>
    updates.map((update, i) =>
      eachItem(updates.length, i, () => {
        const { id, ...patch } = checkObject(update, "each update")
        if (!Number.isSafeInteger(id))
          throw new InvalidInput("each update needs the transaction's id")
        const before = getTransaction(id, tx)
        applyPatch(tx, id, patch)
        logUpdate(tx, actor, before, getTransaction(id, tx))
        return id
      })
    )
  )
  return ids.map((id) => getTransaction(id))
}

/**
 * Logs what an update changed, compared field by field, so the line says
 * "Category set to Groceries" rather than which fields were sent; an update
 * that changed nothing logs nothing.
 */
function logUpdate(
  tx: Tx,
  actor: Actor,
  before: Transaction,
  after: Transaction
) {
  const currency = (accountId: number) => getAccount(accountId).currency
  const parts: string[] = []
  if (before.categoryId !== after.categoryId)
    parts.push(
      after.categoryName
        ? `category set to ${after.categoryName}`
        : "category cleared"
    )
  if (before.transferAccountId !== after.transferAccountId)
    parts.push(
      after.transferAccountName
        ? `made a transfer to ${after.transferAccountName}`
        : "no longer a transfer"
    )
  if (before.payeeId !== after.payeeId && !after.transferId)
    parts.push(
      after.payeeName ? `payee set to ${after.payeeName}` : "payee cleared"
    )
  if (before.accountId !== after.accountId)
    parts.push(`moved to ${after.accountName}`)
  if (before.date !== after.date) parts.push(`date set to ${after.date}`)
  if (before.amount !== after.amount)
    parts.push(
      `amount set to ${money(after.amount, currency(after.accountId))}`
    )
  if (
    after.transferAmount !== null &&
    before.transferAmount !== after.transferAmount &&
    currency(after.accountId) !== currency(after.transferAccountId!)
  )
    parts.push(
      `received set to ${money(after.transferAmount, currency(after.transferAccountId!))}`
    )
  if (before.notes !== after.notes)
    parts.push(after.notes ? "memo edited" : "memo cleared")
  if (before.status !== after.status) parts.push(`marked ${after.status}`)
  if (!parts.length) return
  const detail = parts.join(", ").replace(/^./, (c) => c.toUpperCase())
  const what = describeTransaction(after)
  logChange(tx, actor, {
    action: "update",
    entity: "transaction",
    entityId: after.id,
    summary:
      parts.length === 1 && parts[0].startsWith("category ")
        ? after.categoryName
          ? `Categorised ${what} as ${after.categoryName}`
          : `Uncategorised ${what}`
        : `Edited ${what}: ${parts.join(", ")}`,
    detail,
  })
}

export function deleteTransaction(
  actor: Actor,
  id: number,
  expected?: string
): void {
  deleteTransactions(actor, [id], expected)
}

/**
 * Deletes transactions in one database transaction. Deleting a leg of a
 * transfer deletes the other leg too when florin made it; a linked
 * transaction of its own stays, as a plain row. With `expected`, the
 * `deletionCheck` of all that goes, only if every one is still as it was seen.
 */
export function deleteTransactions(
  actor: Actor,
  ids: number[],
  expected?: string
): void {
  db().transaction((tx) => {
    const doomed = checkList(ids, "ids").map((id) => getTransaction(id, tx))
    if (expected !== undefined) {
      const given = new Set(ids)
      const legs = doomed.flatMap((t) =>
        t.transferId && !t.transferKept && !given.has(t.transferId)
          ? [getTransaction(t.transferId, tx)]
          : []
      )
      if (deletionCheck([...doomed, ...legs]) !== expected)
        throw new EntryChanged("These entries changed since you saw them.")
    }
    for (const t of doomed) {
      if (
        t.transferAccountId &&
        !t.transferKept &&
        t.transferAmount !== -t.amount &&
        getAccount(t.accountId).currency ===
          getAccount(t.transferAccountId).currency
      )
        throw new InvalidInput(
          "Undo cannot restore an unbalanced same-currency transfer. Correct the amounts or unlink it before deleting."
        )
      tx.delete(transactions).where(eq(transactions.id, t.id)).run()
      if (t.importedId && BANK_ROW_ID.test(t.importedId))
        tx.insert(deletedImports)
          .values({ accountId: t.accountId, importedId: t.importedId })
          .onConflictDoNothing()
          .run()
      if (t.transferId) releaseLeg(tx, t.transferId, t.transferKept)
      logChange(tx, actor, {
        action: "delete",
        entity: "transaction",
        entityId: t.id,
        summary: `Deleted ${describeTransaction(t)}`,
        detail: "Deleted",
      })
    }
  })
}

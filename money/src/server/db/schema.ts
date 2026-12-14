// florin's database. Money is integer minor units (cents) in the currency of
// the account it belongs to; the budget has one currency (settings) and only
// accounts in it can be on budget. Dates are "YYYY-MM-DD" text, months "YYYY-MM".
import { sql } from "drizzle-orm"
import { cadences } from "../../shared/subscriptions"
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core"

/** Budget-wide settings (currency and the like), one row per key. */
export const settings = sqliteTable("settings", {
  key: text().primaryKey(),
  value: text().notNull(),
})

export const accounts = sqliteTable(
  "accounts",
  {
    id: integer().primaryKey(),
    name: text().notNull(),
    type: text({
      enum: ["checking", "savings", "credit", "cash", "investment", "loan"],
    }).notNull(),
    /** ISO 4217 code; the account's transactions, values and holdings are in it. */
    currency: text().notNull(),
    /** On-budget accounts feed the envelope budget; only accounts in the budget's currency can be. */
    onBudget: integer("on_budget", { mode: "boolean" }).notNull(),
    closed: integer({ mode: "boolean" }).notNull().default(false),
    /** Set when a connector owns the account: "enablebanking", "ibkr" or "snaptrade". */
    provider: text({ enum: ["enablebanking", "ibkr", "snaptrade"] }),
    /** The provider's own id for the account. */
    externalId: text("external_id"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [
    uniqueIndex("accounts_provider_external").on(t.provider, t.externalId),
  ]
)

export const payees = sqliteTable("payees", {
  id: integer().primaryKey(),
  name: text().notNull().unique(),
  /** New transactions from this payee that arrive without a category get this one. */
  defaultCategoryId: integer("default_category_id").references(
    () => categories.id,
    { onDelete: "set null" }
  ),
})

export const categoryGroups = sqliteTable("category_groups", {
  id: integer().primaryKey(),
  name: text().notNull(),
  /** Income groups hold the categories money arrives in; it becomes "to budget". */
  isIncome: integer("is_income", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
})

export const categories = sqliteTable(
  "categories",
  {
    id: integer().primaryKey(),
    groupId: integer("group_id")
      .notNull()
      .references(() => categoryGroups.id, { onDelete: "cascade" }),
    name: text().notNull(),
    hidden: integer({ mode: "boolean" }).notNull().default(false),
    /** Left out of the monthly goal's spending (investing, a company's costs, one-offs). */
    outsideGoal: integer("outside_goal", { mode: "boolean" })
      .notNull()
      .default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    /** A category florin itself relies on, found by this rather than its name: "starting-balances". */
    key: text(),
  },
  (t) => [
    index("categories_group").on(t.groupId),
    uniqueIndex("categories_key").on(t.key),
  ]
)

/**
 * Bank rows (by importedId) the person or an agent deleted from an account,
 * so the next sync doesn't bring them back. Putting a row back (Undo)
 * forgets its id here.
 */
export const deletedImports = sqliteTable(
  "deleted_imports",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    importedId: text("imported_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.importedId] })]
)

export const transactions = sqliteTable(
  "transactions",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    historyAfter: integer("history_after").notNull().default(0),
    legacyHoldOrigin: text("legacy_hold_origin", {
      enum: ["bank", "manual", "unknown"],
    }),
    statusBeforeMatch: text("status_before_match", {
      enum: ["pending", "cleared"],
    }),
    pendingBankDate: text("pending_bank_date"),
    pendingBankAmount: integer("pending_bank_amount"),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    date: text().notNull(),
    amount: integer().notNull(),
    payeeId: integer("payee_id").references(() => payees.id, {
      onDelete: "set null",
    }),
    categoryId: integer("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    notes: text().notNull().default(""),
    status: text({ enum: ["pending", "cleared"] })
      .notNull()
      .default("cleared"),
    /** The other leg of a transfer between two accounts. */
    transferId: integer("transfer_id"),
    /** The bank's (or a CSV row's) own id; unique per account, used to skip duplicates on import. */
    importedId: text("imported_id"),
    /** Payee/description text exactly as the bank or file gave it. */
    importedPayee: text("imported_payee"),
    /** The bank's booking date when it differs from the transaction date. */
    bookedDate: text("booked_date"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [
    check("transaction_id_safe", sql`${t.id} <= 9007199254740991`),
    index("transactions_account_date").on(t.accountId, t.date),
    index("transactions_date").on(t.date),
    index("transactions_category").on(t.categoryId),
    uniqueIndex("transactions_account_imported").on(t.accountId, t.importedId),
  ]
)

/**
 * Rules that name and categorise transactions from the bank's text, run in
 * sortOrder on every imported row and on demand over existing ones.
 */
export const rules = sqliteTable("rules", {
  id: integer().primaryKey(),
  /** JavaScript regular expression source, matched case-insensitively. */
  pattern: text().notNull(),
  /** The payee name to set; $1…$9 are the match's captured parts. */
  payee: text(),
  categoryId: integer("category_id").references(() => categories.id, {
    onDelete: "set null",
  }),
  /** The person's own account a matching row is a transfer to. */
  transferAccountId: integer("transfer_account_id").references(
    () => accounts.id,
    { onDelete: "set null" }
  ),
  sortOrder: integer("sort_order").notNull().default(0),
})

/** Forecasts only: no links to the ledger or any provider. */
export const subscriptions = sqliteTable("subscriptions", {
  id: integer().primaryKey(),
  name: text().notNull(),
  amount: integer().notNull(),
  currency: text().notNull(),
  cadence: text({ enum: cadences }).notNull(),
  anchor: text().notNull(),
  active: integer({ mode: "boolean" }).notNull().default(true),
  /** Stable match, retained even after a rename or stop; null for manual entries. */
  suggestionKey: text("suggestion_key").unique(),
  /**
   * No renewal on or before this day is expected, and no charge on or before
   * it pays a later one: the newest matched charge when the person picked the
   * next renewal, or the day before the next one when the plan lost its bank
   * evidence.
   */
  settledThrough: text("settled_through"),
})

export const dismissedSubscriptions = sqliteTable("dismissed_subscriptions", {
  key: text().primaryKey(),
})

/** Envelope budget: the amount assigned to a category in a month. */
export const budgets = sqliteTable(
  "budgets",
  {
    month: text().notNull(),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    amount: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.month, t.categoryId] })]
)

/** Dated values for accounts whose worth is not the sum of their transactions (investments). */
export const accountValues = sqliteTable(
  "account_values",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    date: text().notNull(),
    value: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.date] })]
)

/** Current positions of an investment account. */
export const holdings = sqliteTable(
  "holdings",
  {
    id: integer().primaryKey(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    symbol: text().notNull(),
    name: text().notNull(),
    assetClass: text("asset_class", {
      enum: ["stock", "etf", "bond", "cash", "other"],
    })
      .notNull()
      .default("other"),
    quantity: real().notNull(),
    /** Price per unit in the holding's own currency. */
    price: real().notNull(),
    /** Market value in the account's currency, minor units. */
    value: integer().notNull(),
    /** What the position cost, account currency, minor units. */
    costBasis: integer("cost_basis"),
    /** Unrealised profit or loss, account currency, minor units. */
    unrealizedPnl: integer("unrealized_pnl"),
    currency: text().notNull(),
    asOf: text("as_of").notNull(),
  },
  (t) => [uniqueIndex("holdings_account_symbol").on(t.accountId, t.symbol)]
)

/** Exchange rates as the ECB publishes them: units of `currency` per 1 EUR on `date`. */
export const fxRates = sqliteTable(
  "fx_rates",
  {
    date: text().notNull(),
    currency: text().notNull(),
    rate: real().notNull(),
  },
  (t) => [primaryKey({ columns: [t.currency, t.date] })]
)

/** Who changed what: one row per write, in the same database transaction as the write. */
export const changes = sqliteTable(
  "changes",
  {
    id: integer().primaryKey(),
    at: text()
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    /** "person", "mcp:<client name>", "bank-sync:<bank>", "ibkr", "import:<file>" or "demo". */
    actor: text().notNull(),
    action: text({ enum: ["create", "update", "delete"] }).notNull(),
    entity: text().notNull(),
    entityId: integer("entity_id"),
    summary: text().notNull(),
    /**
     * The id of the first change written by the same data-layer call (or the
     * same sync or import run): one batch is one entry in Activity.
     */
    batch: integer(),
    /** Another entity the change touched: the category money moved out of. */
    relatedId: integer("related_id"),
    /** What changed on the entity alone, e.g. "Category set to Groceries", for its history. */
    detail: text(),
  },
  (t) => [
    index("changes_at").on(t.at),
    index("changes_batch").on(t.batch),
    index("changes_entity").on(t.entity, t.entityId),
  ]
)
export * from "./schema-jobs"
export * from "./schema-tokens"
export * from "./schema-ibkr"
export * from "./schema-enablebanking"

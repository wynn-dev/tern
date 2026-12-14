import { mkdtempSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { beforeEach, expect, test } from "vitest"
import { z } from "zod"
import { useTempHome } from "./setup"
import initialSchema from "../drizzle/20261112125120_init/migration.sql?raw"
import { databasePath } from "@/server/config"
import * as data from "@/server/data"
import { closeDatabase, db, openDatabase, schema } from "@/server/db"
import { applyRows } from "@/server/enablebanking/sync"
import { getActivity } from "@/server/mcp/tools/reports"
import { updateTransactions } from "@/server/mcp/tools/transactions"

const home = useTempHome()

beforeEach(() => {
  closeDatabase()
  process.env.FLORIN_HOME = mkdtempSync(join(home.dir, "ledger-"))
})

const date = "2026-12-01"
const actor = "bank-sync:Fixture"

function legacyLedger() {
  const client = db().$client
  client.exec(`
    DROP TABLE transactions;
    DELETE FROM __drizzle_migrations WHERE name = '20261212215638_transaction_identity';
  `)
  for (const statement of initialSchema.split("--> statement-breakpoint"))
    if (statement.includes("`transactions`")) client.exec(statement)
  closeDatabase()
  return new DatabaseSync(databasePath())
}

test.each([
  "single edit",
  "two edits",
  "edit and purchase",
  "bank booking and import",
  "edits to an older purchase",
])("a pending bank row survives unrelated activity: %s", (scenario) => {
  const old = legacyLedger()
  const hold = scenario === "edits to an older purchase" ? 2 : 1
  const purchase = 3 - hold
  old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES ('Current', 'checking', 'EUR', 1);
    INSERT INTO transactions (id, account_id, date, amount, imported_id, status) VALUES
      (${hold}, 1, '${date}', -5000, 'pend:hold', 'pending'), (${purchase}, 1, '${date}', -100, NULL, 'cleared');
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (1, 'person', 'create', 'account', 1, 'Current'),
      (2, '${hold === 1 ? actor : "person"}', 'create', 'transaction', 1, 'First'),
      (3, '${hold === 2 ? actor : "person"}', 'create', 'transaction', 2, 'Second'),
      (4, 'person', 'update', 'transaction', ${purchase}, 'Memo');
  `)
  if (scenario === "bank booking and import")
    old.exec(
      `UPDATE changes SET actor = '${actor}', entity_id = NULL, summary = 'Booked' WHERE id = 4`
    )
  const extra =
    scenario === "edit and purchase" || scenario === "bank booking and import"
  if (extra)
    old.exec(`
    INSERT INTO transactions (account_id, date, amount) VALUES (1, '${date}', -300);
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (5, '${scenario === "edit and purchase" ? "person" : actor}', 'create', 'transaction', 3, 'Purchase');
  `)
  else if (scenario !== "single edit")
    old.exec(`
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (5, 'person', 'update', 'transaction', ${purchase}, 'New memo');
  `)
  old.close()
  expect(data.getActivityEntry(hold + 1).transactions).toBe(1)
  expect(applyRows(actor, 1, [], null).removed).toBe(1)
  expect(data.getAccount(1).balance).toBe(extra ? -400 : -100)
})

test.each(["update", "delete"])(
  "a generated leg's %s cannot remove an imported counterpart",
  (action) => {
    const old = legacyLedger()
    old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES
      ('Current', 'checking', 'EUR', 1), ('Savings', 'checking', 'EUR', 1);
    INSERT INTO transactions (account_id, date, amount, transfer_id, imported_id, status) VALUES
      (1, '${date}', -100, 2, NULL, 'cleared'), (2, '${date}', 100, 1, NULL, 'cleared'),
      (1, '${date}', -5000, NULL, 'pend:hold', 'pending');
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (1, 'person', 'create', 'account', 1, 'Current'),
      (2, 'person', 'create', 'account', 2, 'Savings'),
      (3, 'person', 'create', 'transaction', 1, 'Transfer'),
      (4, '${actor}', 'create', 'transaction', 3, 'Hold'),
      (5, 'person', '${action}', 'transaction', 2, 'Other leg');
  `)
    if (action === "delete")
      old.exec(`
    DELETE FROM transactions WHERE id IN (1, 2);
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (6, 'person', 'create', 'account', 3, 'New account');
    INSERT INTO accounts (name, type, currency, on_budget) VALUES ('New account', 'checking', 'EUR', 1);
  `)
    else
      old.exec(`
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (6, 'person', 'update', 'transaction', 1, 'Memo');
  `)
    old.close()
    expect(data.getActivityEntry(4).transactions).toBe(1)
    expect(applyRows(actor, 1, [], null).removed).toBe(1)
    expect(data.getAccount(1).balance).toBe(action === "delete" ? 0 : -100)
  }
)

test.each(["direct", "aggregate"])(
  "a %s deletion can separate a bank import from a later matched mirror",
  (kind) => {
    const old = legacyLedger()
    old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES
      ('Current', 'checking', 'EUR', 1), ('Savings', 'checking', 'EUR', 1);
    INSERT INTO transactions (account_id, date, amount, transfer_id, imported_id, status) VALUES
      (1, '${date}', -100, 2, NULL, 'cleared'), (2, '${date}', 100, 1, 'pend:matched', 'pending');
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (1, 'person', 'create', 'transaction', 1, 'Purchase'),
      (2, '${actor}', 'create', 'transaction', 2, 'Old hold'),
      (3, '${kind === "direct" ? "person" : actor}', 'delete', 'transaction', ${kind === "direct" ? 2 : "NULL"}, 'Removed'),
      (4, 'person', 'update', 'transaction', 1, 'New transfer'),
      (5, '${actor}', 'update', 'transaction', NULL, 'Matched');
  `)
    old.close()
    expect(data.getActivityEntry(2).transactions).toBe(0)
    expect(applyRows(actor, 2, [], null).removed).toBe(0)
    expect(data.getTransaction(2).transferId).toBe(1)
  }
)

test.each(["rename", "opening", "broker", "mirror"])(
  "a different dropped hold followed by %s cannot create a pending bank replacement",
  (operation) => {
    const old = legacyLedger()
    old.exec(`
      INSERT INTO accounts (name, type, currency, on_budget) VALUES ('Main', 'checking', 'EUR', 1);
      INSERT INTO transactions (account_id, date, amount, imported_id, status) VALUES
        (1, '${date}', -5000, 'pend:hold', 'pending');
      INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
        (1, 'person', 'create', 'account', 1, 'Current'),
        (2, '${actor}', 'create', 'transaction', 1, 'Hold'),
        (2, '${actor}', 'create', 'transaction', 2, 'Other hold'),
        (4, '${actor}', 'delete', 'transaction', NULL, 'Removed one hold');
    `)
    if (operation === "rename")
      old.exec(`
      INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
        (5, 'person', 'update', 'account', 1, 'Main');
    `)
    else
      old.exec(`
      INSERT INTO accounts (name, type, currency, on_budget) VALUES ('Other', 'checking', 'EUR', 1);
      INSERT INTO transactions (account_id, date, amount) VALUES (2, '${date}', 600);
      INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
        (5, '${actor}', 'update', 'transaction', NULL, 'Earlier match'),
        (6, '${operation === "broker" ? "ibkr" : "person"}', 'create', 'account', 2, 'Other');
    `)
    if (operation === "mirror")
      old.exec(`
      INSERT INTO transactions (account_id, date, amount, transfer_id) VALUES (1, '${date}', -600, 2);
      UPDATE transactions SET transfer_id = 3 WHERE id = 2;
      INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
        (7, 'person', 'update', 'transaction', 2, 'Transfer');
    `)
    old.close()
    expect(data.getActivityEntry(2).transactions).toBe(1)
    expect(applyRows(actor, 1, [], null).removed).toBe(1)
    expect(data.getAccount(1).balance).toBe(operation === "mirror" ? -600 : 0)
  }
)

test.each(["memo", "two edits", "unrelated opening", "other transfer"])(
  "a later bank match after %s does not strand a different hold",
  (activity) => {
    const old = legacyLedger()
    old.exec(`
      INSERT INTO accounts (name, type, currency, on_budget) VALUES ('Current', 'checking', 'EUR', 1);
      INSERT INTO transactions (account_id, date, amount, imported_id, status) VALUES
        (1, '${date}', -100, 'er:other', 'cleared'), (1, '${date}', -5000, 'pend:hold', 'pending');
      INSERT INTO changes (batch, actor, action, entity, entity_id, summary, detail) VALUES
        (1, 'person', 'create', 'account', 1, 'Current', NULL),
        (2, 'person', 'create', 'transaction', 1, 'Purchase', 'Added'),
        (3, '${actor}', 'create', 'transaction', 2, 'Hold', 'Added'),
        (3, '${actor}', 'create', 'transaction', 3, 'Other hold', 'Added'),
        (5, '${actor}', 'delete', 'transaction', NULL, 'Removed one hold', NULL),
        (6, 'person', 'update', 'transaction', 1, 'Edit', 'Memo edited');
    `)
    if (activity === "two edits")
      old.exec(`INSERT INTO changes (actor, action, entity, entity_id, summary, detail)
        VALUES ('person', 'update', 'transaction', 1, 'Edit', 'Memo cleared')`)
    if (activity === "unrelated opening" || activity === "other transfer") {
      old.exec(`
        INSERT INTO accounts (name, type, currency, on_budget) VALUES ('Other', 'checking', 'EUR', 1);
        INSERT INTO changes (actor, action, entity, entity_id, summary) VALUES ('person', 'create', 'account', 2, 'Other');
        INSERT INTO transactions (account_id, date, amount) VALUES (2, '${date}', 100);
      `)
      if (activity === "other transfer")
        old.exec(`
          UPDATE transactions SET transfer_id = 4 - id WHERE id IN (1, 3);
          INSERT INTO changes (actor, action, entity, entity_id, summary, detail)
            VALUES ('person', 'update', 'transaction', 1, 'Edit', 'Made a transfer to Other');
        `)
    }
    old.exec(
      `INSERT INTO changes (actor, action, entity, summary) VALUES ('${actor}', 'update', 'transaction', 'Matched')`
    )
    old.close()
    expect(data.getActivityEntry(3).transactions).toBe(0)
    closeDatabase()
    expect(applyRows(actor, 1, [], null).removed).toBe(1)
    expect(data.getAccount(1).balance).toBe(-100)
    expect(data.getTransaction(1).importedId).toBe("er:other")
  }
)

test.each(["transfer", "later purchase", "move back"])(
  "a higher surviving purchase rules out replacing a bank hold with an opening balance: %s",
  (activity) => {
    const old = legacyLedger()
    old.exec(`
      INSERT INTO accounts (name, type, currency, on_budget) VALUES
        ('Current', 'checking', 'EUR', 1), ('Savings', 'checking', 'EUR', 1);
      INSERT INTO transactions (id, account_id, date, amount, imported_id, status, transfer_id) VALUES
        (1, 1, '${date}', -5000, 'pend:hold', 'pending', 4),
        (3, 1, '${date}', -100, 'er:other', 'cleared', NULL),
        (4, 2, '${date}', 5000, NULL, 'pending', 1);
      INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
        ('person', 'create', 'account', 1, 'Current', NULL),
        ('${actor}', 'create', 'transaction', 1, 'Hold', 'Added'),
        ('${actor}', 'create', 'transaction', 2, 'Other hold', 'Added'),
        ('person', 'create', 'transaction', 3, 'Purchase', 'Added'),
        ('${actor}', 'delete', 'transaction', NULL, 'Removed one hold', NULL),
        ('person', 'create', 'account', 2, 'Savings', NULL),
        ('person', 'update', 'transaction', 1, 'Transfer', 'Made a transfer to Savings'),
        ('${actor}', 'update', 'transaction', NULL, 'Matched', NULL);
    `)
    if (activity !== "transfer")
      old.exec(`
        INSERT INTO accounts (name, type, currency, on_budget) VALUES ('Other', 'checking', 'EUR', 1);
        INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
          ('person', 'create', 'account', 3, 'Other', NULL),
          ('person', 'update', 'transaction', 1, 'Move', 'Moved to Other'),
          ('person', 'update', 'transaction', 1, 'Move', 'Moved to Current');
      `)
    if (activity === "later purchase")
      old.exec(`
        INSERT INTO transactions (account_id, date, amount) VALUES (1, '${date}', -200), (1, '${date}', -300);
        INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
          ('person', 'create', 'transaction', 5, 'Later', 'Added'),
          ('person', 'create', 'transaction', 6, 'Later again', 'Added');
      `)
    old.close()
    expect(applyRows(actor, 1, [], null).removed).toBe(1)
    expect(data.getAccount(1).balance).toBe(
      activity === "later purchase" ? -600 : -100
    )
    expect(data.getAccount(2).balance).toBe(0)
    expect(data.getTransaction(3).importedId).toBe("er:other")
  }
)

test.each([1, 2])(
  "editing two transfers starting with ID %i cannot move the other's opening balance",
  (first) => {
    const old = legacyLedger()
    old.exec(`
      INSERT INTO accounts (name, type, currency, on_budget) VALUES
        ('Current', 'checking', 'EUR', 1), ('Savings', 'checking', 'EUR', 1);
      INSERT INTO transactions (account_id, date, amount, imported_id, status, transfer_id) VALUES
        (1, '${date}', -100, 'er:other', 'cleared', ${first === 1 ? 3 : 4}),
        (1, '${date}', -5000, 'pend:hold', 'pending', ${first === 2 ? 3 : 4}),
        (2, '${date}', ${first === 1 ? 100 : 5000}, NULL, '${first === 1 ? "cleared" : "pending"}', ${first}),
        (2, '${date}', ${first === 2 ? 100 : 5000}, NULL, '${first === 2 ? "cleared" : "pending"}', ${3 - first});
      INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
        ('person', 'create', 'account', 1, 'Current', NULL),
        ('person', 'create', 'transaction', 1, 'Purchase', 'Added'),
        ('${actor}', 'create', 'transaction', 2, 'Hold', 'Added'),
        ('${actor}', 'create', 'transaction', 3, 'Other hold', 'Added'),
        ('${actor}', 'delete', 'transaction', NULL, 'Removed one hold', NULL),
        ('person', 'create', 'account', 2, 'Savings', NULL),
        ('person', 'update', 'transaction', ${first}, 'Transfer', 'Made a transfer to Savings'),
        ('person', 'update', 'transaction', ${3 - first}, 'Transfer', 'Made a transfer to Savings'),
        ('${actor}', 'update', 'transaction', NULL, 'Matched', NULL);
    `)
    old.close()
    expect(applyRows(actor, 1, [], null).removed).toBe(1)
    expect(data.getAccount(1).balance).toBe(-100)
    expect(data.getAccount(2).balance).toBe(100)
  }
)

test.each(["redirect", "unlink", "relink"])(
  "interleaved transfer edits do not replace a bank hold: %s",
  (operation) => {
    const old = legacyLedger()
    const linked = operation !== "unlink"
    old.exec(`
      INSERT INTO accounts (name, type, currency, on_budget) VALUES
        ('Current', 'checking', 'EUR', 1), ('Savings', 'checking', 'EUR', 1), ('Third', 'checking', 'EUR', 1);
      INSERT INTO transactions (account_id, date, amount, imported_id, status, transfer_id) VALUES
        (1, '${date}', -100, 'er:other', 'cleared', 3), (1, '${date}', -5000, 'pend:hold', 'pending', ${linked ? 4 : "NULL"}),
        (2, '${date}', 100, NULL, 'cleared', 1);
      INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
        ('person', 'create', 'account', 1, 'Current', NULL),
        ('person', 'create', 'transaction', 1, 'Purchase', 'Added'),
        ('${actor}', 'create', 'transaction', 2, 'Hold', 'Added'),
        ('${actor}', 'create', 'transaction', 3, 'Other hold', 'Added'),
        ('${actor}', 'delete', 'transaction', NULL, 'Removed one hold', NULL),
        ('person', 'create', 'account', 2, 'Added checking account Savings', NULL),
        ('person', 'create', 'account', 3, 'Added checking account Third', NULL),
        ('person', 'update', 'transaction', 1, 'Transfer', 'Made a transfer to Savings'),
        ('person', 'update', 'transaction', 2, 'Transfer', 'Made a transfer to Savings');
    `)
    if (linked)
      old.exec(
        `INSERT INTO transactions (account_id, date, amount, status, transfer_id) VALUES (2, '${date}', 5000, 'pending', 2)`
      )
    if (operation === "redirect")
      old.exec(`INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
      ('person', 'update', 'transaction', 4, 'Redirect', 'Made a transfer to Third'),
      ('person', 'update', 'transaction', 4, 'Redirect', 'Made a transfer to Current')`)
    else
      old.exec(`INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
      ('person', 'update', 'transaction', 2, 'Unlink', 'No longer a transfer')`)
    if (operation === "relink")
      old.exec(`INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
      ('person', 'update', 'transaction', 2, 'Transfer', 'Made a transfer to Savings')`)
    old.exec(
      `INSERT INTO changes (actor, action, entity, summary) VALUES ('${actor}', 'update', 'transaction', 'Matched')`
    )
    old.close()
    expect(applyRows(actor, 1, [], null).removed).toBe(1)
    expect(data.getAccount(1).balance).toBe(-100)
    expect(data.getAccount(2).balance).toBe(100)
  }
)

test.each(["unlink", "redirect", "both"])(
  "undoing a transfer in the hold's own account cannot have generated the hold: %s",
  (operation) => {
    const old = legacyLedger()
    old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES
      ('Current', 'checking', 'EUR', 1), ('Savings', 'checking', 'EUR', 1), ('Third', 'checking', 'EUR', 1);
    INSERT INTO transactions (id, account_id, date, amount, imported_id, status) VALUES
      (1, 1, '${date}', -100, 'er:other', 'cleared'), (3, 1, '${date}', -5000, 'pend:hold', 'pending');
    INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
      ('person', 'create', 'transaction', 1, 'Purchase', 'Added'),
      ('${actor}', 'create', 'transaction', 2, 'Other hold', 'Added'),
      ('${actor}', 'create', 'transaction', 3, 'Hold', 'Added'),
      ('${actor}', 'delete', 'transaction', NULL, 'Removed one hold', NULL),
      ('person', 'update', 'transaction', 1, 'Transfer', 'Made a transfer to Savings'),
      ${operation === "redirect" ? "('person', 'update', 'transaction', 1, 'Redirect', 'Made a transfer to Third')," : ""}
      ('person', 'update', 'transaction', 1, 'Unlink', 'No longer a transfer'),
      ${
        operation === "both"
          ? `('person', 'update', 'transaction', 3, 'Transfer', 'Made a transfer to Savings'),
      ('person', 'update', 'transaction', 3, 'Unlink', 'No longer a transfer'),`
          : ""
      }
      ('${actor}', 'update', 'transaction', NULL, 'Matched', NULL);
  `)
    old.close()
    expect(applyRows(actor, 1, [], null).removed).toBe(1)
    expect(data.getAccount(1).balance).toBe(-100)
    expect(data.getAccount(2).balance).toBe(0)
  }
)

test.each(["earlier drop", "opening source", "later drop", "later delete"])(
  "a missing predecessor constrains when the next ID could be reused: %s",
  (operation) => {
    const old = legacyLedger()
    old.exec(`
      INSERT INTO accounts (name, type, currency, on_budget) VALUES
        ('Current', 'checking', 'EUR', 1), ('Savings', 'checking', 'EUR', 1);
      INSERT INTO transactions (id, account_id, date, amount, imported_id, status) VALUES
        (1, 1, '${date}', -100, 'er:other', 'cleared'), (2, 2, '${date}', 200, NULL, 'cleared'),
        (4, 1, '${date}', -5000, 'pend:hold', 'pending');
      INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
        ('person', 'create', 'transaction', 1, 'Purchase', 'Added'),
        ${operation === "opening source" ? "('person', 'create', 'account', 2, 'Added checking account Savings with €2.00', NULL)," : "('person', 'create', 'transaction', 2, 'Deposit', 'Added'),"}
        ('${actor}', 'create', 'transaction', 3, 'Other hold', 'Added'),
        ('${actor}', 'create', 'transaction', 4, 'Hold', 'Added'),
        ('${actor}', 'delete', 'transaction', NULL, 'Removed one hold', NULL),
        ('person', 'update', 'transaction', 2, 'Transfer', 'Made a transfer to Current'),
        ('person', 'update', 'transaction', 2, 'Unlink', 'No longer a transfer'),
        ('${actor}', 'update', 'transaction', NULL, 'Matched', NULL);
    `)
    const original = !operation.startsWith("later")
    if (!original)
      old.exec(`INSERT INTO changes (actor, action, entity, entity_id, summary) VALUES
        ('${operation === "later drop" ? actor : "person"}', 'delete', 'transaction', ${operation === "later drop" ? "NULL" : 3}, 'Removed one hold')`)
    old.close()
    expect(applyRows(actor, 1, [], null).removed).toBe(original ? 1 : 0)
    expect(data.getAccount(1).balance).toBe(original ? -100 : -5100)
    expect(data.getAccount(2).balance).toBe(200)
  }
)

test.each([
  "mirror before",
  "purchase after",
  "opening after",
  "opening after with earlier purchase match",
  "opening after with earlier transfer and unlink",
  "opening after with later transfer",
  "opening after with later transfer and third account",
  "opening after with later transfer and unlink",
  "opening before",
])(
  "an opening balance's mirror can survive unlink only if already matched: %s",
  (scenario) => {
    const old = legacyLedger()
    const matchedBefore = scenario.endsWith("before")
    const source = scenario.startsWith("opening")
    const laterTransfer = scenario.includes("later transfer")
    const earlyTransfer = scenario.includes("earlier transfer")
    const earlier = laterTransfer || scenario.includes("earlier")
    const opening = matchedBefore ? 5000 : 200
    const match = `('${actor}', 'update', 'transaction', NULL, 'Matched', NULL)`
    const unlink =
      "('person', 'update', 'transaction', 2, 'Unlink', 'No longer a transfer')"
    old.exec(`
      INSERT INTO accounts (name, type, currency, on_budget) VALUES
        ('Current', 'checking', 'EUR', 1), ('Savings', 'checking', 'EUR', 1);
      INSERT INTO transactions (account_id, date, amount, imported_id, status) VALUES
        (1, '${date}', -100, ${source && !earlier ? "NULL" : "'er:purchase'"}, 'cleared'),
        (2, '${date}', ${opening}, ${source ? "'er:other'" : "NULL"}, 'cleared'),
        (1, '${date}', -5000, 'pend:hold', 'pending');
      INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
        ('person', 'create', 'transaction', 1, 'Purchase', 'Added'),
        ${earlier ? `${match},` : ""}
        ${
          earlyTransfer
            ? `('person', 'update', 'transaction', 1, 'Transfer', 'Made a transfer to Other'),
          ('person', 'update', 'transaction', 1, 'Unlink', 'No longer a transfer'),`
            : ""
        }
        ('person', 'create', 'account', 2, 'Added checking account Savings with €${opening / 100}.00', NULL),
        ('${actor}', 'create', 'transaction', 3, 'Hold', 'Added'),
        ('${actor}', 'create', 'transaction', 4, 'Other hold', 'Added'),
        ('${actor}', 'delete', 'transaction', NULL, 'Removed pending transactions', NULL),
        ${source && matchedBefore ? `${match},` : ""}
        ('person', 'update', 'transaction', 2, 'Transfer', 'Made a transfer to Current'),
        ${scenario === "mirror before" ? `${match}, ${unlink}` : `${unlink}, ${match}`};
    `)
    const laterUnlink = laterTransfer && scenario.endsWith("and unlink")
    if (scenario.endsWith("third account") || laterUnlink || earlyTransfer)
      old.exec(
        `INSERT INTO accounts (name, type, currency, on_budget) VALUES ('Other', 'checking', 'EUR', 1)`
      )
    if (laterTransfer)
      old.exec(`
        UPDATE transactions SET transfer_id = 4 WHERE id = 1;
        INSERT INTO transactions (account_id, date, amount, transfer_id) VALUES (2, '${date}', 100, 1);
        INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
          ('person', 'update', 'transaction', 1, 'Transfer', 'Made a transfer to Savings');
      `)
    if (laterUnlink)
      old.exec(`
        UPDATE transactions SET transfer_id = NULL WHERE id IN (1, 4);
        INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
          ('person', 'update', 'transaction', 1, 'Unlink', 'No longer a transfer');
      `)
    old.close()
    expect(applyRows(actor, 1, [], null).removed).toBe(matchedBefore ? 0 : 1)
    expect(data.getAccount(1).balance).toBe(matchedBefore ? -5100 : -100)
    expect(data.getAccount(2).balance).toBe(opening + (laterTransfer ? 100 : 0))
  }
)

test.each(["987654321", "ibkr:abc"])(
  "an IBKR source with import ID %s could keep a reused mirror before a bank match",
  (importedId) => {
    const old = legacyLedger()
    old.exec(`
      INSERT INTO accounts (name, type, currency, on_budget) VALUES
        ('Current', 'checking', 'EUR', 1), ('Broker', 'investment', 'EUR', 0);
      INSERT INTO transactions (account_id, date, amount, imported_id, status) VALUES
        (2, '${date}', -5000, '${importedId}', 'cleared'),
        (1, '${date}', 5000, 'pend:matched', 'pending');
      INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
        ('ibkr', 'create', 'account', 2, 'Added Broker from IBKR: 1 new transaction', NULL),
        ('${actor}', 'create', 'transaction', 2, 'Old hold', 'Added'),
        ('${actor}', 'delete', 'transaction', NULL, 'Removed one hold', NULL),
        ('person', 'update', 'transaction', 1, 'Transfer', 'Made a transfer to Current'),
        ('person', 'update', 'transaction', 1, 'Unlink', 'No longer a transfer'),
        ('${actor}', 'update', 'transaction', NULL, 'Matched', NULL);
    `)
    old.close()
    expect(applyRows(actor, 1, [], null).removed).toBe(0)
    expect(data.getTransaction(2).amount).toBe(5000)
    expect(data.getTransaction(1).importedId).toBe(importedId)
  }
)

test("an actual counterpart edit can move a reused opening balance before a bank match", () => {
  const old = legacyLedger()
  old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES
      ('Current', 'checking', 'EUR', 1), ('Savings', 'checking', 'EUR', 1), ('Other', 'checking', 'EUR', 1);
    INSERT INTO transactions (account_id, date, amount, imported_id, status, transfer_id) VALUES
      (1, '${date}', -5000, 'er:new', 'pending', 2), (3, '${date}', 5000, NULL, 'cleared', 1);
    INSERT INTO changes (actor, action, entity, entity_id, summary, detail) VALUES
      ('person', 'create', 'account', 1, 'Current', NULL),
      ('${actor}', 'create', 'transaction', 1, 'Old hold', 'Added'),
      ('${actor}', 'delete', 'transaction', NULL, 'Removed one hold', NULL),
      ('person', 'create', 'account', 2, 'Added checking account Savings with −€50.00', NULL),
      ('person', 'create', 'account', 3, 'Added checking account Other', NULL),
      ('person', 'update', 'transaction', 1, 'Transfer', 'Made a transfer to Other'),
      ('person', 'update', 'transaction', 2, 'Redirect', 'Made a transfer to Current'),
      ('${actor}', 'update', 'transaction', NULL, 'Matched', NULL);
  `)
  old.close()
  expect(applyRows(actor, 1, [], null).removed).toBe(0)
  expect(data.getTransaction(1)).toMatchObject({ amount: -5000, transferId: 2 })
  expect(data.getAccount(3).balance).toBe(5000)
})

test.each(["neither", "source", "mirror"])(
  "a reused, matched mirror stays protected after unlink and moving %s",
  (move) => {
    const old = legacyLedger()
    old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES
      ('Current', 'checking', 'EUR', 1), ('Other', 'checking', 'EUR', 1);
    INSERT INTO transactions (account_id, date, amount) VALUES (1, '${date}', 5000);
    INSERT INTO transactions (account_id, date, amount, imported_id, status) VALUES
      (2, '${date}', -5000, 'pend:old', 'pending');
    DELETE FROM transactions WHERE id = 2;
    INSERT INTO transactions (account_id, date, amount, imported_id, status) VALUES
      (2, '${date}', -5000, 'pend:matched', 'pending');
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary, detail) VALUES
      (1, 'person', 'create', 'transaction', 1, 'Added', 'Added'),
      (2, '${actor}', 'create', 'transaction', 2, 'Old hold', 'Added'),
      (3, '${actor}', 'delete', 'transaction', NULL, 'Removed', NULL),
      (4, 'person', 'update', 'transaction', 1, 'Transfer', 'Made a transfer to Other'),
      (5, '${actor}', 'update', 'transaction', NULL, 'Matched', NULL),
      (6, 'person', 'update', 'transaction', 1, 'Unlink', 'No longer a transfer');
  `)
    if (move !== "neither") {
      const id = move === "source" ? 1 : 2
      old.exec(`UPDATE transactions SET account_id = ${3 - id} WHERE id = ${id};
      INSERT INTO changes (batch, actor, action, entity, entity_id, summary, detail) VALUES
        (7, 'person', 'update', 'transaction', ${id}, 'Move', 'Moved to ${id === 1 ? "Other" : "Current"}')`)
    }
    old.close()
    expect(data.getActivityEntry(2).transactions).toBe(0)
    expect(applyRows(actor, move === "mirror" ? 1 : 2, [], null).removed).toBe(
      0
    )
    expect(data.getTransaction(2).amount).toBe(-5000)
  }
)

test("a manual match after a reused bank ID is unmatched, not deleted", () => {
  const old = legacyLedger()
  old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES ('Current', 'checking', 'EUR', 1);
    INSERT INTO transactions (account_id, date, amount, imported_id, status) VALUES
      (1, '${date}', -5000, 'er:match', 'pending');
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (1, '${actor}', 'create', 'transaction', 1, 'Old hold'),
      (2, '${actor}', 'delete', 'transaction', NULL, 'Removed'),
      (3, 'person', 'create', 'transaction', 1, 'Manual'),
      (4, '${actor}', 'update', 'transaction', NULL, 'Matched');
  `)
  old.close()
  expect(data.getActivityEntry(1).transactions).toBe(0)
  expect(applyRows(actor, 1, [], null).removed).toBe(0)
  expect(data.getTransaction(1)).toMatchObject({
    amount: -5000,
    status: "cleared",
    importedId: null,
  })
})

test("deleting another logged transaction cannot erase a bank hold's creator", () => {
  const old = legacyLedger()
  old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES ('Current', 'checking', 'EUR', 1);
    INSERT INTO transactions (account_id, date, amount, imported_id, status) VALUES
      (1, '${date}', -100, NULL, 'cleared'), (1, '${date}', -5000, 'pend:hold', 'pending');
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (1, 'person', 'create', 'account', 1, 'Current'),
      (2, 'person', 'create', 'transaction', 1, 'Purchase'),
      (3, '${actor}', 'create', 'transaction', 2, 'Hold'),
      (4, 'person', 'create', 'transaction', 3, 'Other purchase'),
      (5, 'person', 'delete', 'transaction', 3, 'Deleted other purchase'),
      (6, 'person', 'update', 'transaction', 1, 'Memo');
  `)
  old.close()
  expect(data.getActivityEntry(3).transactions).toBe(1)
  expect(applyRows(actor, 1, [], null).removed).toBe(1)
  expect(data.getAccount(1).balance).toBe(-100)
})

test.each(["release", "delete"])(
  "a lower leg can replace a higher transaction after %s",
  (action) => {
    const old = legacyLedger()
    old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES
      ('Current', 'checking', 'EUR', 1), ('Other', 'checking', 'EUR', 1);
    INSERT INTO transactions (account_id, date, amount, transfer_id) VALUES
      (1, '${date}', -100, 2), (2, '${date}', 100, 1);
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (1, 'person', 'create', 'account', 1, 'Opening balance'),
      (2, 'person', 'create', 'transaction', 2, 'Old deposit'),
      (3, 'person', '${action === "release" ? "update" : "delete"}', 'transaction', ${action === "release" ? 1 : 2}, 'Removed counterpart'),
      (4, 'person', 'update', 'transaction', 1, 'New mirror');
  `)
    old.close()
    expect(data.getActivityEntry(2).transactions).toBe(0)
    for (const id of [1, 2])
      expect(data.transactionHistory(id).map((line) => line.id)).toEqual(
        action === "release" ? [3, 4] : [4]
      )
  }
)

test("MCP activity only exposes live transaction IDs after legacy reuse", () => {
  const old = legacyLedger()
  old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES ('Current', 'checking', 'EUR', 1);
    INSERT INTO transactions (account_id, date, amount, notes) VALUES (1, '${date}', -500, 'Replacement');
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (1, 'mcp:Test', 'create', 'transaction', 1, 'First'),
      (2, 'person', 'delete', 'transaction', 1, 'Deleted'),
      (3, 'person', 'create', 'transaction', 1, 'Replacement');
  `)
  old.close()
  const activity = (source: string) =>
    getActivity.run({ actor: source }, { actor: () => "mcp:Test" }) as {
      items: Record<string, unknown>[]
    }
  const [detached] = activity("mcp:Test").items
  expect(detached).not.toHaveProperty("entityId")
  expect(detached).toMatchObject({ historicalEntityId: 1, summary: "First" })
  const [live, deletion] = activity("person").items
  expect(live).toMatchObject({ entityId: 1, summary: "Replacement" })
  expect(deletion).not.toHaveProperty("entityId")
  expect(data.listActivity({ actor: "mcp:Test" }).items[0].entityId).toBe(1)
})

test("only demonstrably current lines link to upgraded rows; the full audit survives", () => {
  const old = legacyLedger()
  old.exec(`
    INSERT INTO accounts (name, type, currency, on_budget) VALUES
      ('Current', 'checking', 'EUR', 1), ('Other', 'checking', 'EUR', 1);
    INSERT INTO transactions (account_id, date, amount, imported_id, status, transfer_id) VALUES
      (1, '${date}', -100, 'pend:matched', 'pending', NULL),
      (1, '${date}', -200, NULL, 'cleared', 3), (2, '${date}', 200, NULL, 'cleared', 2),
      (1, '${date}', -300, NULL, 'cleared', NULL);
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary) VALUES
      (1, '${actor}', 'create', 'transaction', 1, 'Old hold'),
      (1, '${actor}', 'create', 'transaction', 3, 'Old deposit'),
      (3, 'person', 'update', 'transaction', 2, 'Old link'),
      (3, 'person', 'update', 'transaction', 3, 'Old link'),
      (5, 'person', 'update', 'transaction', 1, 'Old memo'),
      (6, 'person', 'delete', 'account', 1, 'Cascade'),
      (7, 'person', 'create', 'account', 1, 'New account with opening balance'),
      (8, 'person', 'create', 'transaction', 2, 'Transfer'),
      (9, 'person', 'create', 'transaction', 4, 'Deleted row'),
      (10, 'person', 'delete', 'transaction', 4, 'Removed'),
      (11, 'person', 'create', 'transaction', 4, 'Current row'),
      (12, 'person', 'update', 'transaction', 4, 'Current memo');
    UPDATE changes SET related_id = 3 WHERE id = 3;
    UPDATE changes SET related_id = 2 WHERE id = 4;
  `)
  const audit = old.prepare("SELECT * FROM changes ORDER BY id").all()
  const ledger = old.prepare("SELECT * FROM transactions ORDER BY id").all()
  const balance = old
    .prepare(
      "SELECT sum(amount) AS balance FROM transactions WHERE account_id = 1"
    )
    .get()
  old.close()

  expect(data.getAccount(1)).toMatchObject(balance!)
  expect(
    db().$client.prepare("SELECT * FROM transactions ORDER BY id").all()
  ).toMatchObject(ledger)
  expect(
    db().$client.prepare("SELECT * FROM changes ORDER BY id").all()
  ).toEqual(audit)
  expect(data.transactionHistory(1)).toEqual([])
  expect(data.getActivityEntry(1)).toMatchObject({
    transactions: 0,
    lines: ["Old hold", "Old deposit"],
  })
  for (const change of [1, 3, 5, 9, 10])
    expect(data.listTransactions({ change }).items).toEqual([])
  expect(data.transactionHistory(4).map((line) => line.text)).toEqual([
    "Current row",
    "Current memo",
  ])
  expect(
    data.listTransactions({ change: 11 }).items.map((item) => item.id)
  ).toEqual([4])
  expect(data.getTransaction(2)).toMatchObject({
    transferId: 3,
    transferKept: false,
  })
  expect(data.getTransaction(3).transferId).toBe(2)
  expect(applyRows(actor, 1, [], null).removed).toBe(0)
  expect(data.getTransaction(1)).toMatchObject({
    importedId: "pend:matched",
    status: "pending",
  })
  data.updateTransaction("person", 1, { notes: "After upgrade" })
  closeDatabase()
  expect(data.transactionHistory(1).map((line) => line.text)).toEqual([
    "Memo edited",
  ])
  expect(
    data.getActivityEntry(data.transactionHistory(1)[0].batch).transactions
  ).toBe(1)
  expect(db().$client.prepare("PRAGMA foreign_key_check").all()).toEqual([])
  expect(db().$client.prepare("PRAGMA integrity_check").get()).toEqual({
    integrity_check: "ok",
  })
})

test("an empty ledger with deleted IDs, another writer, rollback and MCP keep exact safe IDs", () => {
  const old = legacyLedger()
  const gone = 2 ** 48 + 123
  old.exec(`
    INSERT INTO changes (batch, actor, action, entity, entity_id, summary)
      VALUES (1, 'person', 'delete', 'transaction', ${gone}, 'Removed');
  `)
  const insert = old.prepare(
    "INSERT INTO transactions(account_id, date, amount) VALUES (?, ?, ?)"
  )
  const accountId = data.createAccount("person", {
    name: "Cash",
    type: "cash",
  }).id
  const row = { accountId, date, amount: -100 }
  const first = data.createTransaction("person", row)
  expect(first.id).toBeGreaterThan(gone + 1)
  data.deleteTransaction("person", first.id)
  const other = insert.run(accountId, date, -200).lastInsertRowid
  expect(other).toBe(first.id + 1)
  old.close()
  const update = (id: number) =>
    updateTransactions.run(
      z
        .object(updateTransactions.input)
        .parse({ updates: [{ id, notes: "MCP edit" }] }),
      { actor: () => "mcp:Test" }
    )
  expect(() => update(first.id)).toThrow(data.NotFound)
  expect(data.getTransaction(Number(other)).notes).toBe("")
  update(Number(other))
  expect(
    data.listTransactions({ transactionId: Number(other) }).items
  ).toMatchObject([{ id: other, notes: "MCP edit" }])
  const second = openDatabase(databasePath())
  try {
    expect(() =>
      data.createTransactions("person", [row, { ...row, amount: 0.1 }])
    ).toThrow(data.InvalidInput)
    const next = second
      .insert(schema.transactions)
      .values(row)
      .returning()
      .get()
    expect(next.id).toBe(Number(other) + 1)
    second.$client.exec(
      `UPDATE sqlite_sequence SET seq = ${Number.MAX_SAFE_INTEGER - 1} WHERE name = 'transactions'`
    )
    const last = data.createTransaction("person", row)
    expect(last.id).toBe(Number.MAX_SAFE_INTEGER)
    update(last.id)
    expect(() => data.createTransaction("person", row)).toThrow()
    expect(data.getTransaction(last.id).notes).toBe("MCP edit")
  } finally {
    second.$client.close()
  }
})

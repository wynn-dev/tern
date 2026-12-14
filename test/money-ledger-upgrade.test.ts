import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { databasePath } from "../money/src/server/config";
import { createTransaction, getSubscriptions } from "../money/src/server/data";
import { closeDatabase, db, schema } from "../money/src/server/db";
import { migrationFiles } from "../money/src/server/db/migrations";
import { syncDueLinks, syncLink } from "../money/src/server/enablebanking/sync";
import { setSecret } from "../money/src/server/secrets";
import { legacyLedger, sha256 } from "./fixtures/money/legacy";

let home: string;
let previous: Record<string, string | undefined>;
beforeEach(() => {
  previous = { FLORIN_HOME: process.env.FLORIN_HOME, FLORIN_ENABLE_BANKING_API: process.env.FLORIN_ENABLE_BANKING_API };
  process.env.FLORIN_HOME = home = mkdtempSync(join(tmpdir(), "ledger-upgrade-"));
  legacyLedger(databasePath());
});

afterEach(() => {
  closeDatabase();
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(home, { recursive: true, force: true });
});

test("the 13 shipped migrations are immutable; append new migrations instead", () => {
  expect(sha256(JSON.stringify(Object.entries(migrationFiles).slice(0, 13))))
    .toBe("529a724f001cd1f460518b57bc9cf88496a8be840146489eaf429d22f4607f60");
});

test("scheduled sync on the historical ledger reconciles holds once and preserves independent rows", async () => {
  const requests: string[] = [];
  const provider = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    requests.push(path);
    if (path === "/accounts/sample/transactions") return Response.json({ transactions: [
      { entry_reference: "hold", transaction_amount: { currency: "EUR", amount: "5" }, credit_debit_indicator: "DBIT", status: "BOOK", booking_date: "2026-09-02" },
      { entry_reference: "new", transaction_amount: { currency: "EUR", amount: "4" }, credit_debit_indicator: "CRDT", status: "BOOK", booking_date: "2026-09-11" },
    ] });
    if (path === "/accounts/sample/balances") return Response.json({ balances: [
      { balance_type: "ITBD", balance_amount: { currency: "EUR", amount: "46" } },
    ] });
    return new Response(null, { status: 404 });
  } });
  process.env.FLORIN_ENABLE_BANKING_API = provider.url.origin;
  try {
    setSecret("enablebanking.appId", "synthetic");
    setSecret("enablebanking.privateKey", generateKeyPairSync("rsa", {
      modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" },
    }).privateKey);
    await syncDueLinks();
    await syncDueLinks();
    expect(db().select().from(schema.ebLinks).get()).toMatchObject({ status: "active", lastError: null });
    expect(requests).toEqual(["/accounts/sample/transactions", "/accounts/sample/balances"]);
    expect(db().select().from(schema.ebAccounts).get()).toMatchObject({ accountId: 1, bankBalance: 4600, lastBookedDate: "2026-09-11" });
    expect(await syncLink(1)).toEqual({ added: 0, updated: 0, matched: 0, removed: 0, error: null });
    expect(db().select().from(schema.transactions).orderBy(schema.transactions.id).all()).toMatchObject([
      { id: 1, amount: 4200, notes: "edited" }, { id: 2, status: "cleared", importedId: "er:hold" },
      { id: 3, notes: "mine", status: "cleared", importedId: null }, { id: 4, status: "pending", legacyHoldOrigin: "unknown" },
      { id: 5, transferId: 6 }, { id: 6, transferId: 5 }, { importedId: "er:new", amount: 400 },
    ]);
  } finally { await provider.stop(true); }
});

test("repair preserves every existing field and history boundary; subsequent edits survive reopening", () => {
  const original = new Database(databasePath());
  original.exec(`INSERT INTO transactions(account_id,date,amount,notes) VALUES (2,'2026-09-10',200,'later edit');
    INSERT INTO changes(actor,action,entity,entity_id,summary) VALUES ('person','create','transaction',last_insert_rowid(),'Added')`);
  const tables = ["transactions", "changes", "subscriptions", "accounts", "eb_links", "eb_accounts", "settings", "mcp_tokens", "__drizzle_migrations", "sqlite_sequence"];
  const before = tables.map(table => original.query(`SELECT * FROM ${table}`).all());
  original.close();
  const sql = db().$client;
  expect(getSubscriptions().subscriptions).toMatchObject([{ name: "Music", amount: 500 }]);
  for (const [index, table] of tables.entries()) expect(sql.prepare(`SELECT * FROM ${table}`).all()).toMatchObject(before[index]);
  expect(db().select().from(schema.transactions).orderBy(schema.transactions.id).all().map(row => row.legacyHoldOrigin))
    .toEqual([null, "bank", "manual", "unknown", null, null, null]);
  const manual = createTransaction("person", { accountId: 1, date: "2026-09-12", amount: -300 });
  expect(manual.id).toBe(281474976710664);
  sql.exec(`UPDATE subscriptions SET settled_through='2026-10-01';
    UPDATE transactions SET legacy_hold_origin=NULL, status_before_match='cleared', pending_bank_date='2026-09-05', pending_bank_amount=-510 WHERE id=2`);
  const edited = sql.prepare("SELECT * FROM transactions").all();
  closeDatabase();
  expect(db().$client.prepare("SELECT * FROM transactions").all()).toEqual(edited);
  expect(db().select().from(schema.subscriptions).get()?.settledThrough).toBe("2026-10-01");
});

test("interruption after adding the columns rolls everything back; opening again repairs once", () => {
  const exec = DatabaseSync.prototype.exec;
  const interrupted = spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (this: DatabaseSync, sql: string) {
    exec.call(this, sql);
    if (sql.includes("ADD pending_bank_amount")) throw new Error("synthetic interruption");
  });
  try { expect(db).toThrow("synthetic interruption"); } finally { interrupted.mockRestore(); }
  const original = new Database(databasePath(), { readonly: true });
  expect(original.query("SELECT * FROM transactions").get()).not.toHaveProperty("legacy_hold_origin");
  expect(original.query("SELECT * FROM subscriptions").get()).not.toHaveProperty("settled_through");
  original.close();
  expect(db().select().from(schema.transactions).all()).toHaveLength(6);
});

test.each([
  "UPDATE __drizzle_migrations SET hash='unrecognized' WHERE id=13",
  "ALTER TABLE transactions ADD pending_bank_date text",
  "DROP INDEX transactions_account_imported",
])("unsupported history or schema is refused without repair: %s", change => {
  const ledger = new Database(databasePath());
  ledger.exec(change);
  ledger.close();
  expect(db).toThrow("Unsupported Money ledger");
  const untouched = new Database(databasePath(), { readonly: true });
  expect(untouched.query("SELECT * FROM subscriptions").get()).not.toHaveProperty("settled_through");
  expect(untouched.query("SELECT * FROM transactions").get()).not.toHaveProperty("legacy_hold_origin");
  untouched.close();
});

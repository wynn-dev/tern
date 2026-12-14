import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  acquireMoney, acquireMoneyClient, adoptMoney, initMoney, moneyStatus, rollbackMoney,
} from "../src/server/money-adoption";
import { writeLedger } from "./fixtures/money/process";
import { legacyLedger } from "./fixtures/money/legacy";

const keys = ["HOME", "XDG_CONFIG_HOME", "TERN_HOME", "FLORIN_HOME", "FLORIN_PORT", "PATH"];
let previous: Record<string, string | undefined>;
let sandbox: string, tern: string, original: string, journal: string;
const config = (home: string) => join(home, "config.json");
const ledger = (home: string) => join(home, "florin.db");
const clients = (home: string) => join(home, "tern/links.db");
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const backup = () => join(tern, `money-backup-${json(journal).id}`);

beforeEach(() => {
  previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  sandbox = mkdtempSync(join(tmpdir(), "money-"));
  process.env.HOME = sandbox;
  process.env.XDG_CONFIG_HOME = join(sandbox, ".config");
  process.env.PATH = sandbox;
  process.env.TERN_HOME = tern = join(sandbox, "tern");
  original = join(sandbox, ".florin");
  journal = join(tern, "money-adoption.json");
  delete process.env.FLORIN_HOME;
  delete process.env.FLORIN_PORT;
});

afterEach(() => {
  for (const key of keys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
  rmSync(sandbox, { recursive: true, force: true });
});

function fixture(home = original, historical = false) {
  mkdirSync(join(home, "tern"), { recursive: true, mode: 0o700 });
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = listener.port;
  listener.stop(true);
  const data = { host: "127.0.0.1", port, sessionSecret: "mock", secrets: { bank: { value: "synthetic" } } };
  writeFileSync(config(home), JSON.stringify(data), { mode: 0o600 });
  if (historical) legacyLedger(ledger(home));
  else {
    writeLedger(sandbox, home, `
      INSERT INTO accounts(id,name,type,currency,on_budget) VALUES (1,'Current','checking','EUR',1);
      INSERT INTO transactions(account_id,date,amount) VALUES (1,'2026-09-01',4200);
      INSERT INTO mcp_tokens(name,token_hash) VALUES ('Assistant','synthetic');
      INSERT INTO settings VALUES ('publicUrl','https://money.invalid');
    `);
    const seeded = new Database(ledger(home));
    try { expect(seeded.query("PRAGMA wal_checkpoint(TRUNCATE)").get()).toMatchObject({ busy: 0 }); }
    finally { seeded.close(); }
  }
  const links = new Database(clients(home));
  links.exec("CREATE TABLE links(client TEXT, state TEXT, grant TEXT); INSERT INTO links VALUES ('device','linked','ledger')");
  links.close();
  return data;
}

function first(home: string, table: string) {
  const database = new Database(table === "links" ? clients(home) : ledger(home), { readonly: true });
  try { return database.query(`SELECT * FROM ${table}`).get(); } finally { database.close(); }
}

test("clean first boot, crash before ready, and no silent replacement when the ledger goes missing", () => {
  expect(moneyStatus()).toContain("init");
  expect(existsSync(tern)).toBeFalse();
  expect(() => acquireMoney(false)).toThrow("init");
  const fresh = acquireMoney(true);
  fresh.close();
  const retry = acquireMoney();
  expect(retry.home).toBe(fresh.home);
  fixture(retry.home);
  retry.ready();
  retry.close();
  unlinkSync(ledger(retry.home));
  expect(() => acquireMoney(true)).toThrow("Missing");
  expect(existsSync(original)).toBeFalse();
});

test("existing Tern requires explicit init or adoption; custom home typo never initializes", () => {
  process.env.FLORIN_HOME = join(sandbox, "missing");
  expect(() => acquireMoney(true)).toThrow("Florin");
  expect(initMoney).toThrow("Florin");
  delete process.env.FLORIN_HOME;
  const local = new Database(join(tern, "tern.db"));
  local.exec("CREATE TABLE money_clients(context TEXT); INSERT INTO money_clients VALUES('approved')");
  expect(initMoney).toThrow("Existing Money clients");
  local.run("UPDATE money_clients SET context=NULL");
  local.close();
  expect(initMoney()).toContain("Restart");
  acquireMoney().close();
});

test("old daemon or CLI using the socket, port or WAL blocks adoption, including an idle WAL connection", async () => {
  const { port } = fixture();
  expect(() => acquireMoney(true)).toThrow("Florin");
  const socket = Bun.listen({ unix: join(original, "tern/service.sock"), socket: { data() {}, open(client) { client.end(); } } });
  try { await expect(adoptMoney()).rejects.toThrow("running"); } finally { socket.stop(true); }
  const http = Bun.listen({ hostname: "127.0.0.1", port, socket: { data() {}, open(client) { client.end(); } } });
  try { await expect(adoptMoney()).rejects.toThrow("running"); } finally { http.stop(true); }
  const idle = new Database(ledger(original));
  idle.query("SELECT * FROM transactions").all();
  try { await expect(adoptMoney()).rejects.toThrow("unavailable"); } finally { idle.close(); }
  expect(existsSync(journal)).toBeFalse();
  expect(lstatSync(ledger(original)).isFile()).toBeTrue();
});

test("unrecognized schema and symlinked state fail before taking ownership", async () => {
  fixture();
  const old = new Database(ledger(original));
  old.run("DROP TABLE __drizzle_migrations");
  old.close();
  await expect(adoptMoney()).rejects.toThrow("0.5.7");
  const outside = join(sandbox, "elsewhere");
  renameSync(config(original), outside);
  symlinkSync(outside, config(original));
  await expect(adoptMoney()).rejects.toThrow("unsafe");
  expect(existsSync(journal)).toBeFalse();
  expect(readdirSync(tern).some(name => name.startsWith("money-backup"))).toBeFalse();
});

test("adopt snapshots the original schema; rollback accepts both unstarted and repaired ledgers", async () => {
  fixture(original, true);
  await adoptMoney();
  rollbackMoney();
  expect(first(original, "transactions")).not.toHaveProperty("pending_bank_date");
  await adoptMoney();
  const lease = acquireMoney();
  try {
    writeLedger(sandbox, lease.home, "UPDATE transactions SET notes='after upgrade' WHERE id=1");
  } finally { lease.close(); }
  rollbackMoney();
  expect(first(original, "transactions")).toMatchObject({ notes: "after upgrade", pending_bank_date: null });
  expect(first(backup(), "transactions")).not.toHaveProperty("pending_bank_date");
  expect(first(original, "links")).toEqual(first(backup(), "links"));
  await adoptMoney();
});

test("adoption refuses a partial repair even with recognized historical hashes", async () => {
  fixture(original, true);
  const database = new Database(ledger(original));
  database.exec("ALTER TABLE subscriptions ADD settled_through text");
  database.close();
  await expect(adoptMoney()).rejects.toThrow("0.5.7");
  expect(existsSync(journal)).toBeFalse();
  expect(first(original, "transactions")).not.toHaveProperty("pending_bank_date");
});

test("refuse Florin cleanup trees through either alias before opening the ledger", async () => {
  const share = join(sandbox, ".local/share/florin");
  const releases = join(sandbox, "releases");
  const alias = join(sandbox, "alias");
  const home = join(releases, "0.5.7/data");
  fixture(home);
  mkdirSync(join(sandbox, ".local/share"), { recursive: true });
  symlinkSync(releases, share);
  symlinkSync(join(releases, "0.5.7"), alias);
  const before = lstatSync(ledger(home));
  for (const path of [join(alias, "data"), home, join(share, "0.5.7/data")]) {
    process.env.FLORIN_HOME = path;
    await expect(adoptMoney()).rejects.toThrow("cleanup");
  }
  unlinkSync(share);
  mkdirSync(join(sandbox, ".local/bin"));
  mkdirSync(join(releases, "0.5.7/bin"));
  writeFileSync(join(releases, "0.5.7/bin/florin"), "");
  writeFileSync(join(releases, "0.5.7/VERSION"), "0.5.7");
  symlinkSync("0.5.7", join(releases, "current"));
  symlinkSync(join(releases, "current/bin/florin"), join(sandbox, ".local/bin/florin"));
  process.env.FLORIN_HOME = home;
  await expect(adoptMoney()).rejects.toThrow("cleanup");
  expect(lstatSync(ledger(home)).ino).toBe(before.ino);
  expect(lstatSync(ledger(home)).mtimeMs).toBe(before.mtimeMs);
  expect(readdirSync(home).sort()).toEqual(["config.json", "florin.db", "tern"]);
  expect(existsSync(journal)).toBeFalse();
  expect(readdirSync(tern).some(name => name.startsWith("money-backup"))).toBeFalse();
  process.env.FLORIN_HOME = join(sandbox, ".local/share/florin-data");
  fixture(process.env.FLORIN_HOME);
  await adoptMoney();
  expect(moneyStatus()).toContain("Do not delete");
});

test("generated service settings require an offline service and matching home; persist the port", async () => {
  process.env.FLORIN_HOME = original = join(sandbox, "custom home");
  const { port } = fixture();
  const mac = process.platform === "darwin";
  const manager = join(sandbox, mac ? "launchctl" : "systemctl");
  const folder = join(sandbox, mac ? "Library/LaunchAgents" : ".config/systemd/user");
  mkdirSync(folder, { recursive: true });
  const unit = join(folder, mac ? "io.github.wynn-dev.florin.plist" : "florin.service");
  writeFileSync(unit, mac ? `<key>FLORIN_HOME</key><string>${original}</string><key>FLORIN_PORT</key><string>${port}</string>`
    : `Environment="FLORIN_HOME=${original}"\nEnvironment="FLORIN_PORT=${port}"\n`);
  delete process.env.FLORIN_HOME;
  expect(() => acquireMoney(true)).toThrow("Florin");
  process.env.FLORIN_HOME = original;
  writeFileSync(manager, "#!/bin/sh\necho ActiveState=active\n", { mode: 0o700 });
  await expect(adoptMoney()).rejects.toThrow("disable");
  writeFileSync(manager, mac ? "#!/bin/sh\necho 'Could not find service' >&2\nexit 113\n"
    : "#!/bin/sh\necho ActiveState=inactive\necho UnitFileState=disabled\n");
  await adoptMoney();
  delete process.env.FLORIN_HOME;
  const lease = acquireMoney();
  expect(process.env.FLORIN_PORT).toBe(`${port}`);
  expect(lease.home.startsWith(original)).toBeTrue();
  lease.close();
});

test("one runtime, live approval CLI, intact backup, fenced legacy restart, rollback returns current edits and revokes", async () => {
  const settings = fixture();
  const source = join(sandbox, "wal-source.db");
  renameSync(ledger(original), source);
  const writer = new Database(source);
  writer.run("UPDATE transactions SET amount=7700");
  for (const suffix of ["", "-wal"]) copyFileSync(source + suffix, ledger(original) + suffix);
  writer.close();
  expect(lstatSync(ledger(original) + "-wal").size).toBeGreaterThan(0);
  const result = await adoptMoney();
  expect(await adoptMoney()).toBe(result);
  const copy = backup();
  expect(lstatSync(copy).mode & 0o777).toBe(0o700);
  expect(existsSync(join(copy, "COMPLETE"))).toBeTrue();
  expect(() => readFileSync(config(original))).toThrow();
  expect(() => new Database(ledger(original))).toThrow();
  expect(() => new Database(clients(original))).toThrow();
  const lease = acquireMoney();
  const cli = acquireMoneyClient();
  expect(lease.home).toBe(cli.home);
  expect(() => acquireMoney()).toThrow("in use");
  expect(rollbackMoney).toThrow("in use");
  const home = lease.home;
  expect(json(config(home))).toEqual(settings);
  for (const table of ["transactions", "settings", "mcp_tokens", "links"]) expect(first(home, table)).toEqual(first(copy, table));
  const database = new Database(ledger(home));
  database.run("UPDATE transactions SET amount=1234");
  database.run("DELETE FROM mcp_tokens");
  database.close();
  const links = new Database(clients(home));
  links.run("UPDATE links SET state='revoked', grant=NULL");
  links.close();
  writeFileSync(config(home), JSON.stringify({ ...settings, secrets: {} }));
  lease.close();
  expect(rollbackMoney).toThrow("in use");
  cli.close();
  const restored = rollbackMoney();
  expect(rollbackMoney()).toBe(restored);
  expect(() => acquireMoney(true)).toThrow("Returned");
  expect(first(original, "transactions")).toMatchObject({ amount: 1234 });
  expect(first(original, "mcp_tokens")).toBeNull();
  expect(first(original, "links")).toMatchObject({ state: "revoked", grant: null });
  expect(json(config(original)).secrets).toEqual({});
  expect(first(copy, "transactions")).toMatchObject({ amount: 7700 });
  expect(first(copy, "links")).toMatchObject({ state: "linked" });
  expect(json(config(copy))).toEqual(settings);
  await adoptMoney();
  expect(backup()).not.toBe(copy);
});

test("resume either side of an interrupted file switch with no duplicate ledger", async () => {
  fixture();
  await adoptMoney();
  const lease = acquireMoney();
  const home = lease.home;
  lease.close();
  const state = json(journal);
  writeFileSync(journal, JSON.stringify({ ...state, phase: "adopting" }));
  renameSync(clients(home), clients(original));
  unlinkSync(ledger(original));
  linkSync(ledger(home), ledger(original));
  expect(() => acquireMoney()).toThrow("repeat");
  await adoptMoney();
  expect(lstatSync(ledger(home)).nlink).toBe(1);
  expect(first(home, "transactions")).toMatchObject({ amount: 4200 });
  writeFileSync(journal, JSON.stringify({ ...state, phase: "releasing" }));
  renameSync(clients(home), clients(original));
  expect(() => acquireMoney()).toThrow("repeat");
  rollbackMoney();
  expect(first(original, "links")).toMatchObject({ state: "linked" });
  expect(first(original, "transactions")).toMatchObject({ amount: 4200 });
});

test("no prior approvals needs no links database; a changed guard is never overwritten", async () => {
  fixture();
  rmSync(join(original, "tern"), { recursive: true });
  await adoptMoney();
  const owner = acquireMoney();
  owner.close();
  expect(() => new Database(clients(original))).toThrow();
  unlinkSync(config(original));
  writeFileSync(config(original), "unrelated");
  expect(rollbackMoney).toThrow("conflict");
  expect(readFileSync(config(original), "utf8")).toBe("unrelated");
  expect(first(owner.home, "transactions")).toMatchObject({ amount: 4200 });
  unlinkSync(config(original));
  symlinkSync(owner.home, config(original));
  rollbackMoney();
  expect(existsSync(clients(original))).toBeFalse();
});

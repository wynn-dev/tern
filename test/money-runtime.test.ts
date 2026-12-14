import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, saveConfig } from "../money/src/server/config";
import { createAccount, createTransaction, deleteTransaction, getSettings, getTransaction, updateSettings } from "../money/src/server/data";
import { closeDatabase, db } from "../money/src/server/db";
import { Links } from "../money/src/server/tern/links";
import { createApp } from "../src/server/app";
import { getDb, openDb } from "../src/server/db";
import { newCode, pair, resetPairing } from "../src/server/devices";
import { acquireMoney } from "../src/server/money-adoption";
import { openMoney } from "../src/server/money-engine";

const keys = ["HOME", "XDG_CONFIG_HOME", "TERN_HOME", "FLORIN_HOME", "FLORIN_PORT"];
let previous: Record<string, string | undefined>;
let root: string, original: string, tern: string;
let close: (() => void) | undefined;
const app = createApp({ demo: false });
const entry = { accountId: 1, date: "2026-02-14", payeeName: "Planning workshop", amount: -4250 };

function cli(...args: string[]) {
  Bun.gc(true);
  const child = Bun.spawnSync([process.execPath, "src/cli/main.ts", ...args], {
    env: { HOME: root, TERN_HOME: tern, FLORIN_HOME: original, XDG_CONFIG_HOME: join(root, "config"), PATH: root },
  });
  if (child.exitCode) throw new Error(child.stderr.toString());
  return child.stdout.toString().trim();
}

function start() {
  const lease = acquireMoney();
  process.env.FLORIN_HOME = lease.home;
  const stop = openMoney("<title>Money</title>");
  lease.ready();
  close = () => {
    stop();
    lease.close();
    process.env.FLORIN_HOME = original;
    close = undefined;
  };
}

beforeEach(() => {
  previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  root = mkdtempSync(join(tmpdir(), "tern-integrated-"));
  process.env.HOME = root;
  process.env.XDG_CONFIG_HOME = join(root, "config");
  process.env.TERN_HOME = tern = join(root, "tern");
  process.env.FLORIN_HOME = original = join(root, "legacy");
  delete process.env.FLORIN_PORT;
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  saveConfig({ ...loadConfig(), port: probe.port });
  probe.stop(true);
  updateSettings("person", { timeZone: "Europe/Lisbon", publicUrl: "https://finance.example.test" });
  createAccount("person", { name: "Current", type: "checking" });
  createTransaction("person", entry);
  closeDatabase();
  resetPairing();
  openDb();
});

afterEach(() => {
  close?.();
  getDb().close();
  closeDatabase();
  for (const key of keys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
  rmSync(root, { recursive: true, force: true });
});

function device() {
  const { token, deviceId } = pair(newCode().code, "Phone", "127.0.0.1");
  const call = (path: string, body?: unknown) => app.request(`http://localhost/api/${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, host: "localhost", "x-tern": "1", "content-type": "application/json" },
    body: body && JSON.stringify(body),
  }, { requestIP: () => ({ address: "127.0.0.1" }) });
  const status = async () => (await call("money/status")).json();
  const run = (context: string, method: string, path: string, body?: unknown) => call("money/operation", { context, method, path, body });
  return { deviceId, call, status, run };
}

test("an adopted grant keeps its scope; owner-only imports, settings, exports and revocation survive a real CLI rollback", async () => {
  const { deviceId, call, run, status } = device();
  const client = "a".repeat(43);
  getDb().query("INSERT INTO money_clients VALUES(?,?,?,?)").run(client, `device:${deviceId}`, "old", Date.now());
  const links = new Links();
  const code = links.locked(() => links.status(client)).code!;
  expect(links.owner("approve", code, "Phone")).toBe("linked");
  links.close();
  expect(cli("money", "adopt")).toContain("Do not delete");
  expect(statSync(join(tern, "money-lock.db")).mode & 0o777).toBe(0o600);
  start();
  expect(() => cli("money", "rollback")).toThrow("in use");
  expect(() => cli("uninstall", "--purge")).toThrow("Refusing");
  expect(cli("money", "list")).toContain(`${code} linked ledger Phone`);
  const access = await status();
  expect(access).toMatchObject({ state: "linked", role: "ledger", code });
  const ledger = access.context;
  expect((await run("old", "GET", "/settings")).status).toBe(403);
  expect(await (await run(ledger, "GET", "/settings")).json()).toEqual({ currency: "EUR", locale: "", timeZone: "Europe/Lisbon" });
  for (const [method, path] of [["GET", "/mcp-tokens"], ["PATCH", "/settings"], ["POST", "/rules"], ["POST", "/accounts/1/import"],
    ["GET", "/connections/enable-banking"], ["PUT", "/connections/ibkr"], ["POST", "/jobs/snaptrade/run"]]) {
    expect((await run(ledger, method, path)).status).toBe(403);
  }
  expect((await call("money/export", { kind: "database", context: ledger })).status).toBe(403);
  const group = await (await call("search", { q: "workshop", scopes: ["money", "mail", "calendar"], context: ledger })).json();
  expect(group).toMatchObject({ mail: [], calendar: [], money: { items: [{ id: 1, title: entry.payeeName, amount: -4250 }] } });
  expect((await run(ledger, "PATCH", "/transactions/1", { amount: -4300 })).status).toBe(200);
  expect(cli("money", "owner", code)).toBe("linked");
  expect((await run(ledger, "GET", "/mcp-tokens")).status).toBe(403);
  const { context, role } = await status();
  expect(role).toBe("owner");
  expect(context).not.toBe(ledger);
  expect(await (await run(context, "GET", "/settings")).json()).toMatchObject({ publicUrl: "https://finance.example.test" });
  expect(await (await run(context, "PATCH", "/settings", { timeZone: "Europe/Helsinki" })).json())
    .toMatchObject({ effectiveTimeZone: "Europe/Helsinki" });
  expect(await (await run(context, "GET", "/setup")).json()).toMatchObject({ accounts: 1, needsSetup: false });
  const csv = "Date,Amount,Payee\n2026-02-15,-2.30,Cafe";
  const { mapping } = await (await run(context, "POST", "/accounts/1/import-preview", { csv })).json();
  const upload = async () => (await run(context, "POST", "/accounts/1/import", { csv, mapping })).json();
  expect(await upload()).toMatchObject({ added: 1, skipped: 0 });
  expect(await upload()).toMatchObject({ added: 0, skipped: 1 });
  const exported = await call("money/export", { kind: "database", context });
  expect(exported.headers.get("cache-control")).toContain("no-store");
  const snapshot = Database.deserialize(new Uint8Array(await exported.arrayBuffer()));
  expect(snapshot.query("PRAGMA quick_check").get()).toEqual({ quick_check: "ok" });
  expect(snapshot.query("SELECT amount FROM transactions ORDER BY id").all()).toEqual([{ amount: -4300 }, { amount: -230 }]);
  snapshot.close();
  expect(await (await call("money/export", { kind: "transactions", context })).text()).toContain("Cafe");
  close!();
  start();
  expect((await status()).role).toBe("owner");
  expect(cli("money", "revoke", code)).toBe("revoked");
  expect((await status()).state).toBe("revoked");
  close!();
  cli("money", "rollback");
  expect(getTransaction(1).amount).toBe(-4300);
  expect(getSettings().timeZone).toBe("Europe/Helsinki");
  const restored = new Links();
  expect(restored.owner("list")).not.toContain("linked owner");
  restored.close();
  const name = readdirSync(tern).find(item => item.startsWith("money-backup-"))!;
  const backup = new Database(join(tern, name, "florin.db"), { readonly: true });
  expect(backup.query("SELECT amount FROM transactions").all()).toEqual([{ amount: -4250 }]);
  backup.close();
});

test("a remaining backup blocks purge and fresh initialization even if the adoption record is lost", () => {
  cli("money", "adopt");
  renameSync(join(tern, "money-adoption.json"), join(root, "record"));
  delete process.env.FLORIN_HOME;
  expect(() => acquireMoney(true)).toThrow("ownership conflict");
  expect(() => cli("uninstall", "--purge")).toThrow("Refusing");
  expect(readdirSync(tern).some(name => name.startsWith("money-backup-"))).toBe(true);
});

test("list labels fresh and replacement codes pending, without reauthorizing a revoked client", async () => {
  cli("money", "adopt");
  start();
  const { status, run } = device();
  const { code } = await status();
  expect(cli("money", "list")).toBe(`${code} pending`);
  cli("money", "owner", code, "Phone");
  const { context } = await status();
  cli("money", "revoke", code);
  expect(cli("money", "list")).not.toContain(code);
  const replacement = await status();
  expect(replacement.state).toBe("revoked");
  expect(replacement.code).not.toBe(code);
  expect(cli("money", "list")).toBe(`${replacement.code} pending`);
  expect((await run(context, "GET", "/settings")).status).toBe(403);
  expect(() => cli("money", "approve", code)).toThrow("Unknown");
  cli("money", "approve", replacement.code);
  expect((await status()).role).toBe("ledger");
});

test("a reused transaction id invalidates the old Find view before a write", async () => {
  cli("money", "adopt");
  start();
  const { status, run } = device();
  cli("money", "approve", (await status()).code);
  const { context } = await status();
  deleteTransaction("person", 1);
  db().$client.prepare("INSERT INTO transactions(id, account_id, date, amount) VALUES(1, 1, ?, ?)").run(entry.date, entry.amount);
  expect((await run(context, "PATCH", "/transactions/1", { amount: 0 })).status).toBe(403);
  expect(getTransaction(1).amount).toBe(entry.amount);
  expect((await status()).context).not.toBe(context);
  expect(db().$client.prepare("PRAGMA integrity_check").get()).toMatchObject({ integrity_check: "ok" });
});

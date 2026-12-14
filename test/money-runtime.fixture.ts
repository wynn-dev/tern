import { expect } from "bun:test";
import { Database } from "bun:sqlite";
import { statSync } from "node:fs";
import { join } from "node:path";
import { createAccount, createTransaction, updateSettings } from "../money/src/server/data";
import { closeDatabase } from "../money/src/server/db";
import { Links } from "../money/src/server/tern/links";
import { createApp } from "../src/server/app";
import { getDb, openDb } from "../src/server/db";
import { newCode, pair, resetPairing } from "../src/server/devices";
import { acquireMoney } from "../src/server/money-adoption";
import { openMoney } from "../src/server/money-engine";
import { moneyProcess } from "./fixtures/money/process";

const app = createApp({ demo: false });
export const entry = { accountId: 1, date: "2026-02-14", payeeName: "Planning workshop", amount: -4250 };

export function seed() {
  updateSettings("person", { timeZone: "Europe/Lisbon", publicUrl: "https://finance.example.test" });
  createAccount("person", { name: "Current", type: "checking" });
  createTransaction("person", entry);
  closeDatabase();
}

export function cli(...args: string[]) {
  const root = process.env.HOME!;
  return moneyProcess(root, join(root, "legacy"), "src/cli/main.ts", ...args);
}

export function start() {
  const original = process.env.FLORIN_HOME!;
  const lease = acquireMoney();
  process.env.FLORIN_HOME = lease.home;
  const stop = openMoney("<title>Money</title>");
  lease.ready();
  return () => {
    stop();
    lease.close();
    process.env.FLORIN_HOME = original;
  };
}

export function device() {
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

export async function exerciseGrant() {
  const tern = process.env.TERN_HOME!;
  resetPairing();
  openDb();
  const { deviceId, call, run, status } = device();
  const client = "a".repeat(43);
  getDb().query("INSERT INTO money_clients VALUES(?,?,?,?)").run(client, `device:${deviceId}`, "old", Date.now());
  const links = new Links();
  const code = links.locked(() => links.status(client)).code!;
  expect(links.owner("approve", code, "Phone")).toBe("linked");
  links.close();
  expect(cli("money", "adopt")).toContain("Do not delete");
  expect(statSync(join(tern, "money-lock.db")).mode & 0o777).toBe(0o600);
  let close = start();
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
  close();
  close = start();
  expect((await status()).role).toBe("owner");
  expect(cli("money", "revoke", code)).toBe("revoked");
  expect((await status()).state).toBe("revoked");
  close();
  getDb().close();
}

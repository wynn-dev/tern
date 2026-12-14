import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, saveConfig } from "../money/src/server/config";
import { deleteTransaction, getSettings, getTransaction } from "../money/src/server/data";
import { closeDatabase, db } from "../money/src/server/db";
import { Links } from "../money/src/server/tern/links";
import { getDb, openDb } from "../src/server/db";
import { resetPairing } from "../src/server/devices";
import { acquireMoney } from "../src/server/money-adoption";
import { cli, device, entry, start } from "./money-runtime.fixture";
import { moneyProcess } from "./fixtures/money/process";

const keys = ["HOME", "XDG_CONFIG_HOME", "TERN_HOME", "FLORIN_HOME", "FLORIN_PORT"];
let previous: Record<string, string | undefined>;
let root: string, original: string, tern: string;
let close: (() => void) | undefined;

function runPhase(phase: "seed" | "exerciseGrant") {
  moneyProcess(root, original, "-e", `import { ${phase} } from "./test/money-runtime.fixture"; await ${phase}();`);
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
  runPhase("seed");
  resetPairing();
  openDb();
});

afterEach(() => {
  close?.();
  close = undefined;
  getDb().close();
  closeDatabase();
  for (const key of keys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
  rmSync(root, { recursive: true, force: true });
});

test("an adopted grant keeps its scope; owner-only imports, settings, exports and revocation survive a real CLI rollback", async () => {
  runPhase("exerciseGrant");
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
  close = start();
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
  close = start();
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

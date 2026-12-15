import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, saveConfig } from "../money/src/server/config";
import { deleteTransaction, getSettings, getTransaction } from "../money/src/server/data";
import { closeDatabase, db } from "../money/src/server/db";
import { Links } from "../money/src/server/tern/links";
import { createApp } from "../src/server/app";
import { defaults, saveConfig as saveTern } from "../src/server/config";
import { randomId } from "../src/server/crypto";
import { createSession, getDb, openDb } from "../src/server/db";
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

const app = createApp({ demo: false });
type Headers = Record<string, string>;
const request = (path: string, headers: Headers = {}, body?: object, method = body ? "POST" : "GET") =>
  app.request(`http://${headers.host ?? "localhost"}/api/${path}`, {
    method, headers: { host: "localhost", "x-tern": "1", "content-type": "application/json", ...headers },
    body: body && JSON.stringify(body),
  }, { requestIP: () => ({ address: "127.0.0.1" }) });

test("only the selected phone opens Money; old pairings, explicit limits, unlink and unpair survive", async () => {
  cli("money", "adopt");
  close = start();
  const first = device(), other = device();
  const allow = `devices/${first.deviceId}/money`;
  expect(await first.status()).toMatchObject({ state: "unlinked", phone: { name: "Phone" } });
  expect((await first.call(allow, {})).status).toBe(403);
  expect((await request(allow, { origin: "https://elsewhere.test" }, {})).status).toBe(403);
  expect((await request(allow, { "x-tern": "" }, {})).status).toBe(403);
  expect((await request(allow, {}, {})).status).toBe(200);
  const grant = await first.status();
  expect(grant.role).toBe("ledger");
  expect((await other.status()).state).toBe("unlinked");
  expect((await first.run(grant.context, "GET", "/mcp-tokens")).status).toBe(403);
  expect((await first.run(grant.context, "GET", "/settings")).status).toBe(200);
  await request(allow, {}, { role: "owner" });
  expect(await first.status()).toEqual(grant);
  cli("money", "revoke", grant.code);
  expect((await first.status()).state).toBe("revoked");
  close();
  close = start();
  expect((await first.status()).state).not.toBe("linked");
  expect((await first.run(grant.context, "GET", "/settings")).status).toBe(403);
  await request(allow, {}, {});
  const approved = await first.status();
  expect(approved.role).toBe("ledger");
  await first.call("money/unlink", { context: approved.context });
  expect((await first.status()).state).toBe("unlinked");
  cli("money", "owner", (await first.status()).code);
  await request(allow, {}, {});
  expect((await first.status()).role).toBe("owner");
  expect((await first.call(`devices/${other.deviceId}/money`, {})).status).toBe(403);
  expect((await request(`devices/${first.deviceId}`, {}, undefined, "DELETE")).status).toBe(200);
  expect((await request(allow, {}, {})).status).toBe(404);
  expect((await first.call("money/status")).status).toBe(401);
});

test("a remote Money owner can pair once over HTTPS after restart; neither a proxy nor a phone can opt itself in", async () => {
  cli("money", "adopt");
  close = start();
  const password = randomId();
  const host = "desktop.example.ts.net:7421", origin = `https://${host}`;
  saveTern({ ...defaults, passwordHash: await Bun.password.hash(password, { algorithm: "bcrypt", cost: 4 }), publicUrl: origin });
  const proxy = { host, "x-forwarded-proto": "https", "x-forwarded-for": "100.100.1.2" };
  const login = await request("login", proxy, { password });
  const browser = { ...proxy, origin, cookie: login.headers.get("set-cookie")!.split(";")[0] };
  const issue = () => request("devices/pair", browser, { money: true });
  const list = async () => (await request("devices", browser)).json();
  const pair = (code: string, headers: Headers = proxy) => request("pair", headers, { code, name: "Phone", money: true });
  const auth = (token: string) => ({ ...proxy, authorization: `Bearer ${token}` });
  const status = async (headers: Headers) => (await request("money/status", headers)).json();
  const old = await (await request("devices/pair", browser, undefined, "POST")).json();
  const legacy = await (await pair(old.code)).json();
  expect((await status(auth(legacy.token))).state).toBe("unlinked");
  const allow = `devices/${legacy.deviceId}/money`;
  expect((await list()).canAllowMoney).toBe(false);
  expect((await issue()).status).toBe(403);
  expect((await request(allow, browser, {})).status).toBe(403);
  const { code } = await status(browser);
  cli("money", "approve", code);
  expect((await issue()).status).toBe(403);
  expect((await request(allow, browser, {})).status).toBe(403);
  cli("money", "owner", code);
  expect((await status(browser)).role).toBe("owner");
  close();
  close = start();
  expect((await list()).canAllowMoney).toBe(true);
  expect((await request("devices/pair", browser, { money: true, includeSettings: true })).status).toBe(403);
  expect((await request(allow, browser, { includeSettings: true })).status).toBe(403);
  expect((await request(allow, browser, {})).status).toBe(200);
  expect((await status(auth(legacy.token))).role).toBe("ledger");
  const offer = await (await issue()).json();
  expect(offer.urls).toEqual([origin]);
  expect(offer.money).toBe(true);
  expect((await pair(offer.code, { ...proxy, "x-forwarded-proto": "http" })).status).toBe(403);
  const personal = await (await pair(offer.code)).json();
  const phone = auth(personal.token);
  expect((await status(phone)).role).toBe("ledger");
  expect((await pair(offer.code)).status).toBe(401);
  expect((await list()).devices.every((device: { money: boolean }) => device.money)).toBe(true);
  await request("logout", phone, {});
  expect((await status(phone)).state).toBe("unlinked");
  const stale = await (await issue()).json();
  cli("money", "revoke", code);
  expect((await pair(stale.code)).status).toBe(403);
  expect((await list()).devices).toHaveLength(2);
  expect((await issue()).status).toBe(403);
});

test("personal sign-in replaces old sessions and covers settings on protected HTTPS, even across a Money outage", async () => {
  cli("money", "adopt");
  expect(() => cli("config", "personal", "true")).toThrow("password");
  const password = randomId();
  const host = "headless.example.ts.net:7421", origin = `https://${host}`;
  saveTern({ ...defaults, passwordHash: await Bun.password.hash(password, { algorithm: "bcrypt", cost: 4 }), publicUrl: origin });
  const proxy = { host, origin, "x-forwarded-proto": "https", "x-forwarded-for": "100.100.1.2" };
  const login = async (headers: Headers = proxy) => {
    const response = await request("login", headers, { password });
    expect(response.status).toBe(200);
    return { ...proxy, cookie: response.headers.get("set-cookie")!.split(";")[0] };
  };
  const status = async (headers: Headers) => (await request("money/status", headers)).json();
  const old = await login();
  cli("config", "personal", "true");
  expect((await request("money/status", old)).status).toBe(401);
  const browser = await login();
  expect((await request("session", browser)).status).toBe(200);
  expect((await status(browser)).state).toBe("unavailable");
  close = start();
  const access = await status(browser);
  expect(access).toMatchObject({ state: "linked", role: "owner" });
  const update = { context: access.context, method: "PATCH", path: "/settings", body: { timeZone: "Europe/Helsinki" } };
  expect((await request("money/operation", browser, update)).status).toBe(200);
  expect((await status({ ...browser, host: "headless.example.ts.net" })).reason).toBe("transport");
  expect((await status(await login({ ...proxy, "x-forwarded-proto": "http" }))).state).toBe("unlinked");
  expect((await status(await login({ ...proxy, origin: "https://elsewhere.test" }))).state).toBe("unlinked");
  expect(access.code).toBeUndefined();
  cli("money", "revoke", cli("money", "list").split(" ")[0]);
  expect((await request("money/operation", browser, update)).status).toBe(403);
  expect(await status(browser)).toMatchObject({ state: "revoked", personal: true });
  expect((await status(browser)).state).not.toBe("linked");
  expect((await (await request("devices", browser)).json()).canAllowMoney).toBe(false);
  const next = await login();
  const linked = await status(next);
  expect(linked.role).toBe("owner");
  await request("money/unlink", next, { context: linked.context });
  expect(await status(next)).toMatchObject({ state: "unlinked", personal: true });
  await request("logout", next, {});
  expect((await request("money/status", next)).status).toBe(401);
  const pending = await login();
  cli("config", "personal", "false");
  expect((await request("money/status", pending)).status).toBe(401);
  expect(createSession(randomId(), { ...defaults, passwordHash: "old", personal: true }, origin)).toBe(false);
  expect(getDb().query("SELECT 1 FROM personal_logins").get()).toBeNull();
  expect((await status(await login())).state).toBe("unlinked");
});

test("personal pairing is explicit, never inferred for existing, limited, signed-out or revoked phones", async () => {
  cli("money", "adopt");
  close = start();
  const legacy = device(), limited = device();
  cli("money", "approve", (await limited.status()).code);
  const password = randomId();
  const host = "headless.example.ts.net:7421", origin = `https://${host}`;
  saveTern({ ...defaults, passwordHash: await Bun.password.hash(password, { algorithm: "bcrypt", cost: 4 }), publicUrl: origin });
  cli("config", "personal", "true");
  const proxy = { host, origin, "x-forwarded-proto": "https", "x-forwarded-for": "100.100.1.2" };
  const login = await request("login", proxy, { password });
  const browser = { ...proxy, cookie: login.headers.get("set-cookie")!.split(";")[0] };
  const list = async () => (await request("devices", browser)).json();
  expect(await list()).toMatchObject({ canAllowMoney: true, personal: true });
  const pending = await legacy.status();
  expect(pending.state).toBe("unlinked");
  expect((await limited.status()).role).toBe("ledger");
  const include = { includeSettings: true };
  const allow = (id: string) => `devices/${id}/money`;
  expect((await request(allow(legacy.deviceId), browser, include)).status).toBe(200);
  const access = await legacy.status();
  expect(access.role).toBe("owner");
  expect((await legacy.call(allow(limited.deviceId), include)).status).toBe(403);
  expect((await legacy.call("devices/pair", { money: true, ...include })).status).toBe(403);
  expect((await request(allow(limited.deviceId), browser, include)).status).toBe(200);
  expect((await limited.status()).role).toBe("owner");
  const pairPhone = async (offer: object) => {
    const { code } = await (await request("devices/pair", browser, offer)).json();
    const { token } = await (await request("pair", proxy, { code, name: "Duo", ...include })).json();
    return { ...proxy, authorization: `Bearer ${token}` };
  };
  const phone = await pairPhone({ money: true, ...include });
  const mailOnly = await pairPhone({ money: false });
  const ledger = await pairPhone({ money: true });
  const status = async (headers: Headers) => (await request("money/status", headers)).json();
  const { context, role } = await status(phone);
  expect(role).toBe("owner");
  expect((await request("money/operation", phone, { context, method: "GET", path: "/setup" })).status).toBe(200);
  expect((await status(mailOnly)).state).toBe("unlinked");
  expect((await status(ledger)).role).toBe("ledger");
  const stale = await (await request("devices/pair", browser, { money: true, ...include })).json();
  await request("logout", browser, {});
  expect((await request("pair", proxy, { code: stale.code, name: "Stale" })).status).toBe(403);
  await request("logout", phone, {});
  cli("money", "revoke", pending.code);
  close();
  close = start();
  expect((await legacy.status()).state).toBe("revoked");
  expect((await status(phone)).state).toBe("unlinked");
  expect((await status(mailOnly)).state).toBe("unlinked");
  expect((await limited.status()).role).toBe("owner");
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

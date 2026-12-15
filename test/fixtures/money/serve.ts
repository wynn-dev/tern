import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "../../../src/server/app";
import { defaults, saveConfig } from "../../../src/server/config";
import { randomId } from "../../../src/server/crypto";
import { openDb } from "../../../src/server/db";
import { attachMoney, digest } from "../../../src/server/florin";
import { openMoney } from "../../../src/server/money-engine";

const home = process.env.HOME!;
const dns = "desktop.example.ts.net";
const host = `${dns}:7421`;
const cli = (script: string) => writeFileSync(join(home, "tailscale"), `#!/bin/sh
echo x >> "$HOME/calls"
${script}
`, { mode: 0o700 });
const calls = () => readFileSync(join(home, "calls"), "utf8").trim().split("\n").length;
const healthy = `echo '{"Self":{"DNSName":"${dns}."}}'`;
const password = randomId();
saveConfig({ ...defaults, passwordHash: await Bun.password.hash(password, { algorithm: "bcrypt", cost: 4 }) });
openDb(":memory:");
const app = createApp({ demo: false });
const env = { requestIP: () => ({ address: "127.0.0.1" }) };
const headers = { host, "x-tern": "1", "sec-fetch-site": "same-origin", "x-forwarded-host": host,
  "x-forwarded-proto": "https", "x-forwarded-for": "100.100.1.2" };
const login = await app.request(`http://${host}/api/login`, {
  method: "POST", headers: { ...headers, origin: `https://${host}`, "content-type": "application/json" }, body: JSON.stringify({ password }),
}, env);
const cookie = login.headers.get("set-cookie")!.split(";")[0];
const status = async () => (await app.request(`http://${host}/api/money/status`, { headers: { ...headers, cookie } }, env)).json();
const grant = { state: "linked", context: randomId(32), sha256: digest("ledger") };
const detach = attachMoney(() => grant);

cli(`if [ ! -f "$HOME/ready" ]; then
  echo '{"Self":{}}'
  echo ready > "$HOME/ready"
else
  ${healthy}
fi`);
const linked = await status();
expect(linked.state).toBe("linked");
expect(await status()).toEqual(linked);
expect(calls()).toBe(2);

const expired = Date.now() + 61_000;
Date.now = () => expired;
cli(`${healthy}\nexit 1`);
const denied = { state: "unavailable", reason: "transport" };
expect(await Promise.all([status(), status()])).toEqual([denied, denied]);
expect(calls()).toBe(4);
cli(healthy);
grant.context = randomId(32);
const [renewed, concurrent] = await Promise.all([status(), status()]);
expect(renewed.state).toBe("linked");
expect(renewed.context).not.toBe(linked.context);
expect(concurrent).toEqual(renewed);
expect(await status()).toEqual(renewed);
expect(calls()).toBe(5);
detach();

const close = openMoney("<title>Money</title>");
saveConfig({ ...defaults, personal: true, passwordHash: await Bun.password.hash(password, { algorithm: "bcrypt", cost: 4 }) });
Date.now = () => expired + 61_000;
cli("exit 1");
const personal = await app.request(`http://${host}/api/login`, {
  method: "POST", headers: { ...headers, origin: `https://${host}`, "content-type": "application/json" }, body: JSON.stringify({ password }),
}, env);
expect(personal.status).toBe(200);
const personalCookie = personal.headers.get("set-cookie")!.split(";")[0];
const check = async (target = host) => (await app.request(`http://${target}/api/money/status`, {
  headers: { ...headers, host: target, cookie: personalCookie },
}, env)).json();
expect(await check()).toEqual(denied);
expect(await check()).toEqual(denied);
cli(healthy);
expect((await check(dns)).state).not.toBe("linked");
const recovered = await check();
expect(recovered).toMatchObject({ state: "linked", role: "owner" });
expect((await check(dns)).state).not.toBe("linked");
expect(await check()).toEqual(recovered);
close();

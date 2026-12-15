import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server/app";
import { defaults, saveConfig } from "../src/server/config";
import { randomId } from "../src/server/crypto";
import { getDb, openDb } from "../src/server/db";
import { seedDemo } from "../src/server/demo";
import { moneyTransport, newCode, pair, resetPairing, tailnetRoute } from "../src/server/devices";
import { attachMoney, digest, type Command } from "../src/server/florin";
import { drainRevocations } from "../src/server/money";
import { moneyProcess } from "./fixtures/money/process";

const root = mkdtempSync(join(tmpdir(), "money-"));
const previous = process.env.TERN_HOME;
const html = "<!doctype html><title>Local ledger</title>";
const item = { kind: "transaction", id: 64, title: "Planning workshop", amount: -4250, date: "2009-04-04", currency: "EUR" };
const grants = new Map<string, string>();
const calls: Record<string, any>[] = [];
let intercept: (input: Record<string, any>) => Response | undefined | Promise<Response | undefined>;
let detach: () => void;
async function dispatch(client: string, command: Command) {
  const input = { client, ...command };
  calls.push(input);
  const override = await intercept(input);
  if (override) return override.json() as Promise<Record<string, unknown>>;
  if (command.op === "revoke") {
    grants.delete(client);
    return { state: "revoked" };
  }
  const context = grants.get(client);
  if (!context) return { state: "unlinked", code: digest(client).slice(0, 12) };
  const link = { state: "linked", context };
  if (command.op === "status") return { ...link, sha256: digest(html) };
  if (context !== command.context) return { state: "revoked" };
  if (command.op === "asset") return { ...link, html, sha256: digest(html) };
  if (command.op === "search") return { ...link, items: [{ ...item, private: true }] };
  return { ...link, status: 200, data: { id: item.id } };
}

const app = createApp({ demo: false });
const state = "/api/money/status";
const operation = "/api/money/operation";
const patch = { method: "PATCH", path: "/transactions/64", body: { amount: -3567 } };
type Headers = Record<string, string>;
const call = (path: string, headers: Headers = {}, input?: unknown, peer = "127.0.0.1", method = input ? "POST" : "GET") =>
  app.request(`http://${headers.host ?? "localhost"}${path}`, {
    method, headers: { host: "localhost", "x-tern": "1", "content-type": "application/json", ...headers },
    body: input ? JSON.stringify(input) : undefined,
  }, { requestIP: () => ({ address: peer }) });
const status = async (headers: Headers) => (await call(state, headers)).json() as Promise<any>;
const phone = () => {
  const { token, deviceId } = pair(newCode().code, "Synthetic phone", "127.0.0.1");
  return { headers: { authorization: `Bearer ${token}` }, deviceId };
};
const approve = async (headers: Headers) => {
  expect((await status(headers)).state).toBe("unlinked");
  const client = calls.at(-1)!.client;
  expect(client).toMatch(/^[\w-]{43}$/);
  grants.set(client, randomId(32));
  const access = await status(headers);
  expect(access.state).toBe("linked");
  expect(access.context).not.toBe(grants.get(client));
  return { client, context: access.context as string };
};

beforeEach(() => {
  process.env.TERN_HOME = join(root, "tern");
  detach = attachMoney(dispatch);
  saveConfig(defaults);
  resetPairing();
  openDb(":memory:");
  grants.clear();
  calls.length = 0;
  intercept = () => undefined;
});
afterEach(async () => {
  await drainRevocations();
  detach();
  getDb().close();
});
afterAll(() => {
  if (previous) process.env.TERN_HOME = previous; else delete process.env.TERN_HOME;
  rmSync(root, { recursive: true, force: true });
});

test("passwordless profiles and pairings require independent approvals; the browser never chooses the owner", async () => {
  const first = await call(state);
  expect(first.headers.get("cache-control")).toContain("no-store");
  expect(first.headers.get("set-cookie")).toMatch(/HttpOnly.*SameSite=Strict/i);
  const browser = { cookie: first.headers.get("set-cookie")!.split(";")[0] };
  const { context, client } = await approve(browser);
  expect(calls[0]).toEqual({ op: "status", client });
  const { headers } = phone();
  expect((await status(headers)).state).toBe("unlinked");
  expect((await status({})).state).toBe("unlinked");
  expect((await call(operation, headers, { context, ...patch })).status).toBe(403);
  expect((await call(operation, browser, { context, client, ...patch })).status).toBe(400);
  await call("/api/logout", browser, {});
  expect((await status(browser)).state).toBe("unlinked");
  expect(calls.at(-1)?.client).not.toBe(client);
});

test("an approved password session ends at re-login, logout or expiry", async () => {
  const password = randomId();
  saveConfig({ ...defaults, passwordHash: await Bun.password.hash(password, { algorithm: "bcrypt", cost: 4 }) });
  const login = async (headers: Headers = {}) => ({ cookie: (await call("/api/login", headers, { password })).headers.get("set-cookie")!.split(";")[0] });
  const first = await login();
  await approve(first);
  const second = await login(first);
  expect((await call(state, first)).status).toBe(401);
  await approve(second);
  await call("/api/logout", second, {});
  expect((await call(state, second)).status).toBe(401);
  const third = await login();
  await approve(third);
  getDb().exec("UPDATE sessions SET created_at = 0");
  expect((await call(state, third)).status).toBe(401);
  await drainRevocations();
  expect(grants.size).toBe(0);
});

test("direct Tailscale needs this host's actual interface, exact private name or address and known peer", () => {
  const own = "100.100.1.1", peer = "100.100.1.2", dns = "desktop.example.ts.net";
  const net = { Self: { DNSName: `${dns}.`, TailscaleIPs: [own] }, Peer: { phone: { TailscaleIPs: [peer] } } };
  const local = new Set([own]);
  expect(tailnetRoute(net, local, dns, peer)).toBe(true);
  expect(tailnetRoute(net, local, own, peer)).toBe(true);
  expect(tailnetRoute(net, local, own, "100.100.1.3")).toBe(false);
  expect(tailnetRoute(net, local, "other.example.ts.net", peer)).toBe(false);
  expect(tailnetRoute(net, new Set(), dns, peer)).toBe(false);
  expect(tailnetRoute({}, local, own, peer)).toBe(false);
});

test("Tailscale Serve shares status refreshes and recovers from missing discovery without re-linking", () => {
  const home = mkdtempSync(join(root, "serve-"));
  moneyProcess(home, join(home, "florin"), "test/fixtures/money/serve.ts");
});

test("Tailscale Serve matches the self name but keeps the HTTPS port in browser and configured origins", async () => {
  const dns = "desktop.example.ts.net";
  const host = `${dns}:7421`;
  const tailnet = async () => ({ Self: { DNSName: `${dns}.` } });
  const env = { requestIP: () => ({ address: "127.0.0.1" }) };
  const allowed = (headers: Headers, cfg = defaults) => moneyTransport(new Request(`http://localhost${state}`, {
    headers: { "x-tern": "1", "x-forwarded-proto": "https", "x-forwarded-for": "192.0.2.2", "x-forwarded-host": headers.host, ...headers },
  }), env, cfg, tailnet);
  const browser = { host, origin: `https://${host}`, "sec-fetch-site": "same-origin" };
  const password = { ...defaults, passwordHash: "synthetic" };
  const paired = { host, authorization: "Bearer synthetic" };
  expect(await allowed(browser, password)).toBe(true);
  expect(await allowed(paired)).toBe(true);
  expect(await allowed({ ...paired, host: dns })).toBe(true);
  expect(await allowed(browser)).toBe(false);
  expect(await allowed({ ...browser, origin: `https://${dns}` }, password)).toBe(false);
  expect(await allowed({ ...browser, origin: `https://${dns}:7422` }, password)).toBe(false);
  expect(await allowed(paired, { ...defaults, publicUrl: `https://${dns}:7422` })).toBe(false);
  for (const invalid of ["other.example.ts.net:7421", `not-${host}`, `other@${host}`, `${host}/`, `${dns}:0`, `${dns}:65536`]) {
    expect(await allowed({ ...paired, host: invalid })).toBe(false);
  }
});

test("the bearer alone doesn't allow LAN, forwarded loopback or mismatched origins; HTTPS must match the configured local proxy", async () => {
  const { headers } = phone();
  saveConfig({ ...defaults, publicUrl: "https://mail.example.test" });
  const proxy = { ...headers, host: "mail.example.test", "x-forwarded-proto": "https", "x-forwarded-for": "192.0.2.2" };
  for (const [source, request] of [
    ["192.0.2.2", proxy], ["192.0.2.2", headers], ["127.0.0.1", { ...headers, host: "192.0.2.1" }],
    ["127.0.0.1", { ...proxy, host: "other.example.test" }], ["127.0.0.1", { ...proxy, "x-forwarded-proto": "http" }],
    ["127.0.0.1", { ...headers, origin: "null" }], ["127.0.0.1", { ...headers, "x-tern": "" }],
    ["127.0.0.1", { ...headers, "sec-fetch-site": "cross-site" }], ["127.0.0.1", { ...headers, "x-real-ip": "192.0.2.1" }],
  ] as const) {
    expect(await (await call(state, request, undefined, source)).json()).toEqual({ state: "unavailable", reason: "transport" });
    expect((await call(operation, request, patch, source)).status).toBe(403);
  }
  expect(calls).toHaveLength(0);
  expect((await status({ host: "mail.example.test", "x-forwarded-proto": "https" })).state).toBe("unavailable");
  expect((await status(proxy)).state).toBe("unlinked");
  expect((await call(state, {}, undefined, "192.0.2.2")).status).toBe(401);
});

test("the asset is inert, pinned to this view's digest, and never an arbitrary fetch or admin operation", async () => {
  const { headers } = phone();
  const { context, client } = await approve(headers);
  const asset = () => call("/api/money/app", headers, { context });
  const response = await asset();
  expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
  expect(response.headers.get("content-security-policy")).toContain("sandbox");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.text()).toBe(html);
  const gzip = await call("/api/money/app", { ...headers, "accept-encoding": "br, gzip, deflate" }, { context });
  expect(gzip.headers.get("content-encoding")).toBe("gzip");
  expect(gzip.headers.get("content-type")).toMatch(/^text\/plain/);
  expect(gzip.headers.get("cache-control")).toContain("no-store");
  expect(new TextDecoder().decode(Bun.gunzipSync(await gzip.bytes()))).toBe(html);
  const plain = await call("/api/money/app", { ...headers, "accept-encoding": "gzip;q=0" }, { context });
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect((await call("/api/money/app", headers)).status).toBe(404);
  for (const path of ["/sync", "/mcp", "/tokens", "/api/settings", "//elsewhere", "/accounts/../settings", "https://example.test/"]) {
    expect((await call(operation, headers, { method: "GET", path, context })).status).toBe(400);
  }
  expect((await call(operation, headers, { ...patch, context, body: { notes: "x".repeat(65536) } })).status).toBe(400);
  intercept = input => input.op === "asset" ? Response.json({ state: "linked", context: grants.get(client), sha256: digest("other"), html: "other" }) : undefined;
  expect((await asset()).status).toBe(503);
  intercept = () => Response.json({ state: "linked", context: grants.get(client) });
  expect((await status(headers)).state).toBe("unavailable");
  expect((await asset()).status).toBe(503);
});

test("an unclaimed or failed Money engine does not disable grouped local search", async () => {
  seedDemo();
  const { headers } = phone();
  const { context } = await approve(headers);
  const input = { q: "planning", scopes: ["mail", "calendar", "money"], account: "work", context };
  const search = async () => {
    const response = await call("/api/search", headers, input);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const result = await response.json() as any;
    expect(result.mail.some((thread: any) => thread.thread_id === "demo-14")).toBe(true);
    expect(result.calendar.some((event: any) => event.id === "plan")).toBe(true);
    return result.money;
  };
  expect((await search()).items).toEqual([item]);
  expect((await call("/api/search?q=bad", headers, input)).status).toBe(400);
  expect((await call("/api/search", headers, { q: "bad" })).status).toBe(400);
  const count = calls.length;
  detach();
  expect((await search()).state).toBe("unavailable");
  expect(calls).toHaveLength(count);
  detach = attachMoney(dispatch);
  intercept = () => { throw new Error("offline"); };
  expect((await search()).state).toBe("unavailable");
  expect(calls).toHaveLength(count + 1);
});

test("a delayed status cannot replace a different grant another status already observed", async () => {
  const { headers } = phone();
  const { client, context } = await approve(headers);
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  intercept = async () => {
    intercept = () => undefined;
    const old = { state: "linked", context: grants.get(client), sha256: digest(html) };
    started.resolve();
    await finish.promise;
    return Response.json(old);
  };
  const delayed = status(headers);
  await started.promise;
  grants.set(client, randomId(32));
  const replacement = await status(headers);
  finish.resolve();
  expect(replacement.state).toBe("linked");
  expect(replacement.context).not.toBe(context);
  expect(await delayed).toEqual({ state: "revoked" });
  expect(await status(headers)).toEqual(replacement);
  expect((await call(operation, headers, { ...patch, context })).status).toBe(403);
  expect(calls.some(input => input.op === "request")).toBe(false);
});

test("a rotated view never retargets or retries a write; an old unlink cannot remove the replacement", async () => {
  const { headers } = phone();
  const { context, client } = await approve(headers);
  intercept = input => {
    if (input.op === "request") {
      grants.set(client, randomId(32));
      return Response.json({ state: "linked", context: input.context, status: 200, data: item });
    }
  };
  for (let attempt = 0; attempt < 2; attempt++) expect((await call(operation, headers, { ...patch, context })).status).toBe(403);
  expect(calls.filter(input => input.op === "request")).toHaveLength(1);
  const replacement = await status(headers);
  expect(replacement.context).not.toBe(context);
  expect((await call("/api/money/unlink", headers, { context })).status).toBe(409);
  expect(await status(headers)).toEqual(replacement);
});

test("desktop unpair during a search drops the in-flight provider response without losing local hits", async () => {
  seedDemo();
  const { headers, deviceId } = phone();
  const { context } = await approve(headers);
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  intercept = async input => {
    if (input.op === "search") {
      started.resolve();
      await finish.promise;
      return Response.json({ state: "linked", context: input.context, items: [item] });
    }
  };
  const result = call("/api/search", headers, { q: "planning", scopes: ["mail", "money"], context });
  await started.promise;
  const removal = await call(`/api/devices/${deviceId}`, {}, undefined, "127.0.0.1", "DELETE");
  finish.resolve();
  expect(removal.status).toBe(200);
  const body = await (await result).json() as any;
  expect(body.money).toEqual({ state: "revoked", items: [] });
  expect(body.mail.length).toBeGreaterThan(0);
  expect((await call(state, headers)).status).toBe(401);
});

test("an incompatible response cannot echo the query, alter the search index or reach the API logger", async () => {
  seedDemo();
  const { headers } = phone();
  const { context } = await approve(headers);
  const query = "private synthetic query";
  const saved = console.error;
  const errors: unknown[] = [];
  console.error = (...args) => { errors.push(args); };
  const db = getDb();
  const changes = () => db.query("SELECT total_changes() AS count").get();
  const before = changes();
  try {
    intercept = input => input.op === "search" ? Response.json({ error: query }, { status: 500 }) : undefined;
    const response = await call("/api/search", headers, { q: query, scopes: ["mail", "calendar", "money"], context });
    expect(await response.text()).not.toContain(query);
    expect(errors).toHaveLength(0);
    expect(changes()).toEqual(before);
  } finally {
    console.error = saved;
  }
});

test("unlink, phone logout and desktop unpair discard the client offline and queue durable revocation", async () => {
  const { headers, deviceId } = phone();
  for (const path of ["/api/money/unlink", "/api/logout", `/api/devices/${deviceId}`]) {
    const { context, client } = await approve(headers);
    detach();
    expect(await status(headers)).toEqual({ state: "unavailable", reason: "adoption", unlinkContext: context });
    const desktop = path.startsWith("/api/devices/");
    const response = desktop ? await call(path, {}, undefined, "127.0.0.1", "DELETE") : await call(path, headers, { context });
    expect(response.status).toBe(200);
    await drainRevocations();
    expect(grants.has(client)).toBe(true);
    detach = attachMoney(dispatch);
    expect((await call(operation, headers, { ...patch, context })).status).toBe(desktop ? 401 : 403);
    expect((await call("/api/threads", headers)).status).toBe(desktop ? 401 : 200);
    await drainRevocations();
    expect(grants.has(client)).toBe(false);
  }
});

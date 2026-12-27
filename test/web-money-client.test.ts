import { ownerMessage, readReport, readyPort, startMessage, themedSource } from "../src/web/money/frame";
import { afterEach, expect, test } from "bun:test";
import { executeOperation, exportLedger, application, forgetApplication, searchLocal, searchMoney, status, unavailable, unlink, validHit } from "../src/web/money/client";

const real = globalThis.fetch;
const signal = new AbortController().signal;
const hit = { kind: "transaction" as const, id: 401, title: "Synthetic lunch", date: "2026-12-10", amount: -3450, currency: "EUR" };
const linked = { state: "linked", context: "synthetic-a" };
function respond(body: unknown, code = 200) {
  const calls: { path: string; options: RequestInit }[] = [];
  Object.assign(globalThis, { fetch: async (path: string, options: RequestInit) => {
    calls.push({ path, options });
    return Response.json(body, { status: code });
  } });
  return calls;
}
afterEach(() => {
  forgetApplication();
  globalThis.fetch = real;
});

test("only the static application is reused for the same grant and digest, not data or verification", async () => {
  const calls: string[] = [];
  Object.assign(globalThis, { fetch: async (path: string) => {
    calls.push(path);
    if (path.endsWith("/app")) return new Response("synthetic inert text", { headers: { "content-type": "text/plain" } });
    return Response.json(linked);
  } });
  for (const context of ["grant-a", "grant-a", "grant-b"]) {
    await status(signal);
    await application(context, signal);
    await executeOperation(context, { method: "GET", path: "/accounts" }, signal);
  }
  await expect(application("grant-b", AbortSignal.abort())).rejects.toThrow();
  expect(calls.filter(path => path.endsWith("/app"))).toHaveLength(2);
  expect(calls.filter(path => path.endsWith("/status"))).toHaveLength(3);
  expect(calls.filter(path => path.endsWith("/operation"))).toHaveLength(3);
  forgetApplication();
  await application("grant-b", signal);
  expect(calls.filter(path => path.endsWith("/app"))).toHaveLength(3);
});

test("only an explicit personal flag identifies a revoked personal session", async () => {
  respond({ state: "revoked", personal: true });
  expect(await status(signal)).toEqual({ state: "revoked", personal: true });
  respond({ state: "revoked", personal: "true" });
  expect(await status(signal)).toEqual({ state: "revoked" });
});

test("unavailable status only exposes an offline unlink marker on a protected transport", async () => {
  const offline = { state: "unavailable", unlinkContext: "opaque" };
  const calls = respond({ ...offline, context: "ignored" });
  expect(await status(signal)).toEqual(offline);
  expect(calls[0]).toMatchObject({ path: "/api/money/status", options: { mode: "same-origin", headers: { "X-Tern": "1" } } });
  respond({ ...offline, reason: "transport" });
  expect(await status(signal)).toEqual({ state: "unavailable", reason: "transport" });
});

test("Money is an isolated no-store POST; no redirects, account, query string or referring mail URL", async () => {
  const calls = respond({ money: { ...linked, items: [hit] } });
  expect(await searchMoney("private", linked.context, signal)).toEqual([hit]);
  expect(calls[0]).toMatchObject({ path: "/api/search", options: { method: "POST", cache: "no-store", redirect: "error", mode: "same-origin", credentials: "same-origin", referrerPolicy: "no-referrer", headers: { "X-Tern": "1", "Content-Type": "application/json" } } });
  expect(JSON.parse(String(calls[0].options.body))).toEqual({ scopes: ["money"], q: "private", context: linked.context });
});

test("Mail and Calendar receive only requested local scopes, no owner marker; discard other account or scope", async () => {
  const calls = respond({ mail: [{ account_id: "work" }, { account_id: "other" }], calendar: [{}], money: { ...linked, items: [hit] } });
  expect(await searchLocal("planning", ["mail"], "work", signal)).toEqual({ mail: [{ account_id: "work" }] });
  expect(JSON.parse(String(calls[0].options.body))).toEqual({ scopes: ["mail"], account: "work", q: "planning" });
});

test("unlinked, revoked, missing context, owner change and malformed results cannot disclose hits", async () => {
  for (const access of [{ state: "unlinked" }, { state: "revoked" }, { state: "linked" }, { state: "linked", context: "" }, { state: "linked", context: "other" }]) {
    respond({ money: { ...access, items: [hit] } });
    expect(Array.isArray(await searchMoney("private", linked.context, signal))).toBe(false);
  }
  respond({ money: { ...linked, items: [{ ...hit, id: "1&open=2" }] } });
  expect(await searchMoney("private", linked.context, signal)).toEqual(unavailable);
  respond({ state: "linked" });
  expect(await status(signal)).toEqual(unavailable);
  respond({ error: "private" }, 401);
  await expect(status(signal)).rejects.toThrow("Unavailable");
});

test("open only validated numeric IDs inside the provider", () => {
  expect(startMessage(401)).toEqual({ type: "start", open: 401 });
  expect(startMessage()).toEqual({ type: "start" });
  for (const id of [-1, 0, NaN, 1.1, 2 ** 53]) {
    expect(validHit({ ...hit, id })).toBe(false);
    expect(() => startMessage(id)).toThrow();
  }
});


test("unlink sends just the current context and never reports an unconfirmed revoke as success", async () => {
  const calls = respond({ state: "unlinked" });
  expect(await unlink(linked.context)).toBe("unlinked");
  expect(calls[0]).toMatchObject({ path: "/api/money/unlink", options: { method: "POST", cache: "no-store", redirect: "error", headers: { "X-Tern": "1" } } });
  expect(JSON.parse(String(calls[0].options.body))).toEqual({ context: linked.context });
  respond({ state: "revoked" }, 409);
  expect(await unlink(linked.context)).toBe("revoked");
  respond({ state: "unlinked" }, 503);
  expect(await unlink(linked.context)).toBe("unavailable");
  respond({ state: "linked" });
  expect(await unlink(linked.context)).toBe("unavailable");
});


test("only the mounted opaque child may transfer exactly one port", () => {
  const child = {} as Window;
  const port = {} as MessagePort;
  const event = { source: child, origin: "null", data: { type: "florin:ready" }, ports: [port] };
  expect(readyPort(event as unknown as MessageEvent, child)).toBe(port);
  for (const extra of [{ source: {} }, { origin: "http://127.0.0.1" }, { data: { type: "start" } }, { data: { type: "florin:ready", extra: true } }, { ports: [] }, { ports: [port, port] }]) {
    expect(readyPort({ ...event, ...extra } as unknown as MessageEvent, child)).toBeNull();
  }
});

test("the app is a same-origin POST accepting inert text only", async () => {
  const calls = respond({ state: "linked", html: "not a bundle" });
  await expect(application(linked.context, signal)).rejects.toThrow();
  expect(calls[0]).toMatchObject({ path: "/api/money/app", options: { method: "POST", cache: "no-store", redirect: "error" } });
  expect(JSON.parse(String(calls[0].options.body))).toEqual({ context: linked.context });
  Object.assign(globalThis, { fetch: async () => new Response("synthetic inert text", { headers: { "content-type": "text/plain; charset=UTF-8" } }) });
  expect(await application(linked.context, signal)).toBe("synthetic inert text");
});


test("only a well-formed code is kept: at approval, and for a ledger client to name its owner command", async () => {
  respond({ state: "unlinked", code: "ab1234567890", context: "ignored" });
  expect(await status(signal)).toEqual({ state: "unlinked", code: "ab1234567890" });
  respond({ state: "revoked", code: "invalid!" });
  expect(await status(signal)).toEqual({ state: "revoked" });
  respond({ ...linked, code: "ab1234567890" });
  expect(await status(signal)).toEqual({ ...linked, role: "ledger", code: "ab1234567890" });
  respond({ ...linked, code: "AB1234567890" });
  expect(await status(signal)).toEqual({ ...linked, role: "ledger" });
  respond({ ...linked, role: "owner", code: "ab1234567890" });
  expect(await status(signal)).toEqual({ ...linked, role: "owner" });
});

test("only an exact owner role is owner; anything else is a ledger client", async () => {
  respond({ ...linked, role: "owner" });
  expect(await status(signal)).toEqual({ ...linked, role: "owner" });
  for (const role of ["Owner", "admin", true, 1, ["owner"], undefined]) {
    respond({ ...linked, role, owner: true });
    expect(await status(signal)).toEqual({ ...linked, role: "ledger" });
  }
});

test("a failed Money start retains only the offline unlink marker", async () => {
  respond({ state: "unavailable", reason: "adoption", unlinkContext: "opaque", code: "ab1234567890" });
  expect(await status(signal)).toEqual({ state: "unavailable", reason: "adoption", unlinkContext: "opaque" });
  respond({ state: "unavailable", reason: "adoption", unlinkContext: "  " });
  expect(await status(signal)).toEqual({ state: "unavailable", reason: "adoption" });
  respond({ state: "unavailable", reason: "other" });
  expect(await status(signal)).toEqual(unavailable);
});

test("Money starts at Tern's place, in its shell and theme, with a role only for an owner", () => {
  const step = { path: "/transactions?open=7", key: "abc1234567" };
  const start = { type: "start", shell: "host", history: "host", theme: "dark", ...step } as const;
  expect(startMessage(step, "dark")).toEqual(start);
  expect(startMessage(step, "dark", "owner")).toEqual({ ...start, role: "owner" });
  expect(startMessage(step, "dark", "ledger", "baa1cf4984ca")).toEqual({ ...start, code: "baa1cf4984ca" });
  expect(startMessage(step, "dark", "owner", "baa1cf4984ca")).toEqual({ ...start, role: "owner" });
  expect(startMessage(step, "dark", "ledger", "<b>x</b>")).toEqual(start);
  expect(themedSource('<html lang="en"><head>', "dark")).toBe('<html lang="en" class="host-shell dark"><head>');
  expect(themedSource("<html><head>", "light")).toBe('<html class="host-shell"><head>');
});

test("only an owner's frame may leave for an https page or ask for an export", () => {
  const external = { type: "external", url: "https://bank.example/authorize?state=1" };
  expect(ownerMessage(external, "owner")).toEqual({ type: "external", url: new URL(external.url) });
  expect(ownerMessage(external, "ledger")).toBeNull();
  for (const url of ["http://bank.example/", "https://user:pw@bank.example/", "https://localhost/", "javascript:alert(1)", "data:text/html,x", `https://bank.example/${"a".repeat(4096)}`, 7]) {
    expect(ownerMessage({ type: "external", url }, "owner")).toBeNull();
  }
  expect(ownerMessage({ ...external, target: "_self" }, "owner")).toBeNull();
  for (const kind of ["transactions", "database"]) {
    expect(ownerMessage({ type: "export", kind }, "owner")).toEqual({ type: "export", kind });
    expect(ownerMessage({ type: "export", kind }, "ledger")).toBeNull();
  }
  for (const message of [{ type: "export", kind: "mail" }, { type: "export" }, { type: "export", kind: "database", path: "/" }, { type: "start" }, null, "export"]) {
    expect(ownerMessage(message, "owner")).toBeNull();
  }
});

test("an owner export is a Tern POST saved under Tern's name only for the expected type", async () => {
  const saved: { href: string; download: string }[] = [];
  const g = globalThis as Record<string, unknown>;
  const old = { document: g.document, URL: globalThis.URL };
  g.document = { createElement: () => { const a = { href: "", download: "", click: () => saved.push({ href: a.href, download: a.download }), remove() {} }; return a; }, body: { appendChild() {} } };
  Object.assign(URL, { createObjectURL: () => "blob:synthetic", revokeObjectURL: () => {} });
  try {
    const calls: { path: string; options: RequestInit }[] = [];
    Object.assign(globalThis, { fetch: async (path: string, options: RequestInit) => { calls.push({ path, options }); return new Response("date,amount\n", { headers: { "content-type": "text/csv; charset=utf-8" } }); } });
    await exportLedger(linked.context, "transactions", signal);
    expect(calls[0]).toMatchObject({ path: "/api/money/export", options: { method: "POST", cache: "no-store", redirect: "error" } });
    expect(JSON.parse(String(calls[0].options.body))).toEqual({ context: linked.context, kind: "transactions" });
    expect(saved).toHaveLength(1);
    expect(saved[0].download).toMatch(/^money-transactions-\d{4}-\d{2}-\d{2}\.csv$/);
    Object.assign(globalThis, { fetch: async () => new Response("<html>", { headers: { "content-type": "text/html" } }) });
    await expect(exportLedger(linked.context, "database", signal)).rejects.toThrow("Unavailable");
    Object.assign(globalThis, { fetch: async () => Response.json({ error: "owner only" }, { status: 403 }) });
    await expect(exportLedger(linked.context, "transactions", signal)).rejects.toThrow("Unavailable");
    expect(saved).toHaveLength(1);
  } finally {
    g.document = old.document;
  }
});

test("memo operation uses only the Tern POST, never retries a write and keeps deleted distinct from offline", async () => {
  const patch = { method: "PATCH" as const, path: "/transactions/401", body: { memo: "Synthetic port probe" } };
  const calls = respond({ state: "unavailable" }, 503);
  await expect(executeOperation(linked.context, patch, signal)).rejects.toThrow("Unavailable");
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ path: "/api/money/operation", options: { method: "POST", cache: "no-store", redirect: "error" } });
  expect(JSON.parse(String(calls[0].options.body))).toEqual({ ...patch, context: linked.context });
  Object.assign(globalThis, { fetch: async () => new Response(null, { status: 204 }) });
  expect(await executeOperation(linked.context, patch, signal)).toEqual({ status: 204 });
  respond({ error: "Not found" }, 404);
  expect(await executeOperation(linked.context, { method: "GET", path: "/transactions/401" }, signal)).toEqual({ status: 404, body: { error: "Not found" } });
});


test("transaction lookup parameters live only in the Tern POST body", async () => {
  const calls = respond({ items: [], total: 0 });
  const path = "/transactions?transactionId=640&limit=1";
  await executeOperation(linked.context, { method: "GET", path }, signal);
  expect(calls[0].path).toBe("/api/money/operation");
  expect(JSON.parse(String(calls[0].options.body))).toEqual({ context: linked.context, method: "GET", path });
});

test("Money's report is taken field by field: known places, bounded drafts, no address it may not hold", () => {
  const nothing = { section: null, page: null, drafts: [], dirty: false };
  expect(readReport({})).toEqual(nothing);
  expect(readReport({ section: "/budget", page: "/settings?section=rules" })).toEqual({ ...nothing, section: "/budget", page: "/settings?section=rules" });
  expect(readReport({ section: "/accounts/3", page: "https://example.test/", drafts: "x", dirty: 1 })).toEqual(nothing);
  const drafts = [{ id: 7, title: "Synthetic lunch", memo: "private" }, { id: null, title: "x".repeat(500) }, { id: -1, title: "no" }, { id: 3 }, null];
  expect(readReport({ drafts })).toEqual({ ...nothing, dirty: true, drafts: [{ id: 7, title: "Synthetic lunch" }, { id: null, title: "x".repeat(120) }] });
  const at = { path: "/transactions?open=7", key: "abc1234567", step: "push", was: "abc1234560" } as const;
  expect(readReport({ at }).at).toEqual(at);
  for (const wrong of [{ path: "/transactions?search=dentist" }, { path: "https://example.test/" }, { key: "no" }, { step: "back" }, { was: 3 }]) {
    expect(readReport({ at: { ...at, ...wrong } }).at).toBeUndefined();
  }
});

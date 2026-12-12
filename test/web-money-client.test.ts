import { readyPort, startMessage } from "../src/web/money/frame";
import { afterEach, expect, test } from "bun:test";
import { executeOperation, application, searchLocal, searchMoney, status, unavailable, unlink, validHit } from "../src/web/money/client";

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
  globalThis.fetch = real;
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


test("only the public matching code can be shown at approval, never content from a linked status", async () => {
  respond({ state: "unlinked", code: "ab1234567890", context: "ignored" });
  expect(await status(signal)).toEqual({ state: "unlinked", code: "ab1234567890" });
  respond({ state: "revoked", code: "invalid!" });
  expect(await status(signal)).toEqual({ state: "revoked" });
  respond({ ...linked, code: "ab1234567890" });
  expect(await status(signal)).toEqual(linked);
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

import { expect, test } from "bun:test";
import { operation } from "./operation";
import { access, exportName, transport } from "./transport";

const server = "http://127.0.0.1:17420";
const linked = { state: "linked" as const, context: "synthetic-grant" };
const op = { type: "request", id: 3, method: "PATCH", path: "/transactions/91", body: { title: "Synthetic" } };

test("a waiting phone uses its pairing identity, never an old server's approval code", () => {
  const phone = { name: "My iPhone", pairedAt: 1740000000000 };
  expect(access({ state: "unlinked", phone, code: "aabbcc112233" })).toEqual({ state: "unlinked", phone });
  expect(access({ state: "revoked", code: "aabbcc112233" })).toEqual({ state: "revoked" });
  expect(access({ state: "unlinked", code: "anything else" })).toEqual({ state: "unlinked" });
  expect(access({ ...linked, code: "aabbcc112233" })).toEqual({ ...linked, role: "ledger", code: "aabbcc112233" });
  expect(access({ state: "linked", code: "aabbcc112233" })).toEqual({ state: "unavailable" });
});

test("only bounded operations; no URLs, navigation, credentials, sync, settings writes or token targets", () => {
  for (const [method, path] of [["GET", "/transactions?limit=10"], ["PATCH", "/accounts/2"], ["POST", "/budget/2026-03/move"], ["GET", "/settings"], ["GET", "/reports/net-worth"]]) {
    expect(operation({ method, path })).not.toBeNull();
  }
  for (const path of ["/api/transactions", "//example.invalid", server, "/accounts/../transactions", "/%2e", "/transactions/01", "/transactions/1?x=y", "/settings", "/auth", "/sync", "/devices"]) expect(operation({ ...op, path })).toBeNull();
  expect(operation({ ...op, headers: {} })).toBeNull();
  expect(operation({ ...op, context: "other" })).toBeNull();
});

test("only category and group deletion can transfer to another positive ID", () => {
  for (const resource of ["categories", "category-groups"]) {
    const path = `/${resource}/91?transferTo=123`;
    expect(operation({ method: "DELETE", path })).toMatchObject({ method: "DELETE", path });
    for (const invalid of ["0", "-3", "xyz", "9007199254740992", "1&force=true", "1&transferTo=2"]) {
      expect(operation({ method: "DELETE", path: `/${resource}/91?transferTo=${invalid}` })).toBeNull();
    }
    expect(operation({ method: "PATCH", path })).toBeNull();
  }
  expect(operation({ method: "DELETE", path: "/transactions/91?transferTo=123" })).toBeNull();
});

test("each edit separately checks access; 204, 404, rejection and change of owner stay distinct", async () => {
  const calls: string[] = [];
  let status = 204;
  let current = linked;
  const api = transport(server, async (url, init) => {
    calls.push(url);
    if (url.endsWith("/status")) return Response.json(current);
    expect(url).toBe(server + "/api/money/operation");
    expect(JSON.parse(String(init.body))).toEqual({ method: op.method, path: op.path, body: op.body, context: linked.context });
    return status === 204 ? new Response(null, { status }) : Response.json({ error: "Not found" }, { status });
  }, () => {}, "synthetic-device");
  const send = () => api.operation(linked.context, op, new AbortController().signal);
  expect(await send()).toEqual({ status: 204, body: undefined });
  status = 404;
  expect((await send()).status).toBe(404);
  status = 403;
  await expect(send()).rejects.toThrow();
  current = { ...linked, context: "other" };
  await expect(send()).rejects.toThrow();
  expect(calls.filter(v => v.endsWith("/status"))).toHaveLength(4);
  expect(calls.filter(v => v.endsWith("/operation"))).toHaveLength(3);
});

test("each opening verifies the grant and reads fresh data; only the same pairing and context reuse the static app", async () => {
  const pairing = { server, token: "synthetic", deviceId: "phone" };
  const calls: string[] = [];
  let context = "first";
  const open = async (phone = pairing) => {
    const api = transport(server, async url => {
      const path = url.split("/").at(-1)!;
      calls.push(path);
      if (path === "status") return Response.json({ ...linked, context });
      if (path === "app") return new Response("synthetic app", { headers: { "content-type": "text/plain", "cache-control": "no-store" } });
      return Response.json([]);
    }, () => {}, phone.token, new Set(), phone);
    const signal = new AbortController().signal;
    await api.status(signal);
    expect(await api.app(context, signal)).toBe("synthetic app");
    await api.operation(context, { method: "GET", path: "/accounts" }, signal);
  };
  await open();
  await open();
  context = "rotated";
  await open();
  await open({ ...pairing, deviceId: "another" });
  expect(calls).toEqual(["status", "app", "operation", "status", "operation", "status", "app", "operation", "status", "app", "operation"]);
});

test("a delayed read is dropped on revocation, role change, grant rotation, exit or refusal", async () => {
  for (const change of ["revoked", "owner", "rotated", "abort", "refused"]) {
    const response = Promise.withResolvers<Response>();
    let access: object = linked;
    const api = transport(server, async url => url.endsWith("/status") ? Response.json(access) : response.promise, () => {}, "synthetic");
    const ctl = new AbortController();
    await api.status(ctl.signal);
    const reading = api.operation(linked.context, { method: "GET", path: "/accounts" }, ctl.signal);
    if (change === "abort") ctl.abort();
    else {
      if (change === "owner") access = { ...linked, role: "owner" };
      if (change === "rotated") access = { ...linked, context: "other" };
      if (change === "revoked") access = { state: "revoked" };
      await api.status(ctl.signal);
    }
    response.resolve(Response.json([{ name: "synthetic" }], { status: change === "refused" ? 403 : 200 }));
    await expect(reading).rejects.toThrow();
  }
});

test("only an exact owner role is owner; a failed Money start is told apart", () => {
  expect(access({ ...linked, role: "owner" })).toEqual({ ...linked, role: "owner" });
  for (const role of ["Owner", true, ["owner"], undefined]) expect(access({ ...linked, role })).toEqual({ ...linked, role: "ledger" });
  const offline = { state: "unavailable", reason: "adoption", unlinkContext: "saved" } as const;
  expect(access(offline)).toEqual(offline);
  expect(access({ ...offline, unlinkContext: " " })).toEqual({ state: "unavailable", reason: "adoption" });
});

test("a ledger client keeps only its own well-formed code; an owner none", () => {
  expect(access({ ...linked, code: "baa1cf4984ca" })).toEqual({ ...linked, role: "ledger", code: "baa1cf4984ca" });
  expect(access({ ...linked, code: "BAA1CF4984CA" })).toEqual({ ...linked, role: "ledger" });
  expect(access({ ...linked, role: "owner", code: "baa1cf4984ca" })).toEqual({ ...linked, role: "owner" });
});

test("owner routes and large bodies pass only for an owner; never Florin's sign-in, password or updater", () => {
  const allowed = [["GET", "/settings"], ["PATCH", "/settings"], ["POST", "/setup/categories"], ["DELETE", "/mcp-tokens/3"], ["POST", "/jobs/fx-rates/run"],
    ["POST", "/rules/apply"], ["POST", "/accounts/4/import"], ["POST", "/connections/enable-banking/start"], ["DELETE", "/connections/enable-banking/links/12"],
    ["GET", "/connections/enable-banking/result?flow=abc123"], ["POST", "/connections/snaptrade/sync"]];
  for (const [method, path] of allowed) {
    expect(operation({ method, path }, "owner")).not.toBeNull();
    if (path !== "/settings") expect(operation({ method, path })).toBeNull();
  }
  for (const [method, path] of [["POST", "/auth/login"], ["PUT", "/settings/password"], ["POST", "/update"], ["GET", "/export/database"], ["POST", "/connections/ibkr/result?flow=1"],
    ["GET", "/connections/enable-banking/result?flow=1&flow=2"], ["GET", "/connections/other"], ["GET", "/connections/ibkr/a/b/c/d"]]) {
    expect(operation({ method, path }, "owner")).toBeNull();
  }
  const big = { method: "POST", path: "/accounts/4/import", body: { csv: "x".repeat(1024 * 1024) } };
  expect(operation(big, "owner")).not.toBeNull();
  expect(operation({ ...big, path: "/transactions" })).toBeNull();
  expect(operation({ ...big, body: { csv: "x".repeat(32 * 1024 * 1024) } }, "owner")).toBeNull();
});

test("an owner operation needs the grant still linked as owner; export is the owner's alone and typed", async () => {
  let current: object = { ...linked, role: "owner" };
  let content = "text/csv; charset=utf-8";
  const sent: unknown[] = [];
  const api = transport(server, async (url, init) => {
    if (url.endsWith("/status")) return Response.json(current);
    sent.push(JSON.parse(String(init.body)));
    if (url.endsWith("/export")) return new Response("date,amount\n", { headers: { "content-type": content } });
    return Response.json({ ok: true });
  }, () => {}, "synthetic-device");
  const signal = new AbortController().signal;
  expect(await api.operation(linked.context, { type: "request", id: 1, method: "PATCH", path: "/settings", body: { currency: "EUR" } }, signal)).toEqual({ status: 200, body: { ok: true } });
  expect(new TextDecoder().decode(await api.export(linked.context, "transactions", signal))).toBe("date,amount\n");
  expect(sent.at(-1)).toEqual({ context: linked.context, kind: "transactions" });
  content = "text/html";
  await expect(api.export(linked.context, "transactions", signal)).rejects.toThrow();
  content = "application/vnd.sqlite3";
  await expect(api.export(linked.context, "mail" as never, signal)).rejects.toThrow();
  current = { ...linked, role: "ledger" };
  const before = sent.length;
  expect((await api.operation(linked.context, { type: "request", id: 2, method: "PATCH", path: "/settings", body: {} }, signal)).status).toBe(400);
  await expect(api.export(linked.context, "database", signal)).rejects.toThrow();
  expect(sent).toHaveLength(before);
  expect(exportName("database", new Date("2026-12-14T10:00:00Z"))).toBe("money-2026-12-14.db");
  expect(exportName("transactions", new Date("2026-12-14T10:00:00Z"))).toBe("money-transactions-2026-12-14.csv");
});

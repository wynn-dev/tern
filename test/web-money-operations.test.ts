import { expect, test } from "bun:test";
import { operationHandler, validRequest } from "../src/web/money/operations";

const request = { type: "request", method: "GET", id: 1, path: "/transactions/401" };

test("allow only the bounded ledger descriptors, no auth, administrative or mail actions", () => {
  for (const [method, path] of [["GET", "/transactions?limit=50"], ["GET", "/reports/net-worth"], ["PATCH", "/transactions/401"], ["PUT", "/budget/2026-03/1"]]) {
    expect(validRequest({ ...request, method, path })).toBe(true);
  }
  for (const path of ["/api/transactions", "/mail", "/auth", "/settings/credentials", "/exports", "/jobs", "//host", "https://example.org", "/accounts/0", "/accounts/../settings", "/accounts%2F1", "/accounts#fragment"]) {
    expect(validRequest({ ...request, path })).toBe(false);
  }
  for (const override of [{ method: "PATCH", path: "/settings" }, { method: "POST", path: "/rules" }, { method: "constructor" }, { headers: {} }, { context: "other" }, { id: -1 }, { id: 0 }, { id: 1.5 }, { body: "unexpected" }, { method: "PATCH", body: { memo: "x".repeat(65536) } }]) {
    expect(validRequest({ ...request, ...override })).toBe(false);
  }
});

test("only category and group deletion can transfer to one positive destination", () => {
  const accepts = (path: string) => validRequest({ ...request, method: "DELETE", path });
  for (const route of ["/categories/23", "/category-groups/45"]) {
    expect(accepts(`${route}?transferTo=19`)).toBe(true);
    for (const query of ["transferTo=0", "transferTo=1&transferTo=2", "transferTo=-8", "transferTo=9007199254740992", "transferTo=1&account=2"]) {
      expect(accepts(`${route}?${query}`)).toBe(false);
    }
  }
  expect(accepts("/accounts/23?transferTo=19")).toBe(false);
});

test("only the descriptor goes to a bounded operation; only the response goes back to the port", async () => {
  const replies: object[] = [];
  let checks = 0;
  const abort = new AbortController();
  const handle = operationHandler("a", abort.signal, async () => { checks++; return "ok"; }, async (context, operation, signal) => {
    expect(context).toBe("a");
    expect(signal).toBe(abort.signal);
    expect(operation).toEqual({ method: "GET", path: "/transactions/401" });
    return { status: 404, body: { error: "Not found" }, context: "never send" };
  }, (reply) => replies.push(reply), () => { throw Error("unexpected failure"); });
  await handle(request);
  expect(checks).toBe(2);
  expect(replies).toEqual([{ type: "response", id: 1, status: 404, body: { error: "Not found" } }]);
});

test("reject malformed or stale requests before dispatch, and withhold a result after ownership changes", async () => {
  for (const outcome of ["malformed", "revoked", "changed", "aborted"]) {
    let dispatches = 0, replies = 0, failures = 0;
    const abort = new AbortController();
    const handle = operationHandler("a", abort.signal, async () => outcome === "revoked" || (outcome === "changed" && dispatches) ? "lost" : "ok", async () => {
      dispatches++;
      if (outcome === "aborted") abort.abort();
      return { status: 200, body: { id: 401 } };
    }, () => replies++, () => failures++);
    await handle(outcome === "malformed" ? { ...request, path: "/sync" } : request);
    expect(dispatches).toBe(outcome === "changed" || outcome === "aborted" ? 1 : 0);
    expect(failures).toBe(outcome === "malformed" ? 1 : 0);
    expect(replies).toBe(0);
  }
});


test("request IDs increase for a frame lifetime, even after an operation has completed", async () => {
  let dispatched = 0, refused = 0;
  const frame = () => operationHandler("a", new AbortController().signal, async () => "ok", async () => {
    dispatched++;
    return { status: 204 };
  }, () => {}, () => refused++);
  const send = frame();
  await send(request);
  await send({ ...request, id: 3 });
  await send({ ...request, id: 3 });
  await send({ ...request, id: 2 });
  expect(dispatched).toBe(2);
  expect(refused).toBe(2);
  await frame()(request);
  expect(dispatched).toBe(3);
});


test("an exact transaction lookup is distinct from scoped ledger pages", () => {
  const accepts = (query: string) => validRequest({ ...request, path: `/transactions?${query}` });
  expect(accepts("transactionId=640&limit=1")).toBe(true);
  expect(accepts("limit=200&offset=0")).toBe(true);
  for (const scope of ["income", "spending", "goal", "budget", "cash"]) {
    expect(accepts(`scope=${scope}&accountIds=1%2C22`)).toBe(true);
  }
  for (const query of ["transactionId=0", "transactionId=1&transactionId=2", "transactionId=1&offset=0", "transactionId=1&scope=cash", "accountIds=1,0", "scope=other", "limit=201", "client=other"]) {
    expect(accepts(query)).toBe(false);
  }
});

test("owner routes pass only for an owner, never Florin's own sign-in, password or updater", () => {
  const owner = [["GET", "/settings"], ["PATCH", "/settings"], ["GET", "/setup"], ["POST", "/setup/categories"], ["GET", "/mcp-tokens"], ["POST", "/mcp-tokens"], ["DELETE", "/mcp-tokens/3"],
    ["POST", "/jobs/fx-rates/run"], ["POST", "/fx/refresh"], ["POST", "/rules"], ["POST", "/rules/apply"], ["POST", "/accounts/4/import"], ["POST", "/accounts/4/schwab"],
    ["POST", "/connections/enable-banking/start"], ["GET", "/connections/enable-banking/result?flow=abc123"], ["POST", "/connections/ibkr/sync"], ["GET", "/connections/snaptrade"]];
  for (const [method, path] of owner) {
    expect(validRequest({ ...request, method, path }, "owner")).toBe(true);
    if (!(method === "GET" && path === "/settings")) expect(validRequest({ ...request, method, path })).toBe(false);
  }
  for (const [method, path] of [["POST", "/auth/login"], ["PUT", "/settings/password"], ["POST", "/update"], ["GET", "/export/database"], ["POST", "/jobs/../run"], ["GET", "/mail"],
    ["POST", "/connections/enable-banking/result?flow=1"], ["GET", "/connections/enable-banking/result?flow=1&flow=2"], ["GET", "/connections/other"], ["GET", "/connections/ibkr/a/b/c/d"]]) {
    expect(validRequest({ ...request, method, path }, "owner")).toBe(false);
  }
});

test("an owner may send up to 32 MiB; a ledger client keeps 64 KiB", () => {
  const big = { ...request, method: "POST", path: "/accounts/4/import", body: { csv: "x".repeat(1024 * 1024) } };
  expect(validRequest(big, "owner")).toBe(true);
  expect(validRequest({ ...big, path: "/transactions" })).toBe(false);
  expect(validRequest({ ...big, body: { csv: "x".repeat(32 * 1024 * 1024) } }, "owner")).toBe(false);
});

test("the handler passes the frame's role to Tern", async () => {
  const roles: unknown[] = [];
  const handle = operationHandler("a", new AbortController().signal, async () => "ok", async (_c, _o, _s, role) => { roles.push(role); return { status: 200, body: {} }; },
    () => {}, () => {}, "owner");
  await handle({ ...request, path: "/settings", method: "PATCH", body: { currency: "EUR" } });
  expect(roles).toEqual(["owner"]);
});

test("a call the network lost is answered as failed, once, and a write that may have landed says so", async () => {
  const run = async (method: "GET" | "PATCH", at: "before" | "during" | "after") => {
    let sent = 0;
    const replies: { status?: number; body?: { error: string; unsent?: true } }[] = [];
    const handle = operationHandler("a", new AbortController().signal, async (write) => {
      expect(write || sent > 0 || method === "GET").toBe(true);
      return at === "before" && !sent || at === "after" && sent ? "unreachable" : "ok";
    }, async () => {
      sent++;
      if (at === "during") throw new Error("Failed to fetch");
      return { status: 200, body: { id: 401 } };
    }, (reply) => replies.push(reply), () => { throw Error("unexpected failure"); });
    await handle({ ...request, method, ...(method === "PATCH" && { body: { notes: "x" } }) });
    expect(replies).toHaveLength(1);
    expect(replies[0].status).toBe(408);
    return { sent, ...replies[0].body! };
  };
  expect(await run("PATCH", "before")).toEqual({ sent: 0, error: "Tern couldn’t reach Money. Nothing was saved.", unsent: true });
  for (const at of ["during", "after"] as const) {
    expect(await run("PATCH", at)).toEqual({ sent: 1, error: "Couldn’t confirm the save. Check the entry before trying again." });
  }
  expect(await run("GET", "before")).toEqual({ sent: 0, error: "Tern couldn’t reach Money. Try again." });
  expect(await run("GET", "during")).toEqual({ sent: 1, error: "Tern couldn’t reach Money. Try again." });
});

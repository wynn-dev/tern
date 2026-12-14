import { expect, test } from "bun:test";
import { operation } from "./operation";
import { access, transport } from "./transport";

const server = "http://127.0.0.1:17420";
const linked = { state: "linked" as const, context: "synthetic-grant" };
const op = { type: "request", id: 3, method: "PATCH", path: "/transactions/91", body: { title: "Synthetic" } };

test("only a public matching code can be shown; never accept it as approval", () => {
  expect(access({ state: "unlinked", code: "aabbcc112233" })).toEqual({ state: "unlinked", code: "aabbcc112233" });
  expect(access({ state: "unlinked", code: "anything else" })).toEqual({ state: "unlinked" });
  expect(access({ ...linked, code: "aabbcc112233" })).toEqual(linked);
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

test("each operation separately checks access; 204, 404, rejection and change of owner stay distinct", async () => {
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

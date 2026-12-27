import { expect, test } from "bun:test";
import { parseOperation } from "../src/server/money-operations";

test("only documented query fields reach each ledger operation, including category transfers", () => {
  const parse = (path: string, method = "GET") => parseOperation({ context: "fixture", method, path });
  const full = "/transactions?search=".padEnd(4096 - "/api".length, "a");
  expect(parse(full)?.operation.key).toBe("GET /transactions");
  expect(parse(full + "a")).toBeNull();
  const bulk = { context: "fixture", method: "POST", path: "/transactions", body: [{ amount: -1 }] };
  expect(parseOperation(bulk)?.operation.body).toEqual(bulk.body);
  expect(parseOperation({ ...bulk, method: "PATCH" })).toBeNull();
  expect(parseOperation({ ...bulk, path: "/accounts" })).toBeNull();
  expect(parseOperation({ ...bulk, body: [null] })).toBeNull();
  for (const route of ["/categories/41", "/category-groups/4"]) {
    expect(parse(`${route}?transferTo=5`, "DELETE")?.operation).toMatchObject({
      key: `DELETE ${route.replace(/\d+/, ":id")}`, id: Number(route.split("/")[2]), query: { transferTo: "5" },
    });
    expect(parse(`${route}?transferTo=0`, "DELETE")).toBeNull();
  }
  for (const route of ["/transactions?transactionId=41&limit=1", "/payees?search=Demo&offset=0", "/activity?kind=budget&entry=4",
    "/payees?limit=500&offset=0", "/transactions?limit=200&offset=0",
    "/accounts/2/balances?months=12", "/reports/net-worth?accounts=1%2C2&step=month", "/reports/spending-by-day?month=2026-03",
    "/fx/convert?amount=-4250&from=EUR&to=USD&date=2026-03-16"]) {
    expect(parse(route)?.operation.query).toEqual(Object.fromEntries(new URL(route, "http://localhost").searchParams));
  }
  for (const route of ["/accounts?limit=1", "/transactions?limit=1&limit=2", "/transactions?transactionId=", "/transactions?transactionId=0",
    "/payees?limit=501", "/payees?limit=0", "/transactions?limit=201", "/activity?limit=201",
    "/reports/spending?redirect=elsewhere", "/settings?all=true", "/activity?transferTo=1", "/payees?accountId=8"]) {
    expect(parse(route)).toBeNull();
  }
});

test("transaction editor accepts only its changed fields, never imported metadata", () => {
  const patch = (body: unknown) => parseOperation({ context: "fixture", method: "PATCH", path: "/transactions/4", body });
  for (const body of [{ notes: "" }, { payeeId: null, payeeName: "Example", categoryId: null }, { date: "2026-03-16", amount: -4250 },
    { payeeName: null },
    { transferAccountId: 7, transferAmount: 123 }, { transferAccountId: null }, { status: "pending", accountId: 2 }]) {
    expect(patch(body)?.operation.body).toEqual(body);
  }
  for (const body of [undefined, {}, { importedId: "bank" }, { importedPayee: "untrusted" }, { bookedDate: "2026-03-16" },
    { notes: 12 }, { notes: null }, { payeeName: 5 }, { notes: "ok", unknown: true }, { date: "2026-02-31" }, { status: "posted" }, { accountId: null },
    { categoryId: 0 }, { transferAmount: 12.5 }, { amount: Number.MAX_SAFE_INTEGER + 1 }]) expect(patch(body)).toBeNull();
});

test("a path names one operation with its ID and month, and only the owner's are marked so", () => {
  const parse = (method: string, path: string) => parseOperation({ context: "fixture", method, path })?.operation;
  expect(parse("GET", "/budget/2026-03/14")).toMatchObject({ key: "GET /budget/:month/:id", month: "2026-03", id: 14 });
  expect(parse("GET", "/activity/transactions/9")).toMatchObject({ key: "GET /activity/transactions/:id", id: 9 });
  expect(parse("GET", "/settings")?.ownerOnly).toBeUndefined();
  for (const [method, path] of [["PATCH", "/settings"], ["POST", "/jobs/ibkr/run"], ["DELETE", "/mcp-tokens/2"],
    ["POST", "/connections/enable-banking/links/3/sync"], ["GET", "/connections/enable-banking/banks?country=NL"]]) {
    expect(parse(method, path)?.ownerOnly).toBe(true);
  }
  for (const [method, path] of [["POST", "/jobs/other/run"], ["GET", "/budget/2026-13"], ["GET", "/accounts/0"], ["GET", "/accounts/1/"],
    ["GET", "/accounts/:id"], ["HEAD", "/accounts"], ["GET", "/transactions?"], ["constructor", "/accounts"], ["GET", "/jobs?country=NL"]]) {
    expect(parse(method, path)).toBeUndefined();
  }
});

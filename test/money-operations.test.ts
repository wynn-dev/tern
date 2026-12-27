import { expect, test } from "bun:test";
import { operationResult, parseOperation } from "../src/server/money-operations";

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

test("a checked save carries all ten values the entry had, and only for one entry's edit", () => {
  const parse = (body: unknown, method = "PATCH", path = "/transactions/4") => parseOperation({ context: "fixture", method, path, body });
  const expected = { accountId: 2, date: "2026-03-16", amount: -4250, notes: "", status: "cleared", categoryId: 3, payeeId: null,
    transferId: null, transferAccountId: null, transferAmount: null };
  for (const seen of [expected, { ...expected, categoryId: null, transferId: 9, transferAccountId: 1, transferAmount: 0, status: "pending" }]) {
    const body = { notes: "Lunch", expected: seen };
    expect(parse(body)?.operation.body).toEqual(body);
  }
  expect(parse({ expected })).toBeNull();
  for (const key of Object.keys(expected)) {
    const { [key as keyof typeof expected]: _, ...rest } = expected;
    expect(parse({ notes: "Lunch", expected: rest })).toBeNull();
    expect(parse({ notes: "Lunch", expected: { ...rest, other: 1 } })).toBeNull();
    expect(parse({ notes: "Lunch", expected: { ...expected, [key]: true } })).toBeNull();
  }
  for (const seen of [null, undefined, [], "row", { ...expected, id: 4 }, { ...expected, date: "2026-02-31" }, { ...expected, amount: 1.5 }]) {
    expect(parse({ notes: "Lunch", expected: seen })).toBeNull();
  }
});

test("only a refused checked save says what the entry is now", () => {
  const parse = (method: string, path: string, body?: unknown) => parseOperation({ context: "fixture", method, path, body })!.operation;
  const edit = parse("PATCH", "/transactions/4", { notes: "Lunch" });
  const data = { error: "This entry changed since you opened it.", current: { id: 4 } };
  expect(operationResult(edit, 409, data, "ledger")).toEqual({ status: 409, data });
  for (const [operation, reply] of [[edit, { error: "private" }], [edit, null], [parse("PATCH", "/accounts/4", { name: "A" }), data],
    [parse("DELETE", "/transactions/4"), data]] as const) {
    expect(operationResult(operation, 409, reply, "owner")).toEqual({ status: 409, data: { error: "Operation refused" } });
  }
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

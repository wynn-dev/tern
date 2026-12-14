export type Operation = { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; body?: unknown; ownerOnly?: true };
export type OperationResult = { status: 200 | 201 | 204 | 400 | 404 | 409 | 422; data: unknown };

const routes = {
  GET: new Set([
    "/settings", "/attention", "/accounts", "/accounts/:id", "/accounts/:id/balances", "/accounts/:id/holdings", "/accounts/:id/values",
    "/activity", "/activity/:id", "/activity/sources", "/activity/transactions/:id", "/budget/:month", "/budget/:month/:id",
    "/categories", "/payees", "/rules", "/subscriptions", "/transactions", "/transactions/:id", "/fx/convert",
    "/reports/net-worth", "/reports/spending", "/reports/income-expenses", "/reports/cash-flow", "/reports/spending-by-day",
  ]),
  POST: new Set([
    "/accounts", "/categories", "/category-groups", "/payees", "/payees/:id/merge", "/transactions", "/transactions/link",
    "/budget/:month/move", "/budget/:month/cover", "/subscriptions", "/subscriptions/dismiss",
  ]),
  PUT: new Set(["/accounts/:id/values", "/budget/:month", "/budget/:month/:id", "/budget/goal"]),
  PATCH: new Set(["/transactions", "/transactions/:id", "/accounts/:id", "/categories/:id", "/category-groups/:id", "/payees/:id", "/subscriptions/:id"]),
  DELETE: new Set(["/transactions", "/transactions/:id", "/accounts/:id", "/categories/:id", "/category-groups/:id", "/payees/:id"]),
};

const ownerRoutes = {
  GET: new Set(["/setup", "/jobs", "/fx/status", "/mcp-tokens", "/connections/enable-banking", "/connections/enable-banking/banks",
    "/connections/enable-banking/links", "/connections/enable-banking/result", "/connections/ibkr", "/connections/snaptrade"]),
  POST: new Set(["/setup/categories", "/rules", "/rules/test", "/rules/apply", "/accounts/:id/import", "/accounts/:id/import-preview",
    "/accounts/:id/schwab", "/mcp-tokens", "/fx/refresh", "/jobs/ecb/run", "/jobs/enable-banking/run", "/jobs/snaptrade/run", "/jobs/ibkr/run",
    "/connections/enable-banking/links", "/connections/enable-banking/links/:id/renew", "/connections/enable-banking/links/:id/accounts",
    "/connections/enable-banking/links/:id/sync", "/connections/enable-banking/sync", "/connections/ibkr/pull", "/connections/snaptrade/accounts",
    "/connections/snaptrade/sync"]),
  PUT: new Set(["/connections/enable-banking/credentials", "/connections/enable-banking/interval", "/connections/ibkr", "/connections/snaptrade"]),
  PATCH: new Set(["/settings", "/connections/snaptrade"]),
  DELETE: new Set(["/rules/:id", "/mcp-tokens/:id", "/connections/enable-banking/links/:id", "/connections/ibkr",
    "/connections/snaptrade", "/connections/snaptrade/accounts/:id"]),
};

const reportFields = ["from", "to", "accounts", "all", "step"];
const fields: Record<string, string[]> = {
  "GET /connections/enable-banking/banks": ["country"],
  "GET /connections/enable-banking/result": ["flow"],
  "GET /transactions": ["transactionId", "accountId", "accountIds", "categoryId", "categoryIds", "change", "payeeId", "scope",
    "uncategorized", "status", "from", "to", "search", "limit", "offset"],
  "GET /activity": ["source", "kind", "from", "to", "before", "entry", "limit"],
  "GET /payees": ["search", "limit", "offset"],
  "GET /accounts/:id/balances": ["months"],
  "GET /reports/spending-by-day": ["month"],
  "GET /reports/net-worth": reportFields,
  "GET /reports/spending": reportFields,
  "GET /reports/cash-flow": reportFields,
  "GET /reports/income-expenses": reportFields,
  "GET /fx/convert": ["amount", "from", "to", "date"],
  "DELETE /categories/:id": ["transferTo"],
  "DELETE /category-groups/:id": ["transferTo"],
};

const positiveId = (s: string) => /^[1-9]\d*$/.test(s) && Number.isSafeInteger(Number(s));
function transactionEdit(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body) || !Object.keys(body).length) return false;
  return Object.entries(body).every(([key, value]) => {
    switch (key) {
      case "notes": return typeof value === "string";
      case "payeeName": return value === null || typeof value === "string";
      case "amount": case "transferAmount": return Number.isSafeInteger(value);
      case "accountId": return Number.isSafeInteger(value) && value > 0;
      case "payeeId": case "categoryId": case "transferAccountId": return value === null || (Number.isSafeInteger(value) && value > 0);
      case "status": return value === "pending" || value === "cleared";
      case "date": return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
      default: return false;
    }
  });
}

const reserved = /^(client|clientId|context|owner|ownerId|authorization|headers?|cookie|token|password|importedId|importedPayee|bookedDate|__proto__|constructor|prototype)$/i;
function ledgerBody(value: unknown, depth = 0): boolean {
  if (depth > 10) return false;
  if (value === null || typeof value !== "object") return true;
  return Object.entries(value).every(([key, item]) => !reserved.test(key) && ledgerBody(item, depth + 1));
}

export function parseOperation(input: unknown): { context: string; operation: Operation } | null {
  if (!input || typeof input !== "object" || Object.keys(input).some(k => !["context", "method", "path", "body"].includes(k))) return null;
  const { context, method, path, body } = input as Record<string, unknown>;
  if (typeof context !== "string" || !context || typeof method !== "string" || !Object.hasOwn(routes, method) ||
    typeof path !== "string" || path.length + "/api".length > 4096 || /[#\\\x00-\x1f]/.test(path)) return null;
  const [route, query, extra] = path.split("?");
  if (extra !== undefined || !/^\/[a-z0-9/-]+$/.test(route)) return null;
  const normalized = route.split("/").map(part => {
    if (positiveId(part)) return ":id";
    if (/^20\d\d-(0[1-9]|1[0-2])$/.test(part)) return ":month";
    return part;
  }).join("/");
  const verb = method as Operation["method"];
  const ownerOnly = ownerRoutes[verb].has(normalized);
  if (!ownerOnly && !routes[verb].has(normalized)) return null;
  if (query !== undefined) {
    const allowed = fields[`${verb} ${normalized}`];
    const params = new URLSearchParams(query);
    if (!allowed || !params.size || params.size > allowed.length) return null;
    for (const [k, v] of params) {
      if (!allowed.includes(k) || params.getAll(k).length !== 1 || !v || v.includes("\0")) return null;
      if ((k === "transactionId" || k === "transferTo") && !positiveId(v)) return null;
      if (k === "limit" && (!positiveId(v) || Number(v) > (route === "/payees" ? 500 : 200))) return null;
    }
  }
  if (method === "PATCH" && normalized === "/transactions/:id" && !transactionEdit(body)) return null;
  if (body !== undefined) {
    if (method === "GET" || !body || typeof body !== "object" || (!ownerOnly && !ledgerBody(body))) return null;
    if (Array.isArray(body) && (method !== "POST" || route !== "/transactions" ||
      !body.every(row => row && typeof row === "object" && !Array.isArray(row)))) return null;
  }
  return { context, operation: { method: verb, path: `/api${path}`, body, ...(ownerOnly && { ownerOnly: true }) } };
}

export function operationResult(operation: Operation, status: unknown, data: unknown, role: "ledger" | "owner"): OperationResult {
  if (operation.ownerOnly && role === "owner" && status === 400) return { status, data };
  if (status === 400 || status === 404 || status === 409 || status === 422) {
    return { status, data: { error: status === 404 ? "Not found" : "Operation refused" } };
  }
  if (status === 204 && data === null) return { status, data };
  if ((status !== 200 && status !== 201) || data === undefined) throw new Error("Unavailable");
  if (operation.path === "/api/settings" && role !== "owner") {
    const { currency, locale, timeZone } = data as Record<string, unknown>;
    if (![currency, locale, timeZone].every(x => typeof x === "string")) throw new Error("Unavailable");
    return { status, data: { currency, locale, timeZone } };
  }
  return { status, data };
}

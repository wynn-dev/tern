const allowed = {
  GET: /^\/(?:settings|attention|accounts(?:\/[1-9]\d*(?:\/(?:balances|holdings|values))?)?|activity(?:\/(?:[1-9]\d*|sources|transactions\/[1-9]\d*))?|budget\/\d{4}-\d{2}(?:\/[1-9]\d*)?|categories|payees|rules|subscriptions|transactions(?:\/[1-9]\d*)?|fx\/convert|reports\/(?:net-worth|income-expenses|spending|spending-by-day|cash-flow))$/,
  POST: /^\/(?:accounts|categories|category-groups|payees(?:\/[1-9]\d*\/merge)?|transactions(?:\/link)?|budget\/\d{4}-\d{2}\/(?:move|cover)|subscriptions(?:\/dismiss)?)$/,
  PUT: /^\/(?:accounts\/[1-9]\d*\/values|budget\/(?:goal|\d{4}-\d{2}(?:\/[1-9]\d*)?))$/,
  PATCH: /^\/(?:transactions(?:\/[1-9]\d*)?|(?:accounts|categories|category-groups|payees|subscriptions)\/[1-9]\d*)$/,
  DELETE: /^\/(?:transactions(?:\/[1-9]\d*)?|(?:accounts|categories|category-groups|payees)\/[1-9]\d*)$/,
};

export type Operation = { method: keyof typeof allowed; path: string; body?: unknown };
type Request = Operation & { type: "request"; id: number };
export type Execute = (context: string, operation: Operation, signal: AbortSignal) => Promise<{ status: number; body?: unknown }>;

const transactionFields = new Set([
  "transactionId", "accountId", "accountIds", "categoryId", "categoryIds", "change", "payeeId", "scope",
  "uncategorized", "status", "from", "to", "search", "limit", "offset",
]);
const positiveId = (s: string) => /^[1-9]\d*$/.test(s) && Number.isSafeInteger(Number(s));
function transactionQuery(query: string) {
  const params = new URLSearchParams(query);
  if (!params.size || params.size > transactionFields.size) return false;
  for (const [key, value] of params) {
    if (!transactionFields.has(key) || params.getAll(key).length !== 1 || value.includes("\0")) return false;
    if (key === "accountIds" && !value.split(",").every(positiveId)) return false;
    if (key === "scope" && !["income", "spending", "goal", "budget", "cash"].includes(value)) return false;
    if (key === "limit" && (!positiveId(value) || Number(value) > 200)) return false;
    if (params.has("transactionId") && key !== "limit" && (key !== "transactionId" || !positiveId(value))) return false;
  }
  return true;
}

export function validRequest(data: unknown): data is Request {
  if (!data || typeof data !== "object" || Object.keys(data).some((key) => !["type", "id", "method", "path", "body"].includes(key))) return false;
  const { type, id, method, path, body } = data as Request;
  if (type !== "request" || !Number.isSafeInteger(id) || id < 1 || typeof method !== "string" || !Object.hasOwn(allowed, method)) return false;
  if (typeof path !== "string" || path.length > 4096 || /[\s\\#\x00-\x1f]/.test(path)) return false;
  const [route, query, extra] = path.split("?");
  if (extra !== undefined || !allowed[method].test(route)) return false;
  if (query !== undefined) {
    if (method === "DELETE" && /^\/(?:categories|category-groups)\//.test(route)) {
      const params = new URLSearchParams(query);
      if (params.size !== 1 || !positiveId(params.get("transferTo") ?? "")) return false;
    } else if (method !== "GET" || (route === "/transactions" && !transactionQuery(query))) return false;
  }
  if (body === undefined) return true;
  if (method === "GET") return false;
  try {
    return new TextEncoder().encode(JSON.stringify(body)).length <= 64 * 1024;
  } catch {
    return false;
  }
}

export function operationHandler(context: string, signal: AbortSignal, check: () => Promise<boolean>, execute: Execute,
  respond: (message: object) => void, fail: () => void) {
  let latest = 0, pending = 0;
  return async (data: unknown) => {
    if (signal.aborted) return;
    if (!validRequest(data) || data.id <= latest || pending >= 32) return fail();
    const { id, method, path, body } = data;
    latest = id;
    pending++;
    try {
      if (!await check() || signal.aborted) return;
      const result = await execute(context, { method, path, ...(body !== undefined && { body }) }, signal);
      if (signal.aborted || !await check() || signal.aborted) return;
      respond({ type: "response", id, status: result.status, ...(result.body !== undefined && { body: result.body }) });
    } catch {
      if (!signal.aborted) fail();
    } finally {
      pending--;
    }
  };
}

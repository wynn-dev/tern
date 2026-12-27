const allowed = {
  GET: /^\/(?:settings|attention|accounts(?:\/[1-9]\d*(?:\/(?:balances|holdings|values))?)?|activity(?:\/(?:[1-9]\d*|sources|transactions\/[1-9]\d*))?|budget\/\d{4}-\d{2}(?:\/[1-9]\d*)?|categories|payees|rules|subscriptions|transactions(?:\/[1-9]\d*)?|fx\/convert|reports\/(?:net-worth|income-expenses|spending|spending-by-day|cash-flow))$/,
  POST: /^\/(?:accounts|categories|category-groups|payees(?:\/[1-9]\d*\/merge)?|transactions(?:\/link)?|budget\/\d{4}-\d{2}\/(?:move|cover)|subscriptions(?:\/dismiss)?)$/,
  PUT: /^\/(?:accounts\/[1-9]\d*\/values|budget\/(?:goal|\d{4}-\d{2}(?:\/[1-9]\d*)?))$/,
  PATCH: /^\/(?:transactions(?:\/[1-9]\d*)?|(?:accounts|categories|category-groups|payees|subscriptions)\/[1-9]\d*)$/,
  DELETE: /^\/(?:transactions(?:\/[1-9]\d*)?|(?:accounts|categories|category-groups|payees)\/[1-9]\d*)$/,
};

// What only a client Tern approved as owner (`tern money owner CODE`) may ask
// for: preferences, first-run setup, assistants, jobs, rules, imports and bank
// or broker connections. Tern's server checks the role again for each call;
// this only keeps a Money frame from asking for more than its role allows.
// Florin's own sign-in, password and updater are Tern's now and never pass.
const ownerRoutes = /^\/(?:settings|setup(?:\/categories)?|mcp-tokens(?:\/[1-9]\d*)?|jobs(?:\/[a-z0-9-]{1,64}\/run)?|fx\/(?:status|refresh)|rules(?:\/(?:[1-9]\d*|test|apply))?|accounts\/[1-9]\d*\/(?:import|import-preview|schwab)|connections\/(?:enable-banking|ibkr|snaptrade)(?:\/[a-z0-9-]{1,64}){0,3})$/;
export type Role = "owner" | "ledger";
const limits = { ledger: 64 * 1024, owner: 32 * 1024 * 1024 };

export type Operation = { method: keyof typeof allowed; path: string; body?: unknown };
type Request = Operation & { type: "request"; id: number };
export type Execute = (context: string, operation: Operation, signal: AbortSignal, role?: Role) => Promise<{ status: number; body?: unknown }>;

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

function ownerQuery(query: string) {
  const params = new URLSearchParams(query);
  if (!params.size || params.size > 16) return false;
  for (const [key, value] of params) {
    if (!/^[A-Za-z]{1,32}$/.test(key) || params.getAll(key).length !== 1 || value.includes("\0")) return false;
  }
  return true;
}

export function validRequest(data: unknown, role: Role = "ledger"): data is Request {
  if (!data || typeof data !== "object" || Object.keys(data).some((key) => !["type", "id", "method", "path", "body"].includes(key))) return false;
  const { type, id, method, path, body } = data as Request;
  if (type !== "request" || !Number.isSafeInteger(id) || id < 1 || typeof method !== "string" || !Object.hasOwn(allowed, method)) return false;
  if (typeof path !== "string" || path.length > 4096 || /[\s\\#\x00-\x1f]/.test(path)) return false;
  const [route, query, extra] = path.split("?");
  if (extra !== undefined) return false;
  if (!allowed[method].test(route)) {
    if (role !== "owner" || !ownerRoutes.test(route) || (query !== undefined && (method !== "GET" || !ownerQuery(query)))) return false;
  } else if (query !== undefined) {
    if (method === "DELETE" && /^\/(?:categories|category-groups)\//.test(route)) {
      const params = new URLSearchParams(query);
      if (params.size !== 1 || !positiveId(params.get("transferTo") ?? "")) return false;
    } else if (method !== "GET" || (route === "/transactions" && !transactionQuery(query))) return false;
  }
  if (body === undefined) return true;
  if (method === "GET") return false;
  try {
    return new TextEncoder().encode(JSON.stringify(body)).length <= limits[role];
  } catch {
    return false;
  }
}

/** Whether this browser still has the Money this frame was opened with; "unreachable" when Tern couldn't be asked. */
export type Check = "ok" | "lost" | "unreachable";

const unanswered = {
  read: "Tern couldn’t reach Money. Try again.",
  unsent: "Tern couldn’t reach Money. Nothing was saved.",
  unconfirmed: "Couldn’t confirm the save. Check the entry before trying again.",
};

/**
 * Carries Money's calls to Tern's server. A call the network lost is answered
 * as failed and Money stays open, so an unsaved edit outlives a bad connection;
 * no call is ever sent twice. A write that never left says so (`unsent`), and
 * only that one is safe to ask for again. Access that has ended closes Money (`check`).
 */
export function operationHandler(context: string, signal: AbortSignal, check: (write: boolean) => Promise<Check>, execute: Execute,
  respond: (message: object) => void, fail: () => void, role: Role = "ledger") {
  let latest = 0, pending = 0;
  return async (data: unknown) => {
    if (signal.aborted) return;
    if (!validRequest(data, role) || data.id <= latest || pending >= 32) return fail();
    const { id, method, path, body } = data;
    const write = method !== "GET";
    const failed = (error: string, unsent = false) => respond({ type: "response", id, status: 408, body: { error, ...(unsent && { unsent }) } });
    latest = id;
    pending++;
    try {
      const before = await check(write);
      if (signal.aborted || before === "lost") return;
      if (before === "unreachable") return write ? failed(unanswered.unsent, true) : failed(unanswered.read);
      const result = await execute(context, { method, path, ...(body !== undefined && { body }) }, signal, role).catch(() => null);
      if (signal.aborted) return;
      // a refused call may mean access has ended, which only Tern can say
      const after = await check(write || !result);
      if (signal.aborted || after === "lost") return;
      if (!result || after === "unreachable") return failed(write ? unanswered.unconfirmed : unanswered.read);
      respond({ type: "response", id, status: result.status, ...(result.body !== undefined && { body: result.body }) });
    } catch {
      if (!signal.aborted) fail();
    } finally {
      pending--;
    }
  };
}

const paths = {
  GET: /^\/(?:settings|attention|accounts(?:\/:id(?:\/(?:balances|holdings|values))?)?|activity(?:\/(?:sources|:id|transactions\/:id))?|budget\/:month(?:\/:id)?|categories|payees|rules|subscriptions|transactions(?:\/:id)?|fx\/convert|reports\/(?:net-worth|spending|income-expenses|cash-flow|spending-by-day))$/,
  POST: /^\/(?:accounts|categories|category-groups|payees(?:\/:id\/merge)?|transactions(?:\/link)?|budget\/:month\/(?:move|cover)|subscriptions(?:\/dismiss)?)$/,
  PUT: /^\/(?:accounts\/:id\/values|budget\/(?:goal|:month(?:\/:id)?))$/,
  PATCH: /^\/(?:transactions(?:\/:id)?|(?:accounts|categories|category-groups|payees|subscriptions)\/:id)$/,
  DELETE: /^\/(?:transactions(?:\/:id)?|(?:accounts|categories|category-groups|payees)\/:id)$/,
};

// What only a client Tern approved as owner (`tern money owner CODE`) may ask
// for: preferences, first-run setup, assistants, jobs, rules, imports and bank
// or broker connections. Tern's server checks the role again for each call.
const owner = /^\/(?:settings|setup(?:\/categories)?|mcp-tokens(?:\/:id)?|jobs(?:\/(?:[a-z0-9-]{1,64}|:id)\/run)?|fx\/(?:status|refresh)|rules(?:\/(?::id|test|apply))?|accounts\/:id\/(?:import|import-preview|schwab)|connections\/(?:enable-banking|ibkr|snaptrade)(?:\/(?:[a-z0-9-]{1,64}|:id)){0,3})$/;
export type Role = "owner" | "ledger";
const limits = { ledger: 64 * 1024, owner: 32 * 1024 * 1024 };

type Method = keyof typeof paths;
export type Operation = { method: Method; path: string; body?: unknown };
export type Reply = { status: number; body?: unknown };

function ownerQuery(query: string) {
  const params = new URLSearchParams(query);
  if (!params.size || params.size > 16) return false;
  for (const [key, value] of params) if (!/^[A-Za-z]{1,32}$/.test(key) || params.getAll(key).length !== 1 || value.includes("\0")) return false;
  return true;
}

function size(body: unknown) {
  try {
    return new TextEncoder().encode(JSON.stringify(body)).length;
  } catch {
    return Infinity;
  }
}

export function operation(input: unknown, role: Role = "ledger"): Operation | null {
  if (!input || typeof input !== "object" || Object.keys(input).some(k => !["type", "id", "path", "method", "body"].includes(k))) return null;
  const { method, path, body } = input as Operation;
  if (typeof method !== "string" || !Object.hasOwn(paths, method) || typeof path !== "string" || path.length > 4096 || /[#\\\x00-\x1f]/.test(path)) return null;
  const [route, query, extra] = path.split("?");
  if (extra !== undefined || !/^\/[a-z0-9/-]+$/.test(route)) return null;
  const shape = route.split("/").map(part => {
    if (/^[1-9]\d*$/.test(part) && Number.isSafeInteger(Number(part))) return ":id";
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(part)) return ":month";
    return part;
  }).join("/");
  if (body !== undefined && (method === "GET" || !body || typeof body !== "object" || size(body) > limits[role])) return null;
  if (!paths[method].test(shape) || (query !== undefined && route === "/settings")) {
    if (role !== "owner" || !owner.test(shape) || (query !== undefined && (method !== "GET" || !ownerQuery(query)))) return null;
    return { method, path, body };
  }
  if (query !== undefined) {
    if (method === "DELETE" && /^\/(?:categories|category-groups)\/[1-9]\d*$/.test(route)) {
      const target = /^transferTo=([1-9]\d*)$/.exec(query)?.[1];
      if (!target || !Number.isSafeInteger(Number(target))) return null;
    } else if (!query || method !== "GET" || route === "/settings") return null;
  }
  return { method, path, body };
}

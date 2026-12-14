const paths = {
  GET: /^\/(?:settings|attention|accounts(?:\/:id(?:\/(?:balances|holdings|values))?)?|activity(?:\/(?:sources|:id|transactions\/:id))?|budget\/:month(?:\/:id)?|categories|payees|rules|subscriptions|transactions(?:\/:id)?|fx\/convert|reports\/(?:net-worth|spending|income-expenses|cash-flow|spending-by-day))$/,
  POST: /^\/(?:accounts|categories|category-groups|payees(?:\/:id\/merge)?|transactions(?:\/link)?|budget\/:month\/(?:move|cover)|subscriptions(?:\/dismiss)?)$/,
  PUT: /^\/(?:accounts\/:id\/values|budget\/(?:goal|:month(?:\/:id)?))$/,
  PATCH: /^\/(?:transactions(?:\/:id)?|(?:accounts|categories|category-groups|payees|subscriptions)\/:id)$/,
  DELETE: /^\/(?:transactions(?:\/:id)?|(?:accounts|categories|category-groups|payees)\/:id)$/,
};

type Method = keyof typeof paths;
export type Operation = { method: Method; path: string; body?: unknown };
export type Reply = { status: number; body?: unknown };

export function operation(input: unknown): Operation | null {
  if (!input || typeof input !== "object" || Object.keys(input).some(k => !["type", "id", "path", "method", "body"].includes(k))) return null;
  const { method, path, body } = input as Operation;
  if (typeof method !== "string" || !Object.hasOwn(paths, method) || typeof path !== "string" || path.length > 4096 || /[#\\\x00-\x1f]/.test(path)) return null;
  const [route, query, extra] = path.split("?");
  if (extra !== undefined || !/^\/[a-z0-9/-]+$/.test(route)) return null;
  if (query !== undefined) {
    if (method === "DELETE" && /^\/(?:categories|category-groups)\/[1-9]\d*$/.test(route)) {
      const target = /^transferTo=([1-9]\d*)$/.exec(query)?.[1];
      if (!target || !Number.isSafeInteger(Number(target))) return null;
    } else if (!query || method !== "GET" || route === "/settings") return null;
  }
  if (body !== undefined && (method === "GET" || !body || typeof body !== "object")) return null;
  const shape = route.split("/").map(part => {
    if (/^[1-9]\d*$/.test(part) && Number.isSafeInteger(Number(part))) return ":id";
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(part)) return ":month";
    return part;
  }).join("/");
  return paths[method].test(shape) ? { method, path, body } : null;
}

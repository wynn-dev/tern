import type { Context, Hono } from "hono";
import { loadConfig } from "./config";
import { eventsBetween } from "./calendar-db";
import { listDevices, queryThreads } from "./db";
import { moneyTransport } from "./devices";
import { boundedJSON, moneyReady } from "./florin";
import { forgetMoney, money, type Subject } from "./money";
import { parseOperation } from "./money-operations";

type Search = { q: string; scopes: string[]; account?: string; context?: string };
function parse(body: unknown): Search | null {
  if (!body || typeof body !== "object" || Object.keys(body).some((k) => !["q", "scopes", "account", "context"].includes(k))) return null;
  const { q, scopes, account, context } = body as Partial<Search>;
  if (typeof q !== "string" || !q.trim() || q.length > 200 || q.includes("\0")) return null;
  if (!Array.isArray(scopes) || !scopes.length || new Set(scopes).size !== scopes.length || !scopes.every((s) => ["mail", "calendar", "money"].includes(s))) return null;
  if (account !== undefined && (typeof account !== "string" || !account.trim())) return null;
  if (context !== undefined && typeof context !== "string") return null;
  return { q: q.trim(), scopes, account, context };
}

function calendar(q: string, account?: string) {
  const now = Date.now(), day = 86400_000;
  const words = q.toLowerCase().split(/\s+/);
  const from = now - 30 * day, to = now + 365 * day;
  const calendar = eventsBetween(from, to, { account }).filter((e) => {
    if (e.start >= to || e.end <= from) return false;
    const text = `${e.summary} ${e.location} ${e.description}`.toLowerCase();
    return words.every((word) => text.includes(word));
  }).sort((a, b) => Math.abs(a.start - now) - Math.abs(b.start - now)).slice(0, 10);
  return { calendar, calendarRange: { from, to } };
}

const jsonOnly = (c: Context) => !new URL(c.req.url).search && /^application\/json(?:;|$)/i.test(c.req.header("content-type") ?? "");

export function registerSearch(app: Hono, demo: boolean, subject: (c: Context) => Subject | null) {
  const protectedAccess = (c: Context) => !demo && moneyTransport(c.req.raw, c.env, loadConfig());
  app.get("/api/money/status", async (c) => {
    if (demo || new URL(c.req.url).search) return c.json({ state: "unavailable" });
    if (!await protectedAccess(c)) return c.json({ state: "unavailable", reason: "transport" });
    const client = subject(c);
    const status = await money(client, c.req.raw.signal);
    if (client?.startsWith("session:") && (status.state === "unlinked" || status.state === "revoked") && loadConfig().personal === true) {
      return c.json({ state: status.state, personal: true });
    }
    if (client?.startsWith("device:") && (status.state === "unlinked" || status.state === "revoked") && "code" in status) {
      const device = listDevices().find(phone => `device:${phone.id}` === client);
      if (device) return c.json({ ...status, phone: { name: device.name, pairedAt: device.created_at } });
    }
    return c.json(!moneyReady() ? { ...status, reason: "adoption" } : status);
  });

  app.on("POST", ["/api/money/app", "/api/money/unlink"], async (c) => {
    if (!await protectedAccess(c)) return c.json({ state: "unavailable" }, 403);
    const client = subject(c);
    if (!client) return c.json({ state: "unlinked" }, 403);
    if (!jsonOnly(c)) return c.json({ error: "Expected JSON only" }, 400);
    const body = await boundedJSON(c.req.raw).catch(() => null);
    if (!body || Object.keys(body).length !== 1 || typeof body.context !== "string" || !body.context.trim()) return c.json({ error: "Expected link context" }, 400);
    if (c.req.path === "/api/money/unlink") {
      const state = forgetMoney(client, body.context);
      return c.json({ state }, state === "unlinked" ? 200 : 409);
    }
    const result = await money(client, c.req.raw.signal, { op: "asset" }, body.context);
    if (!("html" in result) || !result.html) return c.json(result, result.state === "unavailable" ? 503 : 403);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Content-Security-Policy", "default-src 'none'; sandbox; form-action 'none'; frame-ancestors 'none'");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Vary", "Accept-Encoding", { append: true });
    if (c.req.header("accept-encoding")?.split(",").some(value => value.trim().toLowerCase() === "gzip")) {
      c.header("Content-Type", "text/plain; charset=UTF-8");
      c.header("Content-Encoding", "gzip");
      return c.body(Bun.gzipSync(result.html, { level: 1 }));
    }
    return c.text(result.html);
  });

  app.post("/api/money/export", async (c) => {
    if (!await protectedAccess(c)) return c.json({ state: "unavailable" }, 403);
    if (!jsonOnly(c)) return c.json({ error: "Expected JSON only" }, 400);
    const body = await boundedJSON(c.req.raw).catch(() => null);
    if (!body || Object.keys(body).length !== 2 || typeof body.context !== "string" ||
      (body.kind !== "transactions" && body.kind !== "database")) return c.json({ error: "Invalid export" }, 400);
    const result = await money(subject(c), c.req.raw.signal, { op: "export", kind: body.kind }, body.context);
    if (!("file" in result) || result.file === undefined) return c.json({ state: result.state }, result.state === "revoked" ? 409 : 403);
    const csv = body.kind === "transactions";
    const date = new Date().toISOString().slice(0, 10);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Content-Type", csv ? "text/csv; charset=utf-8" : "application/vnd.sqlite3");
    c.header("Content-Disposition", `attachment; filename="${csv ? `money-transactions-${date}.csv` : `money-${date}.db`}"`);
    return c.body(typeof result.file === "string" ? result.file : result.file.slice());
  });

  app.post("/api/money/operation", async (c) => {
    if (!await protectedAccess(c)) return c.json({ state: "unavailable" }, 403);
    if (!jsonOnly(c)) return c.json({ error: "Expected JSON only" }, 400);
    const json = await boundedJSON(c.req.raw, 32 * 1024 * 1024).catch(() => null);
    const input = parseOperation(json);
    if (!input || (!input.operation.ownerOnly && Buffer.byteLength(JSON.stringify(json)) > 65536)) return c.json({ error: "Unsupported operation" }, 400);
    const headers = new Headers();
    for (const key of ["user-agent", "accept-language", "x-forwarded-for", "x-real-ip"]) {
      const value = c.req.header(key);
      if (value) headers.set(key, value);
    }
    const request = input.operation.path.startsWith("/api/connections/enable-banking") ? new Request(c.req.url, { headers }) : undefined;
    const result = await money(subject(c), c.req.raw.signal, { op: "request", ...input.operation, request }, input.context);
    if (!("reply" in result) || !result.reply) return c.json(result, result.state === "unavailable" ? 503 : 403);
    if (result.reply.status === 204) return c.body(null, 204);
    return c.json(result.reply.data, result.reply.status);
  });

  app.post("/api/search", async (c) => {
    if (!jsonOnly(c)) return c.json({ error: "Expected JSON only" }, 400);
    const input = parse(await boundedJSON(c.req.raw).catch(() => null));
    if (!input) return c.json({ error: "Bad search" }, 400);
    const { q, scopes, account, context } = input;
    const result = {
      ...(scopes.includes("mail") && { mail: queryThreads({ view: "all", q, account, limit: 10 }) }),
      ...(scopes.includes("calendar") && calendar(q, account)),
    };
    if (!scopes.includes("money")) return c.json(result);
    const group = await protectedAccess(c) ? await money(subject(c), c.req.raw.signal, { op: "search", q }, context) : { state: "unavailable" };
    return c.json({ ...result, money: { items: [], ...group } });
  });

  const missing = (c: Context) => c.json({ error: "Not found" }, 404);
  app.all("/api/money/*", missing);
  app.all("/api/search", missing);
}

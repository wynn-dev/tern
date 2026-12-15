import { operation, type Reply, type Role } from "./operation";
import { serverUrl } from "@/lib/pairing";
import type { Pairing } from "@/lib/session";
import type { CalEvent, Thread } from "@/lib/types";

export type Access =
  | { state: "linked"; context: string; role: Role; code?: string }
  | { state: "unlinked" | "revoked"; phone?: { name: string; pairedAt: number } }
  | { state: "unavailable"; unlinkContext?: string; reason?: "transport" | "adoption" };
export type ExportKind = "transactions" | "database";
export type Transaction = { kind: "transaction"; id: number; title: string; date: string; amount: number; currency: string };
export type Scope = "all" | "mail" | "calendar" | "money";
export type Groups = { mail: Thread[]; calendar: CalEvent[]; money: Transaction[] };
export type Request = (url: string, init: RequestInit) => Promise<Pick<Response, "ok" | "status" | "json"> & Partial<Pick<Response, "text" | "headers" | "arrayBuffer">>>;

export function protectedServer(server: string) {
  if (serverUrl(server) !== server) return false;
  const { protocol, hostname } = new URL(server);
  return protocol === "https:" || hostname === "localhost" || hostname === "[::1]" || hostname === "127.0.0.1" ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(hostname) || hostname.endsWith(".ts.net");
}

export function access(value: unknown): Access {
  const a = value as Partial<Access> | null;
  if (a?.state === "linked" && typeof a.context === "string" && a.context.trim()) {
    if (a.role === "owner") return { state: "linked", context: a.context, role: "owner" };
    // A ledger client's code in `tern money list`, so Money can name the exact `tern money owner` command.
    const code = typeof a.code === "string" && /^[a-f0-9]{12}$/.test(a.code) ? a.code : undefined;
    return { state: "linked", context: a.context, role: "ledger", ...(code && { code }) };
  }
  if (a?.state === "revoked" || a?.state === "unlinked") {
    const phone = a.phone;
    return { state: a.state, ...(typeof phone?.name === "string" && Number.isSafeInteger(phone.pairedAt) && { phone }) };
  }
  if (a?.state === "unavailable") {
    if (a.reason === "transport") return { state: "unavailable", reason: "transport" };
    const { reason, unlinkContext } = a;
    return { state: "unavailable", ...(reason === "adoption" && { reason }),
      ...(typeof unlinkContext === "string" && unlinkContext.trim() && { unlinkContext }) };
  }
  return { state: "unavailable" };
}

export function unlinkContext(status?: Access) {
  return status?.state === "linked" ? status.context : status?.state === "unavailable" ? status.unlinkContext : undefined;
}

export function transaction(t: Transaction) {
  return t?.kind === "transaction" && Number.isSafeInteger(t.id) && t.id > 0 && typeof t.title === "string" &&
    typeof t.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.date) && Number.isSafeInteger(t.amount) &&
    typeof t.currency === "string" && /^[A-Z]{3}$/.test(t.currency);
}

// An owner's sync, import or export can take minutes; Tern allows them ten.
const ownerWait = 10 * 60_000 + 10_000;
const exportTypes = { transactions: /^text\/csv(?:;|$)/i, database: /^application\/(?:vnd\.sqlite3|x-sqlite3|octet-stream)(?:;|$)/i };

/** The file name Tern gives an owner's export, as on the computer. */
export function exportName(kind: ExportKind, now = new Date()) {
  const date = now.toISOString().slice(0, 10);
  return kind === "database" ? `money-${date}.db` : `money-transactions-${date}.csv`;
}

const applications = new WeakMap<Pairing, { context: string; html: string }>();

export function transport(server: string, request: Request, refused: () => void, token: string | null, denied = new Set<string>(), pairing?: Pairing | null) {
  const protectedAddress = protectedServer(server);
  let verified: Extract<Access, { state: "linked" }> | undefined;
  async function read(path: string, signal: AbortSignal, body?: object, money = true, wait?: number): Promise<unknown> {
    if (serverUrl(server) !== server || (money && (!token || !protectedAddress)) || signal.aborted) throw new Error("Unavailable");
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    signal.addEventListener("abort", stop);
    const timeout = setTimeout(stop, wait ?? (path === "/api/money/app" ? 12000 : 5000));
    try {
      const response = await request(server + path, {
        method: body ? "POST" : "GET", credentials: "omit", redirect: "error", cache: "no-store", signal: ctl.signal,
        headers: { "Cache-Control": "no-store, no-cache", "X-Tern": "1", ...(token && { authorization: `Bearer ${token}` }), ...(body && { "Content-Type": "application/json" }) },
        body: body && JSON.stringify(body),
      });
      if (response.status === 401 && !ctl.signal.aborted) refused();
      if (ctl.signal.aborted) throw new Error();
      if (path === "/api/money/export") {
        const kind = (body as { kind: ExportKind }).kind;
        if (response.status !== 200 || !exportTypes[kind].test(response.headers?.get("content-type") ?? "") || !response.arrayBuffer) throw new Error();
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (ctl.signal.aborted) throw new Error();
        return bytes;
      }
      if (path === "/api/money/operation") {
        if (![200, 201, 204, 400, 404, 409, 422].includes(response.status)) throw new Error();
        const body = response.status === 204 ? undefined : await response.json();
        if (ctl.signal.aborted) throw new Error();
        return { status: response.status, body };
      }
      if (!response.ok) throw new Error();
      const app = path === "/api/money/app";
      if (app && (!/^text\/plain(?:;|$)/i.test(response.headers?.get("content-type") ?? "") ||
          !response.headers?.get("cache-control")?.includes("no-store"))) throw new Error();
      const data: unknown = app ? await response.text?.() : await response.json();
      if (ctl.signal.aborted) throw new Error();
      return data;
    } catch {
      throw new Error("Unavailable");
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", stop);
    }
  }
  return {
    async operation(context: string, input: unknown, signal: AbortSignal): Promise<Reply> {
      const readOnly = (input as { method?: unknown } | null)?.method === "GET";
      const current = readOnly && verified ? verified : await this.status(signal);
      if (current.state !== "linked" || current.context !== context) throw new Error("Unavailable");
      if (denied.has(context)) throw new Error("Unavailable");
      const op = operation(input, current.role);
      if (!op) return { status: 400, body: { error: "Unsupported operation" } };
      const reply = await read("/api/money/operation", signal, { context, ...op }, true, current.role === "owner" ? ownerWait : undefined);
      if (denied.has(context) || verified?.context !== context || verified.role !== current.role) throw new Error("Unavailable");
      return reply as Reply;
    },
    /** An owner's whole-ledger export, only for the grant still linked as owner, never kept by Tern's phone app. */
    async export(context: string, kind: ExportKind, signal: AbortSignal) {
      if (!Object.hasOwn(exportTypes, kind)) throw new Error("Unavailable");
      const current = await this.status(signal);
      if (current.state !== "linked" || current.context !== context || current.role !== "owner") throw new Error("Unavailable");
      const bytes = await read("/api/money/export", signal, { context, kind }, true, ownerWait);
      if (!(bytes instanceof Uint8Array) || denied.has(context)) throw new Error("Unavailable");
      return bytes;
    },
    async app(context: string, signal: AbortSignal) {
      if (!token || !protectedAddress || !context || denied.has(context) || signal.aborted) throw new Error("Unavailable");
      const cached = pairing && applications.get(pairing);
      if (cached?.context === context && verified?.context === context) return cached.html;
      const html = await read("/api/money/app", signal, { context });
      if (typeof html !== "string" || !html || html.length > 8 * 1024 * 1024 || denied.has(context)) throw new Error("Unavailable");
      if (pairing && verified?.context === context) applications.set(pairing, { context, html });
      return html;
    },
    async logout() {
      verified = undefined;
      if (pairing) applications.delete(pairing);
      if (token) await read("/api/logout", new AbortController().signal, {});
    },
    async unlink(context: string, signal: AbortSignal) {
      if (!token || !context) throw new Error("Unavailable");
      denied.add(context);
      if (pairing) applications.delete(pairing);
      const answer = access(await read("/api/money/unlink", signal, { context }));
      return answer.state === "unlinked";
    },
    async status(signal: AbortSignal): Promise<Access> {
      if (!token) return { state: "unlinked" };
      const status = access(await read("/api/money/status", signal));
      verified = status.state === "linked" && !denied.has(status.context) ? status : undefined;
      return status.state === "linked" && denied.has(status.context) ? { state: "unavailable", unlinkContext: status.context } : status;
    },
    async search(scope: keyof Groups, text: string, signal: AbortSignal, context?: string) {
      const q = text.trim();
      if (!q || q.length > 200 || (scope === "money" && (!token || !context || denied.has(context)))) throw new Error("Invalid search");
      const raw = await read("/api/search", signal, { q, scopes: [scope], ...(scope === "money" && { context }) }, scope === "money");
      const result = raw as { mail?: Thread[]; calendar?: CalEvent[]; money?: { items?: Transaction[] } };
      if (scope === "money") {
        const status = access(result.money);
        if (status.state !== "linked") return { status };
        if (status.context !== context || denied.has(status.context)) return { status: { state: "revoked" } as const };
        const items = result.money?.items;
        if (!Array.isArray(items) || !items.every(transaction)) throw new Error("Unavailable");
        return { money: items };
      }
      if (!Array.isArray(result[scope])) throw new Error("Unavailable");
      return scope === "mail" ? { mail: result.mail! } : { calendar: result.calendar! };
    },
  };
}

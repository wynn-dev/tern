import type { Thread } from "@/lib/api";
import { clearMoney } from "./lifecycle";
import type { Execute, Role } from "./operations";
import type { CalEvent } from "@/lib/calendar";

export type Access = { state: "linked"; context: string; role: Role; code?: string } | { state: "unlinked" | "revoked"; code?: string; personal?: boolean } |
  { state: "unavailable"; unlinkContext?: string; reason?: "transport" | "adoption" };
export type Transaction = { kind: "transaction"; id: number; title: string; date: string; amount: number; currency: string };
export type Scope = "mail" | "calendar" | "money";
export type LocalHits = { mail?: Thread[]; calendar?: CalEvent[] };
export const unavailable = { state: "unavailable" } as const;

// An owner's sync, import or export can take minutes; Tern allows them ten.
const ownerWait = 10 * 60_000 + 10_000;

async function send(path: string, signal: AbortSignal, body?: object, wait = 5000) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET", body: body && JSON.stringify(body),
    headers: { "X-Tern": "1", ...(body && { "Content-Type": "application/json" }) },
    mode: "same-origin", credentials: "same-origin", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(wait)]),
  });
  if (!signal.aborted && res.status === 401) clearMoney();
  return res;
}

async function request(path: string, signal: AbortSignal, body?: object) {
  const res = await send(path, signal, body);
  if (path === "/api/money/unlink" && res.status === 409) return { state: "revoked" };
  if (!res.ok) throw new Error("Unavailable");
  return res.json();
}

function access(value: Partial<Access> | null): Access {
  if (value?.state === "linked" && typeof value.context === "string" && value.context.trim()) {
    if (value.role === "owner") return { state: "linked", context: value.context, role: "owner" };
    // A ledger client's code in `tern money list`, so Money can name the exact `tern money owner` command.
    const code = typeof value.code === "string" && /^[a-f0-9]{12}$/.test(value.code) ? value.code : undefined;
    return { state: "linked", context: value.context, role: "ledger", ...(code && { code }) };
  }
  if (value?.state === "unlinked" || value?.state === "revoked") {
    const code = typeof value.code === "string" && /^[a-f0-9]{12}$/.test(value.code) ? value.code : undefined;
    return { state: value.state, ...(code && { code }), ...(value.personal === true && { personal: true }) };
  }
  if (value?.state === "unavailable") {
    if (value.reason === "transport") return { state: "unavailable", reason: "transport" };
    const { reason, unlinkContext } = value;
    return { state: "unavailable", ...(reason === "adoption" && { reason }),
      ...(typeof unlinkContext === "string" && unlinkContext.trim() && { unlinkContext }) };
  }
  return unavailable;
}

export async function status(signal: AbortSignal): Promise<Access> {
  return access(await request("/api/money/status", signal));
}

export async function unlink(context: string): Promise<"unlinked" | "revoked" | "unavailable"> {
  const result = await request("/api/money/unlink", new AbortController().signal, { context }).catch(() => unavailable);
  return result?.state === "unlinked" || result?.state === "revoked" ? result.state : "unavailable";
}

export async function searchLocal(q: string, scopes: ("mail" | "calendar")[], account: string | null, signal: AbortSignal): Promise<LocalHits> {
  const hits = await request("/api/search", signal, { q, scopes, account: account ?? undefined });
  const local: LocalHits = {};
  if (scopes.includes("mail")) local.mail = hits.mail.filter((t: Thread) => !account || t.account_id === account);
  if (scopes.includes("calendar")) local.calendar = hits.calendar.filter((e: CalEvent) => !account || e.account_id === account);
  return local;
}

export function validHit(t: Transaction) {
  return t?.kind === "transaction" && Number.isSafeInteger(t.id) && t.id > 0 && typeof t.title === "string" &&
    typeof t.date === "string" && /^\d{4}-\d\d-\d\d$/.test(t.date) && Number.isSafeInteger(t.amount) &&
    typeof t.currency === "string" && /^[A-Z]{3}$/.test(t.currency);
}

export async function searchMoney(q: string, context: string, signal: AbortSignal): Promise<Transaction[] | Access> {
  const { money } = await request("/api/search", signal, { q, scopes: ["money"], context });
  const grant = access(money);
  if (grant.state !== "linked") return grant;
  if (grant.context !== context) return { state: "revoked" };
  if (!Array.isArray(money.items) || !money.items.every(validHit)) return unavailable;
  return money.items;
}

let bundle: { context: string; html: string } | undefined;

export function forgetApplication() {
  bundle = undefined;
}

export async function application(context: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (bundle?.context === context) return bundle.html;
  const res = await send("/api/money/app", signal, { context });
  if (res.status !== 200 || !/^text\/plain(?:;|$)/i.test(res.headers.get("content-type") ?? "")) throw new Error("Unavailable");
  const html = await res.text();
  if (!html.trim() || html.length > 8 * 1024 * 1024) throw new Error("Unavailable");
  signal.throwIfAborted();
  bundle = { context, html };
  return html;
}

export const executeOperation: Execute = async (context, { method, path, body }, signal, role) => {
  const res = await send("/api/money/operation", signal, { context, method, path, body }, role === "owner" ? ownerWait : 5000);
  if (res.status === 204) return { status: 204 };
  if (![200, 201, 400, 404, 409, 422].includes(res.status) || !/^application\/json(?:;|$)/i.test(res.headers.get("content-type") ?? "")) {
    throw new Error("Unavailable");
  }
  return { status: res.status, body: await res.json() };
};

export type ExportKind = "transactions" | "database";
const exportTypes = { transactions: /^text\/csv(?:;|$)/i, database: /^application\/(?:vnd\.sqlite3|x-sqlite3|octet-stream)(?:;|$)/i };

/** An owner's whole-ledger export, saved by the browser under Tern's own name for it. */
export async function exportLedger(context: string, kind: ExportKind, signal: AbortSignal) {
  const res = await send("/api/money/export", signal, { context, kind }, ownerWait);
  if (res.status !== 200 || !exportTypes[kind].test(res.headers.get("content-type") ?? "")) throw new Error("Unavailable");
  const blob = await res.blob();
  const date = new Date().toISOString().slice(0, 10);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = kind === "database" ? `money-${date}.db` : `money-transactions-${date}.csv`;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

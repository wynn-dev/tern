import type { Thread } from "@/lib/api";
import { clearMoney } from "./lifecycle";
import type { Execute } from "./operations";
import type { CalEvent } from "@/lib/calendar";

export type Access = { state: "linked"; context: string } | { state: "unlinked" | "revoked"; code?: string } |
  { state: "unavailable"; unlinkContext?: string; reason?: "transport" };
export type Transaction = { kind: "transaction"; id: number; title: string; date: string; amount: number; currency: string };
export type Scope = "mail" | "calendar" | "money";
export type LocalHits = { mail?: Thread[]; calendar?: CalEvent[] };
export const unavailable = { state: "unavailable" } as const;

async function send(path: string, signal: AbortSignal, body?: object) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET", body: body && JSON.stringify(body),
    headers: { "X-Tern": "1", ...(body && { "Content-Type": "application/json" }) },
    mode: "same-origin", credentials: "same-origin", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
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
  if (value?.state === "linked" && typeof value.context === "string" && value.context.trim()) return { state: "linked", context: value.context };
  if (value?.state === "unlinked" || value?.state === "revoked") {
    const code = typeof value.code === "string" && /^[a-f0-9]{12}$/.test(value.code) ? value.code : undefined;
    return { state: value.state, ...(code && { code }) };
  }
  if (value?.state === "unavailable") {
    if (value.reason === "transport") return { state: "unavailable", reason: "transport" };
    if (typeof value.unlinkContext === "string" && value.unlinkContext.trim()) {
      return { state: "unavailable", unlinkContext: value.unlinkContext };
    }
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

export async function application(context: string, signal: AbortSignal) {
  const res = await send("/api/money/app", signal, { context });
  if (res.status !== 200 || !/^text\/plain(?:;|$)/i.test(res.headers.get("content-type") ?? "")) throw new Error("Unavailable");
  const html = await res.text();
  if (!html.trim() || html.length > 8 * 1024 * 1024) throw new Error("Unavailable");
  return html;
}

export const executeOperation: Execute = async (context, { method, path, body }, signal) => {
  const res = await send("/api/money/operation", signal, { context, method, path, body });
  if (res.status === 204) return { status: 204 };
  if (![200, 201, 400, 404, 409, 422].includes(res.status) || !/^application\/json(?:;|$)/i.test(res.headers.get("content-type") ?? "")) {
    throw new Error("Unavailable");
  }
  return { status: res.status, body: await res.json() };
};

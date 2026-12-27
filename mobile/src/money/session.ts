import type { QueryClient, QueryFilters } from "@tanstack/react-query";
import type { Pairing } from "@/lib/session";
import { protectedServer, transport } from "./transport";
import type { createAccess } from "./access";
import type { Transaction, TransactionPatch } from "../../../money/src/shared/types";
import { homeReads, type Api } from "./data";
import { checkEntries } from "./ledger";
import type { Role } from "./operation";

/** An answer that refuses what was asked. `current` is the entry as it is now, when it changed since it was read. */
export class Refused extends Error {
  constructor(message: string, readonly status: number, readonly current?: Transaction) {
    super(message);
  }
}

const EXPECTED = ["accountId", "date", "amount", "notes", "status", "categoryId", "payeeId", "transferId", "transferAccountId", "transferAmount"] as const;

/**
 * Saves a change to one entry, only if it's still as `row` was read: a change made elsewhere is refused with the entry as
 * it is now, and nothing is written. Tern checks as it writes when it can (`checked`); an older one is read just before.
 */
export async function saveEntry(api: Api, checked: boolean, row: Transaction, patch: TransactionPatch) {
  const path = `/transactions/${row.id}`;
  if (checked) return api<Transaction>(path, { method: "PATCH", body: { ...patch, expected: Object.fromEntries(EXPECTED.map(key => [key, row[key]])) } });
  const current = await api<Transaction>(path);
  try { checkEntries([row], [current]); } catch { throw new Refused("This entry changed since you opened it.", 409, current); }
  return api<Transaction>(path, { method: "PATCH", body: patch });
}

/** Everything read is read again, but `except`: a page's own check that asks for the rest to be read. */
export async function refreshMoney(client: QueryClient, except?: string) {
  const sections: QueryFilters = { predicate: ({ queryKey: [name] }) => name !== "bank-return" && name !== except };
  await client.cancelQueries(sections);
  await client.invalidateQueries(sections);
}

export function endMoneyAccess(pairing: Pairing | null) {
  if (!pairing?.token || !pairing.deviceId || !protectedServer(pairing.server)) return;
  const { server, token } = pairing;
  void import("expo/fetch").then(({ fetch }) => transport(server, fetch, () => {}, token).logout()).catch(() => {});
}

export type Session = ReturnType<typeof moneySession>;

export function moneySession(access: Pick<ReturnType<typeof createAccess>, "store" | "api" | "refresh">, context: string, role: Role, invalidate: () => void) {
  const controller = new AbortController();
  const signal = controller.signal;
  const current = () => {
    const now = access.store.getState().access;
    return !signal.aborted && now?.state === "linked" && now.context === context && now.role === role;
  };
  const active = () => current() && !access.store.getState().suspended;
  let generation = 0;
  const guard = () => {
    const start = generation;
    return (verified: Role) => start === generation && verified === role && active();
  };
  const pending = new Set<() => void>();
  const release = () => {
    for (const proceed of pending) proceed();
    pending.clear();
  };
  const ready = async () => {
    if (current() && !active()) await new Promise<void>(resolve => pending.add(() => resolve()));
    if (!active()) throw new Error("Money has closed.");
  };
  const changesLedger = (path: string, method = "GET") => method !== "GET" && !/\/(import-preview|rules\/test)$/.test(path);
  const api: Api = async <T>(path: string, { method = "GET", body }: Parameters<Api>[1] = {}, cancel?: AbortSignal) => {
    if (!active() || cancel?.aborted) throw new Error("Money is not active.");
    const request = new AbortController();
    const stop = () => request.abort();
    signal.addEventListener("abort", stop);
    cancel?.addEventListener("abort", stop);
    try {
      const reply = await access.api.operation(context, { method, path, body }, request.signal, guard()).catch(async () => {
        if (!request.signal.aborted && active()) await access.refresh();
        throw new Error(method === "GET" ? "Couldn’t load this from Tern." : "Couldn’t confirm the change. Check the entry before trying again.");
      });
      await ready();
      if (request.signal.aborted) throw new Error("Request cancelled.");
      if (reply.status >= 400) {
        const { error, current } = (reply.body ?? {}) as { error?: unknown; current?: Transaction };
        throw new Refused(typeof error === "string" && error !== "Operation refused" ? error : "Check the details and try again.", reply.status, reply.status === 409 ? current : undefined);
      }
      if (changesLedger(path, method)) invalidate();
      return reply.body as T;
    } finally {
      signal.removeEventListener("abort", stop);
      cancel?.removeEventListener("abort", stop);
    }
  };
  function forActivation(): Api {
    const allowed = guard();
    return async (path, init, cancel) => {
      if (changesLedger(path, init?.method) && !allowed(role)) throw new Error("Money was interrupted. Check the details and try again.");
      return api(path, init, cancel);
    };
  }
  function prefetchHome(client: QueryClient, now = new Date()) {
    if (!active()) return;
    const localDay = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    for (const path of Object.values(homeReads(localDay, role === "owner"))) {
      if (path) void client.prefetchQuery({ queryKey: [path], queryFn: ({ signal }) => api(path, undefined, signal) });
    }
  }
  return { api, active, ready, signal, guard, forActivation, prefetchHome, watch() {
    const unsubscribe = access.store.subscribe((state, last) => {
      if (state.suspended && !last.suspended) generation++;
      if (!current()) controller.abort();
      if (signal.aborted || active()) release();
    });
    return () => { unsubscribe(); controller.abort(); release(); };
  } };
}

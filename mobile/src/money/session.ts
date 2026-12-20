import type { QueryClient, QueryFilters } from "@tanstack/react-query";
import type { Pairing } from "@/lib/session";
import { protectedServer, transport } from "./transport";
import type { createFind } from "./find";
import { homeReads, type Api } from "./data";
import type { Role } from "./operation";

export async function refreshMoney(client: QueryClient) {
  const sections: QueryFilters = { predicate: query => query.queryKey[0] !== "bank-return" };
  await client.cancelQueries(sections);
  await client.invalidateQueries(sections);
}

export function endMoneyAccess(pairing: Pairing | null) {
  if (!pairing?.token || !pairing.deviceId || !protectedServer(pairing.server)) return;
  const { server, token } = pairing;
  void import("expo/fetch").then(({ fetch }) => transport(server, fetch, () => {}, token).logout()).catch(() => {});
}

export function moneySession(find: ReturnType<typeof createFind>, context: string, role: Role, invalidate: () => void) {
  const controller = new AbortController();
  const signal = controller.signal;
  const current = () => {
    const { screen, access } = find.store.getState();
    return !signal.aborted && screen.kind === "money" && access?.state === "linked" && access.context === context && access.role === role;
  };
  const active = () => current() && !find.store.getState().suspended;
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
      const reply = await find.api.operation(context, { method, path, body }, request.signal, guard()).catch(async () => {
        if (!request.signal.aborted && active()) await find.refresh();
        throw new Error(method === "GET" ? "Couldn’t load this from Tern." : "Couldn’t confirm the change. Check the entry before trying again.");
      });
      await ready();
      if (request.signal.aborted) throw new Error("Request cancelled.");
      if (reply.status >= 400) {
        const message = (reply.body as { error?: unknown })?.error;
        throw new Error(typeof message === "string" && message !== "Operation refused" ? message : "Check the details and try again.");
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
    const unsubscribe = find.store.subscribe((state, last) => {
      if (state.suspended && !last.suspended) generation++;
      if (!current()) controller.abort();
      if (signal.aborted || active()) release();
    });
    return () => { unsubscribe(); controller.abort(); release(); };
  } };
}

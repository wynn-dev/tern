import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { homeReads } from "./data";
import { createFind } from "./find";
import { moneySession, refreshMoney } from "./session";
import { transport, type Access } from "./transport";

const server = "https://phone.example.test:8543/tern";
const linked = { state: "linked", role: "owner", context: "synthetic" } as const;
const edit = { method: "PATCH", body: { notes: "Lunch" } } as const;

test("Home loads alongside settings only for the verified role and reuses only matching ledger dates", async () => {
  for (const role of ["ledger", "owner"] as const) {
    const calls: string[] = [];
    const settings = Promise.withResolvers<void>();
    const api = transport(server, async (url, init) => {
      if (url.endsWith("/status")) return Response.json({ ...linked, role });
      const { method, path } = JSON.parse(String(init.body));
      calls.push(`${method} ${path}`);
      if (path === "/settings") await settings.promise;
      return Response.json({ path });
    }, () => {}, "synthetic-phone");
    const find = createFind(api, "money");
    await find.resume();
    const session = moneySession(find, linked.context, role, () => {});
    const close = session.watch();
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } });
    const now = new Date(2026, 11, 1, 0, 5);
    const pending = session.api("/settings");
    session.prefetchHome(client, now);
    const account = await client.fetchQuery({ queryKey: ["/accounts"], queryFn: () => session.api("/accounts") });
    expect(account).toEqual({ path: "/accounts" });
    expect(calls.filter(call => call === "GET /accounts")).toHaveLength(1);
    expect(calls.filter(call => call.startsWith("GET /connections/"))).toHaveLength(role === "owner" ? 3 : 0);
    expect(calls).toHaveLength(role === "owner" ? 12 : 9);
    expect(calls).toContain("GET /budget/2026-12");
    settings.resolve();
    await pending;
    const priorDay = homeReads("2026-11-30", role === "owner");
    for (const path of [priorDay.spending, priorDay.budget, priorDay.netWorth]) {
      expect(client.getQueryData([path])).toBeUndefined();
    }
    client.clear();
    find.suspend();
    session.prefetchHome(client, now);
    expect(client.getQueryCache().getAll()).toHaveLength(0);
    close();
  }
});

test("a refresh replaces earlier reads, even if a stale reply arrives last, without replaying consent", async () => {
  const client = new QueryClient();
  const stale = Promise.withResolvers<number>();
  const consent = Promise.withResolvers<number>();
  const queryKey = ["/accounts"];
  let requests = 0;
  const observer = new QueryObserver(client, { queryKey, initialData: 1, queryFn: () => ++requests === 1 ? stale.promise : Promise.resolve(3) });
  const stop = observer.subscribe(() => {});
  const pending = client.fetchQuery({ queryKey: ["bank-return", "test"], queryFn: () => consent.promise });
  await refreshMoney(client);
  stale.resolve(2);
  consent.resolve(4);
  expect(await pending).toBe(4);
  expect(requests).toBe(2);
  expect(client.getQueryData(queryKey)).toBe(3);
  stop();
  client.clear();
});

async function fixture() {
  let access: Access = linked;
  const calls: string[] = [];
  let invalidations = 0;
  let gate: Promise<void> | undefined;
  const api = transport(server, async (url, init) => {
    calls.push(url);
    const wait = gate;
    gate = undefined;
    await wait;
    if (init.signal?.aborted) throw new Error("Cancelled");
    return Response.json(url.endsWith("/status") ? access : { saved: true });
  }, () => find.exit(), "synthetic-phone");
  const find = createFind(api, "money");
  await find.resume();
  find.editor({ editorId: 9, dirty: true });
  const session = moneySession(find, linked.context, linked.role, () => invalidations++);
  const close = session.watch();
  return { session, find, close, calls, invalidations: () => invalidations, set: (value: Access) => { access = value; },
    pause: () => { const pending = Promise.withResolvers<void>(); gate = pending.promise; return pending; } };
}

test("a grant-scoped read uses the protected custom port directly, without loading a document", async () => {
  const { session, find, close, pause, calls } = await fixture();
  const request = pause();
  let shown = false;
  const read = session.api("/accounts").then(() => { shown = true; });
  find.suspend();
  request.resolve();
  await new Promise(resolve => setImmediate(resolve));
  expect(shown).toBe(false);
  expect(calls).toEqual([`${server}/api/money/status`, `${server}/api/money/operation`]);
  await find.resume();
  await read;
  expect(shown).toBe(true);
  expect(find.store.getState().editor).toEqual({ id: 9, dirty: true });
  close();
});

test("suspending during write preflight cancels the unsent edit even after a successful resume", async () => {
  const { session, find, close, pause, calls } = await fixture();
  const request = pause();
  const write = session.api("/transactions/9", edit);
  find.suspend();
  await expect(session.api("/transactions/9", edit)).rejects.toThrow("not active");
  await find.resume();
  request.resolve();
  await expect(write).rejects.toThrow("confirm");
  expect(calls.every(url => url.endsWith("/status"))).toBe(true);
  close();
});

test("an earlier confirmation or a multi-step save cannot start its write after suspension", async () => {
  const { session, find, close, pause, calls } = await fixture();
  const api = session.forActivation();
  const gate = pause();
  const save = api("/transactions/9").then(() => api("/transactions/9", edit));
  find.suspend();
  await find.resume();
  gate.resolve();
  await expect(save).rejects.toThrow("interrupted");
  await expect(api("/transactions/9", edit)).rejects.toThrow("interrupted");
  expect(calls.filter(url => url.endsWith("/operation"))).toHaveLength(1);
  await session.forActivation()("/transactions/9", edit);
  expect(calls.filter(url => url.endsWith("/operation"))).toHaveLength(2);
  close();
});

test("failed revalidation, role change, revoke and context rotation destroy drafts and refuse pending work", async () => {
  for (const changed of [{ ...linked, role: "ledger" }, { ...linked, context: "new" }, { state: "unavailable" }, { state: "revoked" }] as const) {
    const { session, find, close, set, calls } = await fixture();
    set(changed);
    await expect(session.api("/transactions/9", edit)).rejects.toThrow();
    expect(session.signal.aborted).toBe(true);
    expect(find.store.getState().editor).toBeUndefined();
    expect(calls.every(url => url.endsWith("/status"))).toBe(true);
    close();
  }
});

test("one edit invalidates once; logout aborts later reads without replaying the edit", async () => {
  const { session, find, invalidations, pause, calls, close } = await fixture();
  await session.api("/transactions/9", edit);
  expect(invalidations()).toBe(1);
  const request = pause();
  const read = session.api("/transactions/9");
  find.exit();
  request.resolve();
  await expect(read).rejects.toThrow();
  expect(calls.filter(url => url.endsWith("/operation"))).toHaveLength(2);
  expect(session.signal.aborted).toBe(true);
  close();
});

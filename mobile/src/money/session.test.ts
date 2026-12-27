import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createAccess } from "./access";
import { homeReads } from "./data";
import { deletion } from "./ledger";
import { moneySession, refreshMoney, saveEntry } from "./session";
import { transport, type Access } from "./transport";
import type { Transaction } from "../../../money/src/shared/types";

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
    const money = createAccess(api);
    await money.resume();
    const session = moneySession(money, linked.context, role, () => {});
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
    money.suspend();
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
  }, () => money.exit(), "synthetic-phone");
  const money = createAccess(api);
  await money.resume();
  const session = moneySession(money, linked.context, linked.role, () => invalidations++);
  const close = session.watch();
  return { session, money, close, calls, invalidations: () => invalidations, set: (value: Access) => { access = value; },
    pause: () => { const pending = Promise.withResolvers<void>(); gate = pending.promise; return pending; } };
}

test("a grant-scoped read uses the protected custom port directly, and an answer to a hidden Money waits", async () => {
  const { session, money, close, pause, calls } = await fixture();
  const request = pause();
  let shown = false;
  const read = session.api("/accounts").then(() => { shown = true; });
  money.suspend();
  request.resolve();
  await new Promise(resolve => setImmediate(resolve));
  expect(shown).toBe(false);
  expect(calls).toEqual([`${server}/api/money/status`, `${server}/api/money/operation`]);
  await money.resume();
  await read;
  expect(shown).toBe(true);
  close();
});

test("suspending during write preflight cancels the unsent edit even after a successful resume", async () => {
  const { session, money, close, pause, calls } = await fixture();
  const request = pause();
  const write = session.api("/transactions/9", edit);
  money.suspend();
  await expect(session.api("/transactions/9", edit)).rejects.toThrow("not active");
  await money.resume();
  request.resolve();
  await expect(write).rejects.toThrow("confirm");
  expect(calls.every(url => url.endsWith("/status"))).toBe(true);
  close();
});

test("an earlier confirmation or a multi-step save cannot start its write after suspension", async () => {
  const { session, money, close, pause, calls } = await fixture();
  const api = session.forActivation();
  const gate = pause();
  const save = api("/transactions/9").then(() => api("/transactions/9", edit));
  money.suspend();
  await money.resume();
  gate.resolve();
  await expect(save).rejects.toThrow("interrupted");
  await expect(api("/transactions/9", edit)).rejects.toThrow("interrupted");
  expect(calls.filter(url => url.endsWith("/operation"))).toHaveLength(1);
  await session.forActivation()("/transactions/9", edit);
  expect(calls.filter(url => url.endsWith("/operation"))).toHaveLength(2);
  close();
});

test("role change, revoke and context rotation end the session and refuse pending work; no answer refuses it and waits", async () => {
  for (const changed of [{ ...linked, role: "ledger" }, { ...linked, context: "new" }, { state: "revoked" }, { state: "unavailable" }] as const) {
    const { session, money, close, set, calls } = await fixture();
    set(changed);
    await expect(session.api("/transactions/9", edit)).rejects.toThrow();
    expect(session.active()).toBe(false);
    expect(session.signal.aborted).toBe(changed.state !== "unavailable");
    expect(calls.every(url => url.endsWith("/status"))).toBe(true);
    if (changed.state === "unavailable") {
      // the same access again: it goes on, and the refused edit isn't sent for it
      set(linked);
      await money.refresh();
      expect(session.active()).toBe(true);
      expect(calls.every(url => url.endsWith("/status"))).toBe(true);
    }
    close();
  }
});

test("one edit invalidates once; logout aborts later reads without replaying the edit", async () => {
  const { session, money, invalidations, pause, calls, close } = await fixture();
  await session.api("/transactions/9", edit);
  expect(invalidations()).toBe(1);
  const request = pause();
  const read = session.api("/transactions/9");
  money.exit();
  request.resolve();
  await expect(read).rejects.toThrow();
  expect(calls.filter(url => url.endsWith("/operation"))).toHaveLength(2);
  expect(session.signal.aborted).toBe(true);
  close();
});

const row = { id: 9, accountId: 1, accountName: "Current", date: "2026-12-01", amount: -1250, notes: "", status: "cleared", categoryId: 3, categoryName: "Travel",
  payeeId: 4, payeeName: "Trainline", transferId: null, transferAccountId: null, transferAmount: null } as unknown as Transaction;

test("a save says what it was made on, for a Tern that can check it, and is sent once", async () => {
  const sent: unknown[] = [];
  const api = (async (path: string, init: unknown) => { sent.push([path, init]); return row; }) as never;
  await saveEntry(api, true, row, { notes: "Lunch" });
  expect(sent).toEqual([["/transactions/9", { method: "PATCH", body: { notes: "Lunch", expected: {
    accountId: 1, date: "2026-12-01", amount: -1250, notes: "", status: "cleared", categoryId: 3, payeeId: 4, transferId: null, transferAccountId: null, transferAmount: null,
  } } }]]);
});

test("a refused save keeps what the entry is now, and isn't sent again without the check", async () => {
  const now = { ...row, notes: "Shared with Priya" };
  const sent: unknown[] = [];
  const money = createAccess(transport(server, async (url, init) => {
    if (url.endsWith("/status")) return Response.json({ ...linked, checkedSave: true });
    sent.push(JSON.parse(String(init.body)));
    return Response.json({ error: "This entry changed since you opened it.", current: now }, { status: 409 });
  }, () => {}, "synthetic-phone"));
  await money.resume();
  const session = moneySession(money, linked.context, linked.role, () => { throw new Error("nothing changed"); });
  expect(money.store.getState().access).toMatchObject({ checkedSave: true });
  const refusal = await saveEntry(session.api, true, row, { notes: "Lunch" }).catch(reason => reason);
  expect(refusal).toMatchObject({ message: "This entry changed since you opened it.", status: 409, current: now });
  expect(sent).toHaveLength(1);
});

test("a confirmed delete whose answer is lost is sent once, and isn't said to have failed", async () => {
  const sent: string[] = [];
  const money = createAccess(transport(server, async (url, init) => {
    if (url.endsWith("/status")) return Response.json({ ...linked, checkedDelete: true });
    sent.push(String(init.body));
    throw new TypeError("Network request failed");
  }, () => {}, "synthetic-phone"));
  await money.resume();
  const session = moneySession(money, linked.context, linked.role, () => {});
  const plan = await deletion(session.api, [row], linked.role, true);
  await expect(plan.commit()).rejects.toThrow("Couldn’t confirm the change");
  expect(sent).toHaveLength(1);
});

test("an older Tern is read just before the save, which isn't sent when the entry changed", async () => {
  for (const now of [row, { ...row, notes: "Shared with Priya" }]) {
    const sent: string[] = [];
    const api = (async (path: string, init?: { method: string }) => { sent.push(`${init?.method ?? "GET"} ${path}`); return now; }) as never;
    const answer = await saveEntry(api, false, row, { notes: "Lunch" }).catch(reason => reason);
    if (now === row) expect(sent).toEqual(["GET /transactions/9", "PATCH /transactions/9"]);
    else {
      expect(sent).toEqual(["GET /transactions/9"]);
      expect(answer).toMatchObject({ status: 409, current: now });
    }
  }
});

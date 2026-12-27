import { expect, jest, test } from "bun:test";
import type { Transaction } from "../../../money/src/shared/types";
import { createHost } from "./host";
import { transport, type Access } from "./transport";

const server = "https://phone.example.test:8543/tern";
const linked = { state: "linked", role: "owner", context: "synthetic" } as const;
const tick = () => new Promise(resolve => setImmediate(resolve));
const row = { id: 9, accountId: 1, accountName: "Current", date: "2026-12-01", amount: -1250, notes: "", status: "cleared", categoryId: 3, categoryName: "Travel",
  payeeId: 4, payeeName: "Trainline", transferId: null, transferAccountId: null, transferAmount: null } as unknown as Transaction;
const form = { accountId: 1, notes: "", payee: { name: "Trainline" } } as unknown as Parameters<ReturnType<typeof createHost>["drafts"]["begin"]>[1];

/** Money as the app holds it: `money` is whether a Money screen shows. */
async function fixture() {
  let status: Access = linked;
  const calls: string[] = [];
  const host = createHost(transport(server, async (url, init) => {
    calls.push(url.endsWith("/status") ? "status" : `${JSON.parse(String(init.body)).method} ${JSON.parse(String(init.body)).path}`);
    return url.endsWith("/status") ? Response.json(status) : Response.json({});
  }, () => {}, "synthetic-phone"));
  const leave = host.show();
  await tick();
  return {
    host, calls, leave, set(next: Access) { status = next; },
    /** A note half typed, as the editor holds it; `park` is the editor going. */
    typing(notes = "Lunch wi") {
      host.drafts.open({ row });
      host.drafts.begin(row.id, form);
      host.drafts.change(row.id, { notes });
    },
    park: () => host.drafts.park(row.id),
    note: () => host.drafts.find(row.id)?.form?.notes,
    writes: () => calls.filter(call => /^(PATCH|POST|PUT|DELETE)/.test(call)),
  };
}

test("an edit half typed is there after Mail and back, and was never written", async () => {
  const d = await fixture();
  const { grant } = d.host.grants.getState();
  d.typing(); d.park(); d.leave();
  await tick();
  const back = d.host.show();
  await tick();
  expect(d.note()).toBe("Lunch wi");
  d.host.drafts.open({ row });
  expect(d.host.drafts.find(row.id)).toMatchObject({ open: true, form: { notes: "Lunch wi" }, base: { notes: "" } });
  // the same access: its data and its list are as they were too
  expect(d.host.grants.getState().grant).toBe(grant!);
  expect(d.writes()).toEqual([]);
  back(); d.host.end();
});

test("nothing typed leaves nothing waiting", async () => {
  const d = await fixture();
  d.host.drafts.open({ row }); d.host.drafts.begin(row.id, form); d.park();
  expect(d.host.drafts.find(row.id)).toBeUndefined();
  d.typing(""); d.park();
  expect(d.host.drafts.find(row.id)).toBeUndefined();
  d.host.end();
});

test("another role, another grant, revoking and unlinking each drop the edit, the data and the session; no answer keeps them", async () => {
  for (const [change, kept] of [
    [{ ...linked, role: "ledger" }, false], [{ ...linked, context: "new" }, false], [{ state: "revoked" }, false], [{ state: "unlinked" }, false], [{ state: "unavailable" }, true],
  ] as const) {
    const d = await fixture();
    const { grant } = d.host.grants.getState();
    grant!.client.setQueryData(["/accounts"], [{ id: 1 }]);
    d.typing(); d.park();
    d.set(change as Access);
    await d.host.access.refresh();
    expect(d.note()).toBe(kept ? "Lunch wi" : undefined);
    expect(grant!.session.signal.aborted).toBe(!kept);
    expect(grant!.client.getQueryData(["/accounts"])).toEqual(kept ? [{ id: 1 }] : undefined);
    // kept is not shown: the bar and the pages wait for the same access
    expect(d.host.access.store.getState().suspended).toBe(kept);
    expect(d.writes()).toEqual([]);
    d.host.end();
  }
});

test("put away and back, the same access is checked before the edit shows; changed meanwhile, the edit is gone", async () => {
  for (const same of [true, false]) {
    const d = await fixture();
    d.typing(); d.park();
    d.host.foreground(false);
    expect(d.host.access.store.getState().suspended).toBe(true);
    if (!same) d.set({ ...linked, context: "new" });
    d.host.foreground(true);
    expect(d.host.access.store.getState().suspended).toBe(true);
    await tick();
    expect(d.host.access.store.getState().suspended).toBe(false);
    expect(d.note()).toBe(same ? "Lunch wi" : undefined);
    d.host.end();
  }
});

test("signing out ends the edit, the search and the access at once", async () => {
  const d = await fixture();
  d.typing(); d.park();
  d.host.find.edit("ticketmaster");
  d.host.end();
  expect(d.note()).toBeUndefined();
  expect(d.host.find.store.getState().text).toBe("");
  expect(d.host.access.store.getState().access).toBeUndefined();
  d.calls.length = 0;
  d.host.show();
  await tick();
  expect(d.calls).toEqual([]);
});

test("access is checked while Money shows or an edit waits, and not otherwise", async () => {
  jest.useFakeTimers();
  try {
    const flush = async () => { for (let at = 0; at < 12; at++) await Promise.resolve(); };
    const calls: string[] = [];
    const host = createHost(transport(server, async url => { calls.push(url); return Response.json(linked); }, () => {}, "synthetic-phone"));
    const seconds = async (n: number) => { calls.length = 0; for (let at = 0; at < n; at++) { jest.advanceTimersByTime(1000); await flush(); } return calls.length; };
    const leave = host.show();
    await flush();
    expect(await seconds(9)).toBeGreaterThanOrEqual(2);
    leave();
    await flush();
    expect(await seconds(12)).toBe(0);
    expect(host.access.store.getState().suspended).toBe(true);
    const back = host.show();
    await flush();
    host.drafts.open({ row }); host.drafts.begin(row.id, form); host.drafts.change(row.id, { notes: "Lunch" }); host.drafts.park(row.id);
    back();
    await flush();
    expect(await seconds(9)).toBeGreaterThanOrEqual(2);
    expect(host.access.store.getState().suspended).toBe(false);
    host.end();
    expect(await seconds(9)).toBe(0);
  } finally { jest.useRealTimers(); }
});

test("a refused save leaves the edit as it was; a saved one is over, even with its editor gone", async () => {
  const d = await fixture();
  d.typing();
  await expect(d.host.drafts.save(row.id, async () => { throw new Error("changed"); })).rejects.toThrow("changed");
  expect(d.host.drafts.find(row.id)).toMatchObject({ saving: false, form: { notes: "Lunch wi" } });
  const written = Promise.withResolvers<void>();
  let writes = 0;
  const saving = d.host.drafts.save(row.id, () => { writes++; return written.promise; });
  // tapped twice, it's one save
  await d.host.drafts.save(row.id, async () => { writes++; });
  d.park();
  expect(d.host.drafts.find(row.id)).toMatchObject({ saving: true, open: false });
  written.resolve();
  await saving;
  expect(writes).toBe(1);
  expect(d.host.drafts.find(row.id)).toBeUndefined();
  d.host.end();
});

test("nothing typed is taken in while a save is on its way, so none of it is lost; refused, typing goes on", async () => {
  const d = await fixture();
  d.typing("Lunch");
  const answer = Promise.withResolvers<void>();
  const saving = d.host.drafts.save(row.id, () => answer.promise);
  d.host.drafts.change(row.id, { notes: "Lunch for two" });
  expect(d.note()).toBe("Lunch");
  answer.reject(new Error("changed"));
  await expect(saving).rejects.toThrow("changed");
  d.host.drafts.change(row.id, { notes: "Lunch for two" });
  expect(d.note()).toBe("Lunch for two");
  d.host.end();
});

test("settings are read again after a save, and another grant never shows the last one's", async () => {
  let status: Access = linked;
  let locale = "en-GB";
  let reads = 0;
  const host = createHost(transport(server, async (url, init) => {
    if (url.endsWith("/status")) return Response.json(status);
    if (JSON.parse(String(init.body)).method === "GET") reads++;
    return Response.json({ locale });
  }, () => {}, "synthetic-phone"));
  host.show();
  await tick();
  const first = host.grants.getState().grant!;
  const stop = first.settings.subscribe(() => {});
  const shown = () => host.grants.getState().grant?.settings.getCurrentResult().data?.locale;
  await tick(); await tick();
  expect(shown()).toBe("en-GB");
  locale = "nl-NL";
  await first.session.api("/settings", { method: "PATCH", body: { locale } });
  for (let at = 0; at < 4; at++) await tick();
  expect(shown()).toBe("nl-NL");
  expect(reads).toBe(2);
  // the app put away and back: read again, once, and shown as it was until then
  host.foreground(false);
  locale = "de-DE";
  host.foreground(true);
  expect(shown()).toBe("nl-NL");
  for (let at = 0; at < 6; at++) await tick();
  expect(shown()).toBe("de-DE");
  expect(reads).toBe(3);
  locale = "fr-FR";
  status = { ...linked, context: "another" };
  await host.access.refresh();
  stop();
  const next = host.grants.getState().grant!;
  expect(next).not.toBe(first);
  expect(shown()).toBeUndefined();
  expect(first.client.getQueryData(["/settings"])).toBeUndefined();
  const end = next.settings.subscribe(() => {});
  await tick(); await tick();
  expect(shown()).toBe("fr-FR");
  end(); host.end();
});

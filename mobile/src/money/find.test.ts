import { expect, test } from "bun:test";
import { createAccess } from "./access";
import { createFind } from "./find";
import { amountText, transactionDay } from "./format";
import { access, protectedServer, transport, type Request } from "./transport";

const server = "https://tern.example.test/mail";
const linked = { state: "linked", context: "synthetic-a" };
const grant = { ...linked, role: "ledger" };
const hit = { kind: "transaction" as const, id: 21, title: "Synthetic plan", date: "2026-03-16", amount: -2550, currency: "USD" };
const mail = [{
  account_id: "work", thread_id: "thread-14", subject: "Synthetic plan", snippet: "", last_date: 1, participants: [], count: 1,
  unread: 1, starred: 0, in_inbox: 1, in_sent: 0, in_trash: 0, in_spam: 0, has_attachments: 0, labels: [],
  category: null, priority: null, summary: null, needs_reply: null, ai_at: null,
}];
const calendar = [{
  account_id: "work", calendar_id: "primary", id: "plan", ical_uid: "plan", recurring_id: null, summary: "Synthetic plan",
  description: "", location: "", start: 1, end: 2, all_day: 0, start_date: "", end_date: "", status: "confirmed", busy: 1,
  organizer: null, self_response: null, attendees: [], link: "", meet: "", color: null, updated: 1,
}];
const all = { mail, calendar, money: { ...linked, items: [hit] } };
const empty = { text: "", scope: "all", results: {} };
const response = (value: unknown, status = 200) => ({ ok: status === 200, status, json: async () => value });
const tick = () => new Promise(resolve => setImmediate(resolve));
const signal = () => new AbortController().signal;

function open(request: Request, at = server, token: string | null = "synthetic-phone", refused = () => {}) {
  const money = createAccess(transport(at, request, refused, token));
  return { money, find: createFind(money) };
}

/** Find with Money's access beside it, as the app has them (host.ts): signing out ends both. */
function fixture() {
  const calls: { url: string; init: RequestInit }[] = [];
  let status: unknown = linked;
  let search: Request = async () => response(all);
  const exit = () => { money.exit(); find.end(); };
  const { money, find } = open((url, init) => {
    calls.push({ url, init });
    return url.endsWith("/status") ? Promise.resolve(response(status)) : search(url, init);
  }, server, "synthetic-phone", () => exit());
  return {
    money, find, calls, exit, state: find.store.getState, access: money.store.getState,
    status(value: unknown) { status = value; },
    search(f: Request) { search = f; },
    async run(q = "synthetic") { find.edit(q); find.submit(); await tick(); },
    posts: () => calls.filter(c => c.init.method === "POST").map(c => JSON.parse(String(c.init.body))),
  };
}

test("the next check opens Money after permission, without another action or a new pairing", async () => {
  let allowed = false;
  const { money } = open(async () => response(allowed ? linked : { state: "unlinked" }));
  await money.resume();
  expect(money.store.getState().access?.state).toBe("unlinked");
  allowed = true;
  await money.refresh();
  expect(money.store.getState()).toMatchObject({ access: grant, suspended: false });
  money.exit();
});

test("Money refuses plain LAN, decorated and malformed endpoints before making a request", async () => {
  for (const s of ["http://local:12", "http://192.168.1.1", "http://100.64.1.1.example.org:8080", "http://127.0.0.1:1@elsewhere", "http://localhost:99999", "http://localhost:1?q=x", "http://localhost:1#x"]) {
    let sent = false;
    await expect(transport(s, async () => { sent = true; return response(linked); }, () => {}, "synthetic-phone").status(signal())).rejects.toThrow();
    expect(sent).toBe(false);
  }
  for (const url of [server, "http://[::1]:7420", "http://100.64.1.1:8080", "http://tern.tailnet.ts.net:7420"]) expect(protectedServer(url)).toBe(true);
  expect(access({ state: "linked" })).toEqual({ state: "unavailable" });
});

test("only an explicit true says the server checks a save", () => {
  expect(access({ ...linked, checkedSave: true })).toEqual({ ...grant, checkedSave: true } as never);
  for (const checkedSave of [undefined, false, 1, "true"]) expect(access({ ...linked, checkedSave })).toEqual(grant as never);
});

test("only an explicit true says the server checks a delete, whatever it says of a save", () => {
  expect(access({ ...linked, checkedSave: true, checkedDelete: true })).toEqual({ ...grant, checkedSave: true, checkedDelete: true } as never);
  expect(access({ ...linked, checkedSave: true })).not.toHaveProperty("checkedDelete");
  for (const checkedDelete of [undefined, false, 1, "true"]) expect(access({ ...linked, checkedDelete })).toEqual(grant as never);
});

test("a delayed initial access check preserves early typing and mail results", async () => {
  for (const status of [linked, { state: "unlinked" }, { state: "revoked" }, { state: "unavailable" }]) {
    const pending = Promise.withResolvers<ReturnType<typeof response>>();
    const { money, find } = open(url => url.endsWith("/status") ? pending.promise : Promise.resolve(response(all)));
    const opening = money.resume();
    find.edit("early typing");
    find.submit();
    await tick();
    expect(find.store.getState().results).toEqual({ mail, calendar });
    pending.resolve(response(status));
    await opening;
    await tick();
    expect(find.store.getState()).toMatchObject({ text: "early typing", results: { mail, calendar } });
    expect(money.store.getState().access).toMatchObject(status);
    expect(find.store.getState().results.money).toEqual(status === linked ? [hit] : undefined);
    find.end();
  }
});

test("plain LAN pairing retains Mail and Calendar without requesting Money", async () => {
  const urls: string[] = [];
  const scopes: string[] = [];
  const { money, find } = open(async (url, init) => {
    urls.push(url);
    scopes.push(...JSON.parse(String(init.body)).scopes);
    return response(all);
  }, "http://192.168.1.2:7420");
  await money.resume();
  find.edit("planning"); find.submit(); await tick();
  expect(scopes).toEqual(["mail", "calendar"]);
  expect(urls.some(url => url.includes("/money/"))).toBe(false);
  expect(find.store.getState().results).toEqual({ mail, calendar });
});

test("one query, three scoped POSTs, context only on Money; what opens leaves the search as it was", async () => {
  const d = fixture();
  await d.money.resume();
  await d.run("  synthetic  ");
  expect(d.posts()).toEqual([
    { q: "synthetic", scopes: ["mail"] }, { q: "synthetic", scopes: ["calendar"] },
    { q: "synthetic", scopes: ["money"], context: linked.context },
  ]);
  for (const { url, init } of d.calls) {
    expect(url.includes("synthetic")).toBe(false);
    expect(init).toMatchObject({ redirect: "error", credentials: "omit", cache: "no-store" });
    expect(init.headers).toHaveProperty("authorization", "Bearer synthetic-phone");
  }
  const found = d.state();
  expect(found.results).toEqual({ mail, calendar, money: [hit] });
  // not something it found
  expect(await d.find.open(123)).toBe(false);
  expect(await d.find.open(hit.id)).toBe(true);
  // Find stays under what it opened, so Back is to the same results, not a new search
  expect(d.state()).toBe(found);
  expect(d.posts()).toHaveLength(3);
  d.exit();
  expect(d.state()).toEqual(empty as never);
});

test("a receipt search starts from its payee at once, in place of what was there", async () => {
  const d = fixture();
  await d.money.resume(); await d.run("before");
  d.find.scope("money");
  d.find.start("Ticketmaster");
  expect(d.state()).toEqual({ ...empty, text: "Ticketmaster" } as never);
  await tick();
  expect(d.posts().slice(3).map(post => post.q)).toEqual(["Ticketmaster", "Ticketmaster", "Ticketmaster"]);
});

test("a periodic check cannot cancel a transaction tap or open stale results", async () => {
  for (const change of ["none", "query", "revoked"]) {
    const { money, find, run, calls, status } = fixture();
    await money.resume(); await run();
    if (change === "revoked") status({ state: "revoked" });
    const before = calls.length;
    const tap = find.open(hit.id);
    const poll = money.refresh();
    if (change === "query") find.edit("");
    expect(await tap).toBe(change === "none");
    await poll;
    expect(calls.length - before).toBe(1);
  }
});

test("a new scope or query clears the results it had; another grant clears the search", async () => {
  const { money, find, run, state, status } = fixture();
  await money.resume();
  await run();
  find.scope("mail");
  expect(state()).toMatchObject({ text: "synthetic", results: {} });
  await run("other");
  expect(state().results).toEqual({ mail });
  find.edit("another");
  expect(state().results).toEqual({});
  status({ ...linked, context: "other" });
  await money.refresh();
  expect(state()).toEqual(empty as never);
});

test("Money-only text stays private even when the scope switches; no new search on owner replacement", async () => {
  const d = fixture(); await d.money.resume();
  d.find.scope("money"); await d.run();
  d.find.scope("all"); d.find.submit();
  expect(d.state().text).toBe("");
  expect(d.posts()).toEqual([{ q: "synthetic", scopes: ["money"], context: linked.context }]);
  d.find.scope("money"); await d.run();
  d.status({ state: "linked", context: "synthetic-b" });
  expect(await d.find.open(hit.id)).toBe(false);
  expect(d.state().text).toBe("");
  expect(d.state().results).toEqual({});
  expect(d.posts()).toHaveLength(2);
});

for (const state of ["unlinked", "revoked", "unavailable"] as const) {
  test(`${state}: never send a financial query, before the first check or after it; Mail and Calendar still answer`, async () => {
    const d = fixture(); d.status({ state });
    await d.run();
    await d.money.resume(); await d.run();
    expect(d.state().results).toEqual({ mail, calendar });
    expect(d.posts().flatMap(post => post.scopes)).toEqual(["mail", "calendar", "mail", "calendar"]);
    d.money.suspend();
    expect(d.access()).toEqual({ access: undefined, suspended: false, trouble: undefined });
    await d.money.resume(); await tick();
    expect(d.posts()).toHaveLength(4);
    expect(d.state().results).toEqual({ mail, calendar });
  });
}

for (const state of ["unlinked", "revoked"] as const) {
  test(`${state}: status loss takes the search and what it found with it`, async () => {
    const d = fixture(); await d.money.resume(); await d.run();
    d.status({ state }); await d.money.refresh();
    expect(d.state()).toEqual(empty as never);
    expect(d.access()).toEqual({ access: { state }, suspended: false, trouble: undefined });
  });
}

test("unavailable: Money is hidden and asked nothing until the same access is confirmed, then it's as it was", async () => {
  const d = fixture(); await d.money.resume(); await d.run();
  d.status({ state: "unavailable" }); await d.money.refresh();
  expect(d.access()).toMatchObject({ suspended: true, trouble: { state: "unavailable" } });
  expect(await d.find.open(hit.id)).toBe(false);
  await d.run("later");
  expect(d.posts().slice(3).flatMap(post => post.scopes)).toEqual(["mail", "calendar"]);
  expect(d.state().results).toEqual({ mail, calendar });
  d.status(linked); await d.money.refresh(); await tick();
  expect(d.access()).toEqual({ access: grant as never, suspended: false, trouble: undefined });
  expect(d.state().results).toEqual({ mail, calendar, money: [hit] });
});

test("slow Money does not block Mail or Calendar, and is ignored after supersession, status change, or exit", async () => {
  for (const change of ["edit", "exit", "outage", "revoked"]) {
    const d = fixture(); await d.money.resume();
    const deferred = Promise.withResolvers<ReturnType<typeof response>>();
    d.search(async (_, init) => String(init.body).includes('"money"') ? deferred.promise : response(all));
    await d.run();
    expect(d.state().results).toEqual({ mail, calendar });
    if (change === "exit") d.exit();
    else if (change === "edit") d.find.edit("");
    else { d.status({ state: change === "outage" ? "unavailable" : change }); await d.money.refresh(); }
    deferred.resolve(response(all)); await tick();
    expect(d.state().results).toEqual(change === "outage" ? { mail, calendar } : {});
  }
});

test("actual revocation after a brief outage clears a previously linked query", async () => {
  const d = fixture();
  await d.money.resume(); await d.run();
  d.status({ state: "unavailable" }); await d.money.refresh();
  expect(d.state().text).toBe("synthetic");
  d.status({ state: "revoked" }); await d.money.refresh();
  expect(d.state()).toEqual(empty as never);
  expect(d.access().access?.state).toBe("revoked");
});

test("wrong-owner data, invalid transaction, and Tern auth loss never surface", async () => {
  for (const [r, ends] of [
    [response({ money: { ...all.money, context: "other" } }), true],
    [response({ money: { ...linked, items: [{ ...hit, id: "1" }] } }), false],
    [response(all, 401), true],
  ] as const) {
    const d = fixture(); await d.money.resume(); d.find.scope("money"); d.search(async () => r); await d.run();
    expect(d.state().results.money).toBeUndefined();
    // another owner's answer or a refused pairing ends the access; an answer that makes no sense hides Money
    if (ends) {
      expect(d.state().text).toBe("");
      expect(d.access().access?.state).not.toBe("linked");
    } else expect(d.access()).toMatchObject({ suspended: true, trouble: { state: "unavailable" } });
  }
});

test("a trusted address alone cannot even request Money; logout with a device calls Tern only", async () => {
  const urls: string[] = [];
  const request: Request = async (url) => { urls.push(url); return response(all); };
  const local = transport(server, request, () => {}, null);
  expect(await local.status(signal())).toEqual({ state: "unlinked" });
  await expect(local.search("money", "synthetic", signal(), linked.context)).rejects.toThrow();
  await local.logout();
  expect(urls).toEqual([]);
  await local.search("mail", "synthetic", signal());
  await transport(server, request, () => {}, "synthetic-phone").logout();
  expect(urls).toEqual([`${server}/api/search`, `${server}/api/logout`]);
});

test("exit cancels both a status check and a pending search; a late response can't open anything", async () => {
  const d = fixture(); await d.money.resume(); await d.run();
  const deferred = Promise.withResolvers<ReturnType<typeof response>>();
  const search = d.search;
  const pending = d.find.open(hit.id);
  search(() => deferred.promise); d.find.submit();
  d.exit();
  expect(d.calls.slice(-4).every(c => c.init.signal?.aborted)).toBe(true);
  deferred.resolve(response(all));
  expect(await pending).toBe(false);
  await tick();
  expect(d.state()).toEqual(empty as never);
  expect(d.access()).toEqual({ access: undefined, suspended: false, trouble: undefined });
});

test("unlink closes instantly, never revokes a replacement owner, and fails closed on a lost response", async () => {
  const d = fixture(); await d.money.resume(); await d.run();
  expect(await d.money.unlink("stale")).toBeUndefined();
  expect(d.access().access?.state).toBe("linked");
  const deferred = Promise.withResolvers<ReturnType<typeof response>>();
  d.search(() => deferred.promise);
  const pending = d.money.unlink(linked.context);
  expect(d.access().access).toBeUndefined();
  expect(d.state()).toEqual(empty as never);
  expect(d.calls.at(-1)?.url).toBe(`${server}/api/money/unlink`);
  expect(d.posts().at(-1)).toEqual({ context: linked.context });
  deferred.resolve(response({}, 503));
  expect(await pending).toBe(false);
  // Tern still says linked, but this phone asked to end it
  await d.money.refresh();
  expect(d.access().access).toEqual({ state: "unavailable", unlinkContext: linked.context });
  d.status({ ...linked, context: "synthetic-b" }); await d.money.refresh();
  expect(d.access().access?.state).toBe("linked");
  d.search(async () => response({ state: "unlinked" }));
  expect(await d.money.unlink("synthetic-b")).toBe(true);
  expect(d.access().access?.state).toBe("unlinked");
});

test("an offline unlink marker authorizes only an explicit unlink, not search or a ledger operation", async () => {
  const d = fixture();
  d.status({ state: "unavailable", unlinkContext: "offline" });
  await d.money.resume(); await d.run();
  expect(d.state().results).toEqual({ mail, calendar });
  expect(d.posts()).toHaveLength(2);
  await expect(d.money.api.operation("offline", { method: "GET", path: "/accounts" }, signal())).rejects.toThrow();
  expect(await d.money.unlink("different")).toBeUndefined();
  d.search(async () => response({ state: "unlinked" }));
  expect(await d.money.unlink("offline")).toBe(true);
  expect(d.posts().slice(2)).toEqual([{ context: "offline" }]);
  expect(access({ state: "unavailable", reason: "transport", unlinkContext: "offline" })).toEqual({ state: "unavailable", reason: "transport" });
});

test("Money can be unlinked while it can't be reached", async () => {
  const d = fixture(); await d.money.resume();
  d.status({ state: "unavailable" }); await d.money.refresh();
  d.search(async () => response({ state: "unlinked" }));
  expect(await d.money.unlink(linked.context)).toBe(true);
  expect(d.access()).toEqual({ access: { state: "unlinked" }, suspended: false, trouble: undefined });
});

test("signed minor units respect currency precision", () => {
  expect(amountText(hit)).toBe("−$25.50");
  expect(amountText({ ...hit, currency: "EUR", amount: -4251 })).toBe("−€42.51");
  expect(amountText({ ...hit, currency: "JPY", amount: 25 })).toBe("+¥25");
  expect(amountText({ ...hit, amount: 0 })).toBe("$0.00");
});

test("ledger dates stay on their local calendar day and retain the year for older hits", () => {
  const now = new Date(2026, 11, 12, 23, 45).getTime();
  expect(transactionDay("2026-12-12", now)).toBe("Today");
  expect(transactionDay("2026-12-14", now)).toBe(new Date(2026, 11, 14).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }));
  expect(transactionDay("2025-12-12", now)).toContain("2025");
});

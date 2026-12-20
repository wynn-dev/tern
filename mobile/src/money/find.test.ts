import { expect, test } from "bun:test";
import { createFind } from "./find";
import { amountText, transactionDay } from "./format";
import { access, protectedServer, transport, type Request } from "./transport";

const server = "https://tern.example.test/mail";
const linked = { state: "linked", context: "synthetic-a" };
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
const response = (value: unknown, status = 200) => ({ ok: status === 200, status, json: async () => value });
const tick = () => new Promise(resolve => setImmediate(resolve));
const signal = () => new AbortController().signal;

function fixture() {
  const calls: { url: string; init: RequestInit }[] = [];
  let status: unknown = linked;
  let search: Request = async () => response(all);
  const api = transport(server, (url, init) => {
    calls.push({ url, init });
    return url.endsWith("/status") ? Promise.resolve(response(status)) : search(url, init);
  }, () => find.exit(), "synthetic-phone");
  const find = createFind(api, "find");
  return {
    find, calls, state: find.store.getState,
    status(value: unknown) { status = value; },
    search(f: Request) { search = f; },
    async run(q = "synthetic") { find.edit(q); find.submit(); await tick(); },
    posts: () => calls.filter(c => c.init.method === "POST").map(c => JSON.parse(String(c.init.body))),
  };
}

test("the next foreground status opens Money after permission, without another action or a new pairing", async () => {
  let allowed = false;
  const request: Request = async () => response(allowed ? linked : { state: "unlinked" });
  const find = createFind(transport(server, request, () => {}, "synthetic-phone"), "money");
  await find.resume();
  expect(find.store.getState().access?.state).toBe("unlinked");
  allowed = true;
  await find.refresh();
  expect(find.store.getState()).toMatchObject({ screen: { kind: "money" }, access: { ...linked, role: "ledger" } });
  find.exit();
});

test("leaving a Money editor for native Find requires explicit discard, including old assets and new entries", async () => {
  const { find, state, run, status } = fixture();
  await find.resume();
  await run();
  await find.open(hit.id);
  let discarded = 0;
  let discard: (() => void) | undefined;
  const navigate = () => find.navigate(() => { discarded++; }, action => { discard = action; });
  for (const metadata of [{}, { editorId: hit.id, dirty: true }, { editorId: null, dirty: true }]) {
    find.editor(metadata);
    discard = undefined;
    navigate();
    expect(discard).toBeFunction();
    expect(state().screen).toEqual({ kind: "money", id: hit.id });
    expect(discarded).toBe(0);
  }
  const confirm = () => discard?.();
  confirm();
  expect(discarded).toBe(1);
  find.editor({ editorId: null, dirty: false });
  navigate();
  expect(discarded).toBe(2);
  find.editor({ editorId: hit.id, dirty: true });
  navigate();
  find.editor({ editorId: 99, dirty: true });
  confirm();
  expect(discarded).toBe(2);
  navigate();
  status({ state: "linked", context: "changed" });
  await find.refresh();
  confirm();
  expect(discarded).toBe(2);
  expect(state().screen.kind).toBe("find");
  expect(state().editor).toBeUndefined();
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

test("a delayed initial access check preserves early typing and mail results", async () => {
  for (const status of [linked, { state: "unlinked" }, { state: "revoked" }, { state: "unavailable" }]) {
    const pending = Promise.withResolvers<ReturnType<typeof response>>();
    const api = transport(server, url => url.endsWith("/status") ? pending.promise : Promise.resolve(response(all)), () => {}, "paired");
    const find = createFind(api, "find");
    const opening = find.resume();
    find.edit("early typing");
    find.submit();
    await tick();
    expect(find.store.getState().results).toEqual({ mail, calendar });
    pending.resolve(response(status));
    await opening;
    await tick();
    expect(find.store.getState()).toMatchObject({ text: "early typing", access: status, results: { mail, calendar } });
    expect(find.store.getState().results.money).toEqual(status === linked ? [hit] : undefined);
    find.exit();
  }
});

test("plain LAN pairing retains Mail and Calendar without requesting Money", async () => {
  const calls: string[] = [];
  const api = transport("http://192.168.1.2:7420", async (_, init) => {
    calls.push(...JSON.parse(String(init.body)).scopes);
    return response(all);
  }, () => {}, "paired");
  const find = createFind(api, "find");
  await find.resume();
  find.edit("planning"); find.submit(); await tick();
  expect(calls).toEqual(["mail", "calendar"]);
  expect(find.store.getState().results).toEqual({ mail, calendar });
});

test("one query, three scoped POSTs, context only on Money; native reader and Money detail return to Find", async () => {
  const d = fixture();
  await d.find.resume();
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
  expect(d.state().results).toEqual({ mail, calendar, money: [hit] });
  d.find.read("other", "thread-14");
  expect(d.state().screen.kind).toBe("find");
  d.find.read("work", "thread-14");
  expect(d.state().screen).toEqual({ kind: "mail", account: "work", thread: "thread-14" });
  expect(d.state().results).toEqual({});
  d.find.back(); await tick();
  await d.find.open(123);
  expect(d.state().screen.kind).toBe("find");
  await d.find.open(21);
  expect(d.state().screen).toEqual({ kind: "money", id: 21 });
  expect(d.state().results).toEqual({});
  d.find.back(); await tick();
  expect(d.state().results.money).toEqual([hit]);
  d.find.exit();
  expect(d.state()).toEqual({ screen: { kind: "find" }, scope: "all", results: {}, text: "" });
});

test("a periodic check cannot cancel a transaction tap or open stale results", async () => {
  for (const change of ["none", "query", "revoked"]) {
    const { find, state, run, calls, status } = fixture();
    await find.resume(); await run();
    if (change === "revoked") status({ state: "revoked" });
    const before = calls.length;
    const tap = find.open(hit.id);
    const poll = find.refresh();
    if (change === "query") find.edit("");
    await Promise.all([tap, poll]);
    expect(state().screen).toEqual(change === "none" ? { kind: "money", id: hit.id } : { kind: "find" });
    expect(calls.length - before).toBe(1);
    find.exit();
  }
});

test("Find remembers position but not results on Back and resets on a new scope, query or grant", async () => {
  const { find, run, state, status } = fixture();
  await find.resume();
  await run();
  find.remember(460);
  await find.open(hit.id);
  find.remember(0);
  expect(state().results).toEqual({});
  find.back();
  await tick();
  expect(find.position()).toBe(460);
  find.scope("money");
  expect(find.position()).toBe(0);
  find.remember(32);
  await run("other");
  expect(find.position()).toBe(0);
  find.remember(100);
  status({ ...linked, context: "other" });
  await find.refresh();
  expect(find.position()).toBe(0);
});

test("temporary inactivity conceals the same editor until the latest check succeeds", async () => {
  const { find, state, run } = fixture();
  await find.resume(); await run(); await find.open(hit.id);
  find.editor({ editorId: hit.id, dirty: true });
  const { screen, editor } = state();
  find.suspend();
  expect(state().suspended).toBe(true);
  const first = find.resume();
  find.suspend();
  await first;
  expect(state().suspended).toBe(true);
  const latest = find.resume();
  expect(state().suspended).toBe(true);
  await latest;
  expect(state().suspended).toBeFalsy();
  expect(state().screen).toBe(screen);
  expect(state().editor).toBe(editor);
});

test("covering a clean workspace keeps its place hidden until the same grant returns, never a discarded draft", async () => {
  let status = linked;
  const find = createFind(transport(server, async () => response(status), () => {}, "synthetic-phone"), "money");
  await find.resume();
  const saved = find.store.getState().screen;
  find.editor({ editorId: null, dirty: false });
  find.cover();
  expect(find.store.getState().suspended).toBe(true);
  await find.resume();
  expect(find.store.getState().screen).toBe(saved);
  expect(find.store.getState().suspended).toBe(false);
  find.cover();
  status = { ...linked, context: "different" };
  await find.resume();
  expect(find.store.getState().screen).not.toBe(saved);
  expect(find.store.getState().editor).toBeUndefined();
  find.editor({ editorId: null, dirty: true });
  find.cover();
  expect(find.store.getState().access).toBeUndefined();
  expect(find.store.getState().editor).toBeUndefined();
  find.exit();
});

test("a suspended editor is destroyed on a failed check, changed grant, logout or route exit", async () => {
  for (const change of ["unavailable", "revoked", "linked", "logout", "cover"]) {
    const { find, state, run, status } = fixture();
    await find.resume(); await run(); await find.open(hit.id);
    find.editor({ editorId: hit.id, dirty: true });
    find.suspend();
    status({ state: change, context: "different" });
    const resumed = find.resume();
    if (change === "logout") find.exit();
    if (change === "cover") find.cover();
    await resumed;
    expect(state().editor).toBeUndefined();
    expect(state().screen.kind).toBe("find");
    expect(state().text).toBe("");
  }
});

test("Money-only text stays private even when the scope switches; no new search on owner replacement", async () => {
  const d = fixture(); await d.find.resume();
  d.find.scope("money"); await d.run();
  d.find.scope("all"); d.find.submit();
  expect(d.state().text).toBe("");
  expect(d.posts()).toEqual([{ q: "synthetic", scopes: ["money"], context: linked.context }]);
  d.find.scope("money"); await d.run();
  d.status({ state: "linked", context: "synthetic-b" });
  await d.find.open(hit.id);
  expect(d.state().screen.kind).toBe("find");
  expect(d.state().text).toBe("");
  expect(d.state().results).toEqual({});
  expect(d.posts()).toHaveLength(2);
});

for (const state of ["unlinked", "revoked", "unavailable"] as const) {
  test(`${state}: never send a financial query; event sheet and folding keep the search`, async () => {
    const d = fixture(); d.status({ state }); await d.find.resume(); await d.run();
    expect(d.state().results).toEqual({ mail, calendar });
    expect(d.posts()).toHaveLength(2);
    d.find.cover();
    expect(d.state().results).toEqual({});
    await d.find.resume(); await tick();
    expect(d.state().results).toEqual({ mail, calendar });
    d.find.exit();
  });
  test(`${state}: status loss tears down open transaction`, async () => {
    const d = fixture(); await d.find.resume(); await d.run(); await d.find.open(21);
    d.status({ state }); await d.find.refresh();
    expect(d.state()).toEqual({ screen: { kind: "find" }, scope: "all", results: {}, text: "", access: { state } });
  });
}

test("slow Money does not block Mail or Calendar, and is ignored after supersession, status change, or exit", async () => {
  for (const change of ["edit", "exit", "outage", "revoked"]) {
    const d = fixture(); await d.find.resume();
    const deferred = Promise.withResolvers<ReturnType<typeof response>>();
    d.search(async (_, init) => String(init.body).includes('"money"') ? deferred.promise : response(all));
    await d.run();
    expect(d.state().results).toEqual({ mail, calendar });
    if (change === "exit") d.find.exit();
    else if (change === "edit") d.find.edit("");
    else { d.status({ state: change === "outage" ? "unavailable" : change }); await d.find.refresh(); }
    deferred.resolve(response(all)); await tick();
    expect(d.state().results).toEqual(change === "outage" ? { mail, calendar } : {});
  }
});

test("actual revocation after a brief outage clears a previously linked query", async () => {
  const current = fixture();
  await current.find.resume(); await current.run();
  current.status({ state: "unavailable" }); await current.find.refresh();
  expect(current.state().results).toEqual({ mail, calendar });
  current.status({ state: "revoked" }); await current.find.refresh();
  expect(current.state().text).toBe("");
  expect(current.state().results).toEqual({});
});

test("wrong-owner data, invalid transaction, and Tern auth loss never surface", async () => {
  for (const r of [response({ money: { ...all.money, context: "other" } }), response({ money: { ...linked, items: [{ ...hit, id: "1" }] } }), response(all, 401)]) {
    const d = fixture(); await d.find.resume(); d.find.scope("money"); d.search(async () => r); await d.run();
    expect(d.state().results.money).toBeUndefined();
    expect(d.state().text).toBe("");
    expect(d.state().access?.state).not.toBe("linked");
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
  const d = fixture(); await d.find.resume(); await d.run();
  const deferred = Promise.withResolvers<ReturnType<typeof response>>();
  d.search(() => deferred.promise); d.find.submit();
  const pending = d.find.open(hit.id);
  d.find.exit();
  expect(d.calls.slice(-4).every(c => c.init.signal?.aborted)).toBe(true);
  deferred.resolve(response(all)); await pending; await tick();
  expect(d.state()).toEqual({ screen: { kind: "find" }, scope: "all", text: "", results: {} });
});

test("unlink closes instantly, never revokes a replacement owner, and fails closed on a lost response", async () => {
  const d = fixture(); await d.find.resume(); await d.run(); await d.find.open(hit.id);
  expect(await d.find.unlink("stale")).toBeUndefined();
  expect(d.state().screen.kind).toBe("money");
  const deferred = Promise.withResolvers<ReturnType<typeof response>>();
  d.search(() => deferred.promise);
  const pending = d.find.unlink(linked.context);
  expect(d.state()).toEqual({ screen: { kind: "find" }, scope: "all", text: "", results: {} });
  expect(d.calls.at(-1)?.url).toBe(`${server}/api/money/unlink`);
  expect(d.posts().at(-1)).toEqual({ context: linked.context });
  deferred.resolve(response({}, 503));
  expect(await pending).toBe(false);
  await d.find.refresh();
  expect(d.state().access).toEqual({ state: "unavailable", unlinkContext: linked.context });
  d.status({ ...linked, context: "synthetic-b" }); await d.find.refresh();
  expect(d.state().access?.state).toBe("linked");
  d.search(async () => response({ state: "unlinked" }));
  expect(await d.find.unlink("synthetic-b")).toBe(true);
  expect(d.state().access?.state).toBe("unlinked");
});

test("an offline unlink marker authorizes only an explicit unlink, not search or a ledger operation", async () => {
  const current = fixture();
  current.status({ state: "unavailable", unlinkContext: "offline" });
  await current.find.resume(); await current.run();
  expect(current.state().results).toEqual({ mail, calendar });
  expect(current.posts()).toHaveLength(2);
  await expect(current.find.api.operation("offline", { method: "GET", path: "/accounts" }, signal())).rejects.toThrow();
  expect(await current.find.unlink("different")).toBeUndefined();
  current.search(async () => response({ state: "unlinked" }));
  expect(await current.find.unlink("offline")).toBe(true);
  expect(current.posts().slice(2)).toEqual([{ context: "offline" }]);
  expect(access({ state: "unavailable", reason: "transport", unlinkContext: "offline" })).toEqual({ state: "unavailable", reason: "transport" });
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

test("a change of role on the same grant ends Money access until it reopens", async () => {
  const { find, state, status } = fixture();
  await find.resume();
  await find.open(hit.id);
  expect(state().access).toEqual({ state: "linked", context: linked.context, role: "ledger" });
  status({ ...linked, role: "owner" });
  await find.refresh();
  expect(state().access).toEqual({ state: "linked", context: linked.context, role: "owner" });
  expect(state().screen.kind).not.toBe("money");
});

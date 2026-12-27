import { afterEach, beforeEach, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAccess } from "../mobile/src/money/access";
import { changes, checkEntries, deletion, entryForm, mergeEntry, undoImport } from "../mobile/src/money/ledger";
import { moneySession, saveEntry } from "../mobile/src/money/session";
import { transport } from "../mobile/src/money/transport";
import type { CsvPreview } from "../money/src/shared/import";
import { deletionCheck } from "../money/src/shared/deletion";
import type { Account, ImportResult, Transaction, TransactionPage } from "../money/src/shared/types";
import { configPath, loadConfig, saveConfig } from "../money/src/server/config";
import { createMcpToken, listActivity, updateSettings, useMcpToken } from "../money/src/server/data";
import { closeDatabase } from "../money/src/server/db";
import { CALLBACK_PATH } from "../money/src/server/enablebanking";
import { clientOptions } from "../money/src/server/ibkr/sync";
import { Links } from "../money/src/server/tern/links";
import { createApp } from "../src/server/app";
import { getDb, openDb } from "../src/server/db";
import { newCode, pair, resetPairing } from "../src/server/devices";
import { startMoneyCompatibility } from "../src/server/money-compat";
import { openMoney } from "../src/server/money-engine";

const app = createApp({ demo: false });
const devices = new Map<string, string>();
let closeEngine: (() => void) | undefined;

const call = (token: string, path: string, body?: unknown) => app.request(`http://localhost/api/${path}`, {
  method: body ? "POST" : "GET",
  headers: { host: "localhost", authorization: `Bearer ${token}`, "user-agent": "Synthetic browser", "content-type": "application/json", "x-tern": "1" },
  body: body && JSON.stringify(body),
}, { requestIP: () => ({ address: "127.0.0.1" }) });

async function owner(method: string, path: string, body?: unknown, name = "original") {
  closeEngine ??= openMoney("<title>Money</title>");
  if (!devices.has(name)) {
    const { token } = pair(newCode().code, name, "127.0.0.1");
    const { code } = await (await call(token, "money/status")).json();
    const links = new Links();
    try { expect(links.owner("owner", code, name)).toBe("linked"); } finally { links.close(); }
    devices.set(name, token);
  }
  const token = devices.get(name)!;
  const { context, role } = await (await call(token, "money/status")).json();
  expect(role).toBe("owner");
  const result = await call(token, "money/operation", { context, method, path, body });
  if (!result.ok) throw new Error(`${method} ${path.split("?")[0]}: ${result.status}`);
  return result.status === 204 ? undefined : result.json();
}
const banking = "/connections/enable-banking";
const environment = ["HOME", "TERN_HOME", "FLORIN_HOME", "FLORIN_PORT", "FLORIN_ENABLE_BANKING_API", "FLORIN_IBKR_FLEX_URL", "FLORIN_SNAPTRADE_URL"];
let previous: Record<string, string | undefined>;
let home: string;
let listener: ReturnType<typeof startMoneyCompatibility> | undefined;
let provider: Bun.Server<undefined> | undefined;

beforeEach(() => {
  previous = Object.fromEntries(environment.map(key => [key, process.env[key]]));
  home = mkdtempSync(join(tmpdir(), "money-compat-"));
  process.env.HOME = home;
  process.env.TERN_HOME = join(home, "tern");
  process.env.FLORIN_HOME = join(home, "money");
  delete process.env.FLORIN_PORT;
  resetPairing();
  openDb(":memory:");
});

afterEach(async () => {
  await listener?.stop(true);
  await provider?.stop(true);
  provider = listener = undefined;
  devices.clear();
  closeEngine?.();
  closeEngine = undefined;
  getDb().close();
  closeDatabase();
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(home, { recursive: true, force: true });
});

async function availablePort() {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) });
  const port = probe.port!;
  await probe.stop(true);
  return port;
}

function moveHome(name: string) {
  closeEngine?.();
  closeEngine = undefined;
  closeDatabase();
  const destination = join(home, name);
  renameSync(process.env.FLORIN_HOME!, destination);
  process.env.FLORIN_HOME = destination;
}

test("the old URL and token still speak finance-only streamable HTTP after a restart", async () => {
  const port = await availablePort();
  saveConfig({ ...loadConfig(), port });
  const { token, id } = createMcpToken("person", "Budget bot");
  moveHome("adopted");
  listener = startMoneyCompatibility();
  const address = `http://127.0.0.1:${port}`;
  const url = new URL("/mcp", address);
  const headers = { authorization: `Bearer ${token}` };
  for (const path of ["threads", "calendar", "money/status", "search"]) {
    expect((await call(token, path)).status).toBe(401);
  }
  for (const path of ["/", "/api/money/status", "/api/mcp-tokens", "/api/search", "/api/calendar", "/api/threads"]) {
    expect((await fetch(address + path, { headers })).status).toBe(404);
  }
  for (const authorization of ["", "Bearer synthetic-device-token"]) {
    expect((await fetch(url, { method: "POST", headers: { authorization, cookie: "florin_session=test" } })).status).toBe(401);
  }
  expect((await fetch(url, { headers })).status).toBe(405);
  const client = new Client({ name: "synthetic", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  const { tools } = await client.listTools();
  expect(tools.map(tool => tool.name).sort()).toEqual(`
    add_transactions apply_rules cover_overspending create_subscription delete_account delete_category delete_payees
    delete_rules delete_transactions dismiss_subscription_suggestion get_activity get_budget_month get_dashboard_report
    get_exchange_rates get_investments get_report get_subscriptions ibkr_pull ibkr_status import_schwab_files
    import_transactions link_transfers list_accounts list_bank_links list_categories list_payees list_rules merge_payees
    move_money overview rename_payee save_account save_category save_category_group save_rules search_transactions
    set_budget set_monthly_goal set_payee_category suggest_transfers sync_banks sync_snaptrade update_subscription update_transactions
  `.trim().split(/\s+/));
  const save = await client.callTool({ name: "save_account", arguments: { name: "Cash", type: "cash" } });
  expect(save.isError).not.toBe(true);
  expect(listActivity({ actor: "mcp:Budget bot" }).total).toBe(1);
  const tokens = await owner("GET", "/mcp-tokens");
  expect(tokens).toMatchObject({ url: url.href, items: [{ id, lastUsedAt: expect.any(String) }] });
  expect(JSON.stringify(tokens)).not.toContain(token);
  await owner("DELETE", `/mcp-tokens/${id}`);
  expect((await fetch(url, { method: "POST", headers })).status).toBe(401);
  await client.close();
  const created = await owner("POST", "/mcp-tokens", { name: "New client" }) as { token: string };
  await listener.stop(true);
  listener = undefined;
  moveHome("money");
  expect(useMcpToken(token)).toBeNull();
  expect(useMcpToken(created.token)?.name).toBe("New client");
});

test("paired iPhone edits survive concurrent finance-only reads, Find and exports; Undo respects import provenance", async () => {
  const port = await availablePort();
  saveConfig({ ...loadConfig(), port });
  const { token } = createMcpToken("person", "Budget bot");
  listener = startMoneyCompatibility();
  const account = await owner("POST", "/accounts", { name: "Current", type: "checking" });
  const phone = transport("http://localhost", (url, init) => app.request(url, {
    ...init, headers: { ...init.headers, host: "localhost" },
  }, { requestIP: () => ({ address: "127.0.0.1" }) }), () => access.exit(), devices.get("original")!);
  const access = createAccess(phone);
  await access.resume();
  const grant = access.store.getState().access;
  if (grant?.state !== "linked" || grant.role !== "owner") throw new Error("Phone not linked");
  const session = moneySession(access, grant.context, grant.role, () => {});
  const stop = session.watch();
  const { api, signal } = session;
  const client = new Client({ name: "synthetic", version: "1" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }));
    const entry = await api<Transaction>("/transactions", { method: "POST", body: {
      accountId: account.id, payeeName: "Museum", date: "2026-04-04", amount: -600, status: "pending",
    } });
    const [accounts, transactions, result, csvBytes, database] = await Promise.all([
      client.callTool({ name: "list_accounts", arguments: {} }),
      client.callTool({ name: "search_transactions", arguments: {} }),
      phone.search("money", "Museum", signal, grant.context),
      phone.export(grant.context, "transactions", signal, session.guard()),
      phone.export(grant.context, "database", signal, session.guard()),
    ]);
    expect(accounts.isError).not.toBe(true);
    expect(transactions.isError).not.toBe(true);
    expect(result.money?.[0].id).toBe(entry.id);
    expect(new TextDecoder().decode(csvBytes)).toContain("Museum");
    expect(new TextDecoder().decode(database.slice(0, 16))).toContain("SQLite");
    // the edit begun before all of that still saves, checked against the entry it began from
    await saveEntry(api, true, entry, { notes: "Tickets" });
    await expect(saveEntry(api, true, entry, { notes: "Late" })).rejects.toMatchObject({ status: 409, current: { id: entry.id, notes: "Tickets" } });
    const csv = "Date,Payee,Amount\n2026-04-02,Cinema,-4.50";
    const path = `/accounts/${account.id}/import`;
    const { mapping } = await api<CsvPreview>(`${path}-preview`, { method: "POST", body: { csv } });
    const resultImport = await api<ImportResult>(path, { method: "POST", body: { csv, mapping, fileName: "sample.csv" } });
    expect(resultImport.added).toBe(1);
    await undoImport(api, resultImport.change!);
    const { items } = await api<TransactionPage>("/transactions");
    expect(items).toMatchObject([{ id: entry.id, notes: "Tickets" }]);
    const plan = await deletion(api, items, grant.role, !!grant.checkedDelete);
    expect(() => checkEntries([entry], items)).toThrow("entry changed");
    await plan.commit();
    await plan.undo!();
    expect((await owner("GET", "/transactions")).items).toMatchObject([{ notes: "Tickets", status: "pending", amount: -600 }]);
    const other = await owner("POST", "/accounts", { name: "Savings", type: "savings", currency: "USD" });
    const transfer = await api<Transaction>("/transactions", { method: "POST", body: {
      accountId: account.id, transferAccountId: other.id, date: "2026-04-04", amount: -500, transferAmount: 579, status: "pending",
    } });
    const pair = await deletion(api, [transfer], grant.role, !!grant.checkedDelete);
    await pair.commit();
    await pair.undo!();
    const restored = (await api<TransactionPage>("/transactions")).items.filter(row => row.transferId);
    expect(restored).toHaveLength(2);
    expect(restored.map(row => row.amount).sort()).toEqual([-500, 579]);
    expect(restored.every(row => row.status === "pending" && !row.transferKept)).toBe(true);
  } finally {
    stop();
    await client.close();
  }
});

test("the iPhone deletes what it confirmed on, and nothing once any of it changed or went elsewhere", async () => {
  const account = await owner("POST", "/accounts", { name: "Current", type: "checking" });
  const savings = await owner("POST", "/accounts", { name: "Savings", type: "savings" });
  const sent: string[] = [];
  const phone = transport("http://localhost", (url, init) => {
    if (typeof init.body === "string") sent.push(`${JSON.parse(init.body).method}`);
    return app.request(url, { ...init, headers: { ...init.headers, host: "localhost" } }, { requestIP: () => ({ address: "127.0.0.1" }) });
  }, () => access.exit(), devices.get("original")!);
  const access = createAccess(phone);
  await access.resume();
  const grant = access.store.getState().access;
  if (grant?.state !== "linked") throw new Error("Phone not linked");
  expect(grant.checkedDelete).toBe(true);
  const session = moneySession(access, grant.context, grant.role, () => {});
  const stop = session.watch();
  const { api } = session;
  const spent = { accountId: account.id, date: "2026-04-04", amount: -600 };
  const moved = { accountId: account.id, transferAccountId: savings.id, date: "2026-04-04", amount: -500 };
  const list = async () => (await api<TransactionPage>("/transactions")).items;
  const ledger = async () => ({ rows: await list(), history: listActivity({ limit: 200 }).total });
  const clear = async () => {
    const ids = (await list()).map(row => row.id);
    if (ids.length) await owner("DELETE", "/transactions", { ids });
  };
  try {
    for (const [selection, elsewhere, status] of [
      [["entry"], undefined, 0], [["entry", "other"], undefined, 0], [["transfer"], undefined, 0], [["entry", "transfer"], undefined, 0],
      // what's deleted, or the side of a transfer that goes with it
      [["entry"], (ids: Record<string, number>) => owner("PATCH", `/transactions/${ids.entry}`, { notes: "Rent" }), 409],
      [["entry", "other"], (ids: Record<string, number>) => owner("PATCH", `/transactions/${ids.other}`, { amount: -601 }), 409],
      [["entry", "transfer"], (ids: Record<string, number>) => owner("PATCH", `/transactions/${ids.leg}`, { notes: "Rent" }), 409],
      [["transfer"], (ids: Record<string, number>) => owner("PATCH", `/transactions/${ids.leg}`, { status: "pending" }), 409],
      [["entry", "other"], (ids: Record<string, number>) => owner("DELETE", `/transactions/${ids.other}`), 404],
      [["entry"], (ids: Record<string, number>) => owner("DELETE", `/transactions/${ids.entry}`), 404],
    ] as [string[], ((ids: Record<string, number>) => Promise<unknown>) | undefined, number][]) {
      await clear();
      const entry: Transaction = await owner("POST", "/transactions", { ...spent, payeeName: "Museum", notes: "旅 “ticket”" });
      const other: Transaction = await owner("POST", "/transactions", spent);
      const transfer: Transaction = await owner("POST", "/transactions", moved);
      const ids: Record<string, number> = { entry: entry.id, other: other.id, transfer: transfer.id, leg: transfer.transferId! };
      const shown = await list();
      const rows = selection.map(name => shown.find(row => row.id === ids[name])!);
      const plan = await deletion(api, rows, grant.role, true);
      await elsewhere?.(ids);
      const before = await ledger();
      sent.length = 0;
      const refusal = await plan.commit().then(() => undefined, reason => reason);
      expect(sent).toEqual(["DELETE"]);
      if (status) {
        expect(refusal).toMatchObject({ status });
        expect(await ledger()).toEqual(before);
        continue;
      }
      expect(refusal).toBeUndefined();
      const taken = selection.flatMap(name => name === "transfer" ? [ids.transfer, ids.leg] : [ids[name]]);
      expect((await list()).map(row => row.id)).toEqual(shown.map(row => row.id).filter(id => !taken.includes(id)));
      await plan.undo!();
      expect(await list()).toHaveLength(shown.length);
    }
  } finally { stop(); }
});

test("of two edits from the same entry, the later checked save is refused with what the first left", async () => {
  const account = await owner("POST", "/accounts", { name: "Current", type: "checking" });
  const entry: Transaction = await owner("POST", "/transactions", { accountId: account.id, date: "2026-04-04", amount: -600, notes: "Tickets" });
  const { accountId, date, amount, notes, status, categoryId, payeeId, transferId, transferAccountId, transferAmount } = entry;
  const expected = { accountId, date, amount, notes, status, categoryId, payeeId, transferId, transferAccountId, transferAmount };
  const token = devices.get("original")!;
  const access = await (await call(token, "money/status")).json();
  expect(access).toMatchObject({ state: "linked", role: "owner", checkedSave: true, checkedDelete: true });
  const save = (body: unknown) => call(token, "money/operation", { context: access.context, method: "PATCH", path: `/transactions/${entry.id}`, body });
  const history = () => listActivity({ limit: 200 }).total;
  const before = history();
  const replies = await Promise.all(["First", "Second"].map(notes => save({ notes, expected })));
  expect(replies.map(reply => reply.status).sort()).toEqual([200, 409]);
  const refusal = await replies.find(reply => reply.status === 409)!.json();
  const saved = await replies.find(reply => reply.status === 200)!.json();
  expect(refusal).toEqual({ error: "This entry changed since you opened it.", current: saved });
  expect((await owner("GET", "/transactions")).items).toMatchObject([{ id: entry.id, notes: saved.notes }]);
  expect(history()).toBe(before + 1);
  // Access is unchanged by the refusal, and a save against the new values goes through.
  expect(await (await call(token, "money/status")).json()).toEqual(access);
  expect((await save({ notes: "Both", expected: { ...expected, notes: saved.notes } })).status).toBe(200);
  expect((await save({ notes: "Neither", expected: { notes: "Both" } })).status).toBe(400);
});

test("an edit on the iPhone that makes a transfer never saves over a payee or category corrected elsewhere unless it's kept", async () => {
  const [current, savings, loan, fund] = [
    await owner("POST", "/accounts", { name: "Current", type: "checking" }), await owner("POST", "/accounts", { name: "Savings", type: "savings" }),
    await owner("POST", "/accounts", { name: "Loan", type: "loan", onBudget: false }), await owner("POST", "/accounts", { name: "Fund", type: "investment", onBudget: false }),
  ];
  const accounts: Account[] = await owner("GET", "/accounts");
  const spent = { accountId: current.id, date: "2026-04-04", amount: -600 };
  const named = async (payeeName: string) => {
    const { payeeId: id } = await owner("POST", "/transactions", { ...spent, payeeName });
    return { id, name: payeeName };
  };
  const [corrected, other] = [await named("Corrected"), await named("Other")];
  const { id: group } = await owner("POST", "/category-groups", { name: "Everyday" });
  const category = await owner("POST", "/categories", { name: "Food", groupId: group });
  const api = (path: string, options?: { method?: string; body?: unknown }) => owner(options?.method ?? "GET", path, options?.body);
  const transfer = { transferId: savings.id, categoryId: null };
  for (const [edit, elsewhere, part] of [
    [{ ...transfer, payee: corrected }, { payeeId: corrected.id }, "payee"],
    [{ ...transfer, payee: other }, { payeeId: corrected.id }, "payee"],
    [transfer, { payeeId: corrected.id }, "payee"],
    // a category is cleared once neither account takes one
    [{ transferId: loan.id, accountId: fund.id, categoryId: category.id }, { categoryId: category.id }, "category"],
    [transfer, { categoryId: category.id }, "category"],
  ] as const) for (const give of [false, true]) {
    const row: Transaction = await owner("POST", "/transactions", { ...spent, payeeName: "Original" });
    const now: Transaction = await owner("PATCH", `/transactions/${row.id}`, elsewhere);
    const draft = { ...entryForm(row, accounts), ...edit, notes: "Rent" };
    const [before, after] = [entryForm(row, accounts), entryForm(now, accounts)];
    const asked = mergeEntry(before, after, draft, accounts);
    expect(asked.conflicts).toEqual([part]);
    const chosen = give ? mergeEntry(before, after, draft, accounts, true).draft : asked.draft;
    // the choice is asked for once
    expect(mergeEntry(after, after, chosen, accounts).conflicts).toEqual([]);
    const input = { accountId: chosen.accountId!, date: chosen.date, amount: -600, notes: chosen.notes, categoryId: chosen.categoryId, status: now.status,
      ...(chosen.transferId ? { transferAccountId: chosen.transferId } : { payeeId: chosen.payee.id }) };
    await saveEntry(api as never, true, now, changes(now, input));
    const { payeeName, categoryId, transferAccountId, accountId, notes } = await owner("GET", `/transactions/${row.id}`);
    expect({ payeeName, categoryId, transferAccountId, accountId, notes }).toEqual(give ?
      { payeeName: now.payeeName, categoryId: now.categoryId, transferAccountId: null, accountId: current.id, notes: "Rent" } :
      { payeeName: null, categoryId: null, transferAccountId: edit.transferId, accountId: "accountId" in edit ? edit.accountId : current.id, notes: "Rent" });
  }
});

test("a transfer moved on the iPhone asks about a category corrected elsewhere, even to an account it still reads as off the budget", async () => {
  const add = async (name: string, onBudget: boolean): Promise<number> => (await owner("POST", "/accounts", { name, type: "checking", onBudget })).id;
  const [current, loan] = [await add("Current", true), await add("Loan", false)];
  const { id: groupId } = await owner("POST", "/category-groups", { name: "Everyday" });
  const [first, corrected] = [await owner("POST", "/categories", { name: "Food", groupId }), await owner("POST", "/categories", { name: "Home", groupId })];
  const api = (path: string, options?: { method?: string; body?: unknown }) => owner(options?.method ?? "GET", path, options?.body);
  for (const [was, picked] of [[null, null], [first.id, null], [first.id, first.id], [first.id, corrected.id]] as const) for (const give of [false, true]) {
    const fund = await add("Fund", false);
    const row: Transaction = await owner("POST", "/transactions", { accountId: current, transferAccountId: loan, date: "2026-04-04", amount: -600, categoryId: was });
    // read before the account joined the budget
    const accounts: Account[] = await owner("GET", "/accounts");
    await owner("PATCH", `/accounts/${fund}`, { onBudget: true });
    const now: Transaction = await owner("PATCH", `/transactions/${row.id}`, { categoryId: corrected.id });
    const [before, after] = [entryForm(row, accounts), entryForm(now, accounts)];
    const draft = { ...before, transferId: fund, received: "", categoryId: picked, notes: "Rent" };
    const asked = mergeEntry(before, after, draft, accounts);
    expect(asked.conflicts).toEqual(["category"]);
    const chosen = give ? mergeEntry(before, after, draft, accounts, true).draft : asked.draft;
    expect(mergeEntry(after, after, chosen, accounts).conflicts).toEqual([]);
    await saveEntry(api as never, true, now, changes(now, { accountId: chosen.accountId!, date: chosen.date, amount: -600, notes: chosen.notes,
      categoryId: chosen.categoryId, status: now.status, transferAccountId: chosen.transferId! }));
    expect(await owner("GET", `/transactions/${row.id}`)).toMatchObject(give ?
      { categoryId: corrected.id, transferAccountId: loan, notes: "Rent" } : { categoryId: null, transferAccountId: fund, notes: "Rent" });
  }
});

test("a transfer picked on the iPhone that the entry already got elsewhere never clears its category, whichever side is chosen", async () => {
  const add = async (name: string, onBudget: boolean): Promise<number> => (await owner("POST", "/accounts", { name, type: "checking", onBudget })).id;
  const [current, loan, fund] = [await add("Current", true), await add("Loan", false), await add("Fund", false)];
  const { id: groupId } = await owner("POST", "/category-groups", { name: "Everyday" });
  const { id: categoryId } = await owner("POST", "/categories", { name: "Food", groupId });
  const accounts: Account[] = await owner("GET", "/accounts");
  const api = (path: string, options?: { method?: string; body?: unknown }) => owner(options?.method ?? "GET", path, options?.body);
  // what each side picks: the same transfer, the same other account, no transfer; and none, over an amount changed there
  for (const [was, picked, elsewhere] of [
    [null, loan, { transferAccountId: loan }], [loan, fund, { transferAccountId: fund }], [loan, null, { transferAccountId: null }], [loan, null, { amount: -700 }],
  ] as const) for (const give of [false, true]) {
    const row: Transaction = await owner("POST", "/transactions", { accountId: current, transferAccountId: was ?? undefined, date: "2026-04-04", amount: -600, categoryId });
    const now: Transaction = await owner("PATCH", `/transactions/${row.id}`, elsewhere);
    expect(now.categoryId).toBe(categoryId);
    const [before, after] = [entryForm(row, accounts), entryForm(now, accounts)];
    // as the picker leaves it
    const chosen = mergeEntry(before, after, { ...before, transferId: picked, received: "", categoryId: null, notes: "Memo" }, accounts, give).draft;
    await saveEntry(api as never, true, now, changes(now, { accountId: chosen.accountId!, date: chosen.date, amount: now.amount, notes: chosen.notes,
      categoryId: chosen.categoryId, status: now.status, ...(chosen.transferId ? { transferAccountId: chosen.transferId } : { payeeId: chosen.payee.id }) }));
    // only the transfer taken off here, and kept, goes with its category, as the form showed
    const own = "amount" in elsewhere && !give;
    expect(await owner("GET", `/transactions/${row.id}`)).toMatchObject({ categoryId: own ? null : categoryId, transferAccountId: own ? null : now.transferAccountId, notes: "Memo" });
  }
});

test("a delete confirmed on what an edit replaces at the same moment never takes the edit with it", async () => {
  const account = await owner("POST", "/accounts", { name: "Current", type: "checking" });
  const savings = await owner("POST", "/accounts", { name: "Savings", type: "savings" });
  const entry: Transaction = await owner("POST", "/transactions", { accountId: account.id, date: "2026-04-04", amount: -600, notes: "Tickets" });
  const transfer: Transaction = await owner("POST", "/transactions", { accountId: account.id, transferAccountId: savings.id, date: "2026-04-04", amount: -500 });
  const token = devices.get("original")!;
  const { context } = await (await call(token, "money/status")).json();
  const send = (method: string, path: string, body: unknown) => call(token, "money/operation", { context, method, path, body });
  const history = () => listActivity({ limit: 200 }).total;
  const shown = async () => ((await owner("GET", "/transactions")) as TransactionPage).items;
  const remove = (rows: Transaction[]) => send("DELETE", "/transactions", { ids: [entry.id, transfer.id], expected: deletionCheck(rows) });

  const rows = await shown();
  expect(rows).toHaveLength(3);
  let before = history();
  // The other side of the transfer, which the delete takes without naming it.
  const [edit, refused] = await Promise.all([send("PATCH", `/transactions/${transfer.transferId}`, { notes: "Rent" }), remove(rows)]);
  // Whichever came first, the edit is kept or was never made.
  if (edit.status === 200) {
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "Operation refused" });
    expect(await shown()).toHaveLength(3);
    expect(history()).toBe(before + 1);
    before = history();
    expect((await remove(await shown())).status).toBe(204);
  } else expect([edit.status, refused.status]).toEqual([404, 204]);
  expect(await shown()).toEqual([]);
  // One line for each of the two entries named, as an unchecked delete writes.
  expect(history()).toBe(before + 2);
});

test("bank callback only stages the code; the initiating owner can finish once and sync the adopted mapping", async () => {
  process.env.FLORIN_PORT = String(await availablePort());
  listener = startMoneyCompatibility();
  expect(listener.port).toBe(Number(process.env.FLORIN_PORT));
  const callback = new URL(CALLBACK_PATH, listener.url);
  const publicUrl = "https://finance.example.test";
  updateSettings("person", { publicUrl });
  expect(await owner("GET", "/mcp-tokens")).toMatchObject({ url: `${publicUrl}/mcp` });
  const bank = { name: "Test bank", country: "FI" };
  let state = "", redirect = "", sessions = 0, pulls = 0;
  const psu: (string | null)[] = [];
  provider = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    switch (new URL(req.url).pathname) {
      case "/application": return Response.json({ name: "Test", active: true, redirect_urls: [publicUrl + CALLBACK_PATH] });
      case "/aspsps": return Response.json({ aspsps: [bank] });
      case "/auth": {
        const auth = await req.json() as { state: string; redirect_url: string };
        state = auth.state;
        redirect = auth.redirect_url;
        return Response.json({ url: "https://bank.example.test/consent" });
      }
      case "/sessions":
        sessions++;
        return Response.json({ session_id: "synthetic-session", aspsp: bank, access: { valid_until: "2099-01-01" },
          accounts: [{ uid: "sample", identification_hash: "stable", currency: "EUR", product: "Checking" }] });
      case "/accounts/sample/transactions":
        pulls++;
        psu.push(req.headers.get("psu-user-agent"));
        return Response.json({ transactions: [] });
      case "/accounts/sample/balances":
        return Response.json({ balances: [{ balance_type: "ITBD", balance_amount: { amount: "25", currency: "EUR" } }] });
      default: return new Response(null, { status: 404 });
    }
  } });
  process.env.FLORIN_ENABLE_BANKING_API = provider.url.origin;
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const status = await owner("PUT", `${banking}/credentials`, { appId: "synthetic", privateKey });
  expect(status).toMatchObject({ application: { redirectRegistered: true }, privateKey: { set: true } });
  expect(JSON.stringify(status)).not.toContain("BEGIN PRIVATE KEY");
  const { flow } = await owner("POST", `${banking}/links`, { bank: bank.name, country: bank.country }) as { flow: string };
  expect(redirect).toBe(publicUrl + CALLBACK_PATH);
  const result = `${banking}/result?flow=${flow}`;
  expect(await owner("GET", result)).toEqual({});
  expect((await fetch(`${callback}?code=fake&state=unknown`)).status).toBe(400);
  const returned = `${callback}?code=fake&state=${state}`;
  expect((await fetch(returned)).status).toBe(200);
  expect((await fetch(returned)).status).toBe(400);
  expect(await owner("GET", result, undefined, "replacement")).toHaveProperty("linkError");
  expect(sessions).toBe(0);
  const [first, second] = await Promise.all([owner("GET", result), owner("GET", result)]);
  expect(first).toEqual({ link: 1 });
  expect(second).toEqual(first);
  expect(sessions).toBe(1);
  const mapped = await owner("POST", `${banking}/links/1/accounts`, { accounts: [{ bankAccountId: 1, accountId: "new" }] });
  expect(mapped).toMatchObject({ error: null });
  expect(psu).toEqual(["Synthetic browser"]);
  await listener.stop(true);
  moveHome("adopted");
  listener = startMoneyCompatibility();
  expect(await owner("GET", `${banking}/links`)).toMatchObject([{ accounts: [{ accountId: 1, bankBalance: 2500 }] }]);
  await Promise.all([owner("POST", `${banking}/links/1/sync`), owner("POST", `${banking}/sync`)]);
  expect(pulls).toBe(2);
  await owner("POST", "/jobs/enable-banking/run");
  expect(pulls).toBe(2);
  const renewal = await owner("POST", `${banking}/links/1/renew`) as { flow: string };
  expect((await fetch(`${callback}?error=access_denied&state=${state}`)).status).toBe(200);
  expect(await owner("GET", `${banking}/result?flow=${renewal.flow}`)).toMatchObject({ linkError: expect.stringContaining("cancelled") });
  expect(sessions).toBe(1);
  expect(await owner("GET", `${banking}/links`)).toMatchObject([{ accounts: [{ accountId: 1 }] }]);
});

test("broker credentials and due times survive restart; manual and scheduled pulls share the job", async () => {
  let snapPulls = 0, flexPulls = 0;
  provider = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
    switch (new URL(req.url).pathname) {
      case "/SendRequest":
        flexPulls++;
        return new Response("<FlexStatementResponse><Status>Success</Status><ReferenceCode>123</ReferenceCode></FlexStatementResponse>");
      case "/GetStatement": return new Response(`<FlexQueryResponse><FlexStatements>
        <FlexStatement accountId="USAMPLE" fromDate="20251201" toDate="20251231">
          <AccountInformation currency="USD"/><EquitySummaryInBase>
          <EquitySummaryByReportDateInBase reportDate="20251231" total="100.00"/>
          </EquitySummaryInBase></FlexStatement></FlexStatements></FlexQueryResponse>`);
      case "/accounts/all": return Response.json({ results: [{ id: "sample", kind: "investment", connection_id: "broker", net_value: { currency: "USD" } }] });
      case "/authorizations": return Response.json([{ id: "broker", brokerage: { name: "Test broker" } }]);
      case "/accounts/sample/balances/v2":
        snapPulls++;
        return Response.json({ net_value: { amount: "20", currency: "USD" }, cash: [], data_freshness: { as_of: "2025-12-31T12:00:00Z" } });
      case "/accounts/sample/positions/all": return Response.json({ results: [] });
      case "/accounts/sample/transactions": return Response.json({ data: [], pagination: { total: 0 } });
      default: return new Response(null, { status: 404 });
    }
  } });
  process.env.FLORIN_IBKR_FLEX_URL = process.env.FLORIN_SNAPTRADE_URL = provider.url.origin;
  const savedSleep = clientOptions.sleep;
  clientOptions.sleep = async () => {};
  const ibkr = await owner("PUT", "/connections/ibkr", { token: "1234567890123456", queryId: "1234" })
    .finally(() => { clientOptions.sleep = savedSleep; });
  expect(ibkr).toMatchObject({ configured: true, lastError: null });
  const snap = await owner("PUT", "/connections/snaptrade", {
    clientId: "synthetic", consumerKey: "synthetic-consumer-key", snaptradeAccountId: "sample", accountId: null,
  });
  expect(snap).toMatchObject({ configured: true, lastError: null, accounts: [{ lastError: null }] });
  expect(statSync(configPath()).mode & 0o777).toBe(0o600);
  const jobs = await owner("GET", "/jobs") as { name: string; nextDueAt: string | null }[];
  expect(jobs.map(job => job.name).sort()).toEqual(["ecb", "enable-banking", "ibkr", "snaptrade"]);
  expect(jobs.find(job => job.name === "snaptrade")?.nextDueAt).toBeTruthy();
  moveHome("adopted");
  expect(await owner("GET", "/jobs")).toEqual(jobs);
  expect(await owner("GET", "/connections/ibkr")).toEqual(ibkr);
  expect(await owner("GET", "/connections/snaptrade")).toEqual(snap);
  await owner("POST", "/jobs/ibkr/run");
  expect(flexPulls).toBe(1);
  await Promise.all([owner("POST", "/jobs/snaptrade/run"), owner("POST", "/connections/snaptrade/sync")]);
  expect(snapPulls).toBe(2);
  await expect(owner("POST", "/jobs/update/run")).rejects.toThrow();
  await expect(owner("GET", "/calendar")).rejects.toThrow();
}, 10_000);

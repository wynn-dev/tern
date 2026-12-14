// Money inside Tern: a bank's return reaches a dialog on every page, maps a
// link the cached status doesn't know yet, and says when the flow ran out.
// Synthetic data only; Tern's bridge is replaced by a local fetch.
import { afterEach, expect, mock, setSystemTime, test } from "bun:test";
import { GlobalWindow } from "happy-dom";

const win = new GlobalWindow({ url: "http://127.0.0.1:17431/" });
const g = globalThis as Record<string, unknown>;
for (const k of Object.getOwnPropertyNames(win)) {
  if (k in globalThis && !/^(Event|EventTarget|\w+Event)$/.test(k)) continue;
  try { g[k] = (win as unknown as Record<string, unknown>)[k]; } catch {}
}
Object.assign(g, { window: win, document: win.document, navigator: win.navigator, location: win.location, history: win.history, IS_REACT_ACT_ENVIRONMENT: true });

// What Money's layout gets inside Tern: embedded, owner, Tern answering /api.
let answer: (path: string) => unknown = () => ({});
await mock.module(`${import.meta.dir}/../money/src/lib/platform.ts`, () => ({
  embedded: true,
  request: async (url: string) => Response.json(await answer(url)),
  canManage: () => true,
  clientCode: () => undefined,
  openExternal: () => {},
  download: () => {},
  hostShell: () => true,
  hostBack: () => false,
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { awaitBank, ebQueries, FLOW_EXPIRED, FLOW_MS, onBankReturn, takeBankReturn } = await import("../money/src/components/connections/enable-banking/api");
const { BankReturns, ConnectBankDialog } = await import("../money/src/components/connections/enable-banking/connect-bank-dialog");
const { PENDING_MS } = await import("../money/src/server/enablebanking/index");

const app = { id: "synthetic", set: true };
const status = (links: object[]) => ({
  appId: app, privateKey: app, applicationError: null, redirectUrl: "https://money.example.test/callback",
  application: { redirectRegistered: true, countries: ["FI"], environment: "SANDBOX" }, links,
});
const fresh = { id: 7, bank: "Synthetic Bank", accounts: [{ id: 70, accountId: null, name: "Synthetic current", identifier: "FI00 0000", currency: "EUR", suggestedAccountId: null }] };

let root: ReturnType<typeof createRoot>;
let client: InstanceType<typeof QueryClient>;
async function mount(node: React.ReactNode) {
  // Like Money's own QueryClient inside Tern: nothing refetches for 30 s.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30000 } } });
  const el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
}
const dialogs = () => [...document.querySelectorAll('[role="dialog"]')];
async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await act(() => new Promise((r) => setTimeout(r, 5)));
  expect(check()).toBe(true);
}

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  setSystemTime();
  takeBankReturn();
  client?.clear();
});

test("Money waits for a bank flow as long as Tern keeps it, then says it ran out", async () => {
  expect(FLOW_MS).toBe(PENDING_MS);
  const start = new Date("2026-12-14T10:00:00Z").getTime();
  setSystemTime(start);
  answer = () => ({});
  let reported = 0;
  const stop = onBankReturn(() => reported++);
  const done = awaitBank("synthetic-flow", 1);
  // 16 minutes in, the old 15-minute limit: still asking.
  setSystemTime(start + 16 * 60_000);
  await new Promise((r) => setTimeout(r, 20));
  expect(reported).toBe(0);
  setSystemTime(start + 29 * 60_000);
  await new Promise((r) => setTimeout(r, 20));
  expect(reported).toBe(0);
  // Tern's answer at 29 minutes still lands.
  answer = (url) => (url.includes("/result?flow=synthetic-flow") ? { link: 7 } : {});
  await done;
  expect(reported).toBe(1);
  expect(takeBankReturn()).toEqual({ link: 7, linked: undefined, linkError: undefined });

  // A flow Tern never answers ends with words the person sees.
  answer = () => ({});
  const late = awaitBank("synthetic-silent", 1);
  setSystemTime(start + 60 * 60_000);
  await late;
  expect(reported).toBe(2);
  expect(takeBankReturn()).toEqual({ linkError: FLOW_EXPIRED });
  stop();
});

test("a fresh consent maps accounts even while the cached status predates it", async () => {
  answer = (url) =>
    url.endsWith("/connections/enable-banking") ? status([fresh])
    : url.endsWith("/accounts") ? []
    : url.includes("/result?") ? { link: 7 }
    : {};
  await mount(<ConnectBankDialog open={false} onOpenChange={() => {}} />);
  // Status read just before the bank: fresh for 30 s, without link 7.
  client.setQueryData(ebQueries.status().queryKey, status([]) as never);
  await act(() => awaitBank("synthetic-flow", 1));
  await until(() => document.body.textContent!.includes("Synthetic current"));
  expect(document.body.textContent).toContain("Link to which account?");
  expect(document.body.textContent).not.toContain("This bank link is gone");
});

test("a renewal from the masthead on a page without a bank dialog still comes back", async () => {
  const refreshed = Promise.withResolvers<ReturnType<typeof status>>();
  answer = (url) =>
    url.endsWith("/connections/enable-banking") ? refreshed.promise
    : url.endsWith("/accounts") ? []
    : url.includes("/result?") ? { link: 7 }
    : {};
  // Budget, Transactions, Reports: only the layout's BankReturns is mounted.
  await mount(<BankReturns />);
  client.setQueryData(ebQueries.status().queryKey, status([{ ...fresh, accounts: [] }]) as never);
  client.setQueryData(["accounts"], []);
  expect(dialogs()).toHaveLength(0);
  await act(() => awaitBank("synthetic-renewal", 1));
  await until(() => dialogs().length === 1);
  expect(document.body.textContent).not.toContain("is linked already");
  refreshed.resolve(status([fresh]));
  await until(() => document.body.textContent!.includes("Synthetic current"));
  expect(dialogs()).toHaveLength(1);
});

test("a cancelled or expired renewal shows its error on any page", async () => {
  answer = (url) =>
    url.endsWith("/connections/enable-banking") ? status([])
    : url.includes("/result?") ? { linkError: "Synthetic Bank cancelled the renewal." }
    : {};
  await mount(<BankReturns />);
  await act(() => awaitBank("synthetic-renewal", 1));
  await until(() => document.body.textContent!.includes("Synthetic Bank cancelled the renewal."));
  expect(dialogs()).toHaveLength(1);
});

test("a page's own bank dialog keeps the return; the layout's stays closed", async () => {
  const savings = { id: 3, name: "Synthetic savings", currency: "EUR", closed: false, provider: null };
  answer = (url) =>
    url.endsWith("/connections/enable-banking") ? status([fresh])
    : url.endsWith("/accounts") ? [savings]
    : url.includes("/result?") ? { link: 7 }
    : {};
  // The layout's catcher first in the tree, so it would see the return first.
  await mount(
    <>
      <BankReturns />
      <ConnectBankDialog open={false} onOpenChange={() => {}} accountId={3} />
    </>
  );
  await act(() => awaitBank("synthetic-flow", 1));
  await until(() => document.body.textContent!.includes("Synthetic current"));
  expect(dialogs()).toHaveLength(1);
  // Only the account page's dialog suggests its account for the bank's.
  expect(document.querySelector('[aria-label="Account for Synthetic current"]')!.textContent).toContain("Synthetic savings");
});

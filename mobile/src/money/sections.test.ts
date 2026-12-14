import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { hosted, wrapper } from "./frame";
import { hostChannel, pageOf, pagesOf, SECTIONS, sectionOf } from "./sections";

test("Money's places are the eight Tern's sidebar lists, in its order, and nothing else is one", () => {
  expect(SECTIONS.map(s => s.label)).toEqual(["Home", "Transactions", "Budget", "Accounts", "Reports", "Subscriptions", "Activity", "Settings"]);
  expect(sectionOf("/accounts")).toBe("/accounts");
  for (const value of ["/accounts/12", "/setup", "", null, undefined, 1, "javascript:alert(1)", "/settings?x=1"]) expect(sectionOf(value)).toBeNull();
});

test("nothing goes to a Money that never said where it is: an older one fails on go and theme", () => {
  const sent: unknown[] = [];
  const host = hostChannel(m => sent.push(m), "light");
  host.go("/budget");
  host.theme("dark");
  expect(host.navigated({}, "dark")).toBeNull();
  expect(host.navigated({ section: "/accounts/3", page: "/reports/spending" }, "dark")).toBeNull();
  host.go("/budget");
  expect(sent).toEqual([]);
});

test("once Money reports its place, Tern can send it elsewhere and keep its theme, catching up on a change as it opened", () => {
  const sent: unknown[] = [];
  const host = hostChannel(m => sent.push(m), "light");
  host.theme("dark");
  expect(host.navigated({ section: "/" }, "dark")).toEqual({ section: "/", page: null });
  expect(sent).toEqual([{ type: "theme", value: "dark" }]);
  host.theme("dark");
  expect(host.navigated({ section: "/budget" }, "dark")).toEqual({ section: "/budget", page: null });
  host.go("/reports");
  host.go("/nowhere" as never);
  host.theme("light");
  expect(sent).toEqual([{ type: "theme", value: "dark" }, { type: "go", to: "/reports" }, { type: "theme", value: "light" }]);
});

test("Reports and Settings list their pages under them, and Money's page is one of its section's or none", () => {
  expect(pagesOf("/reports").map(p => p.label)).toEqual(["Net worth", "Spending", "Income & expenses", "Cash flow"]);
  expect(pagesOf("/settings").map(p => p.label)).toEqual(["General", "Connections", "Payees", "Rules"]);
  expect(pagesOf("/accounts")).toEqual([]);
  expect(pageOf("/reports", "/reports/cash-flow")).toBe("/reports/cash-flow");
  // a report's index, another section's page, or an older Money's silence: no page
  for (const value of [undefined, "/reports", "/settings?section=rules", "/reports/net-worth?range=1y", 1]) expect(pageOf("/reports", value)).toBeNull();
  // Settings on its own is General, as Money shows it
  expect(pageOf("/settings", undefined)).toBe("/settings?section=general");
  expect(pageOf("/settings", "/settings?section=payees")).toBe("/settings?section=payees");
  expect(pageOf("/accounts", "/reports/spending")).toBeNull();
});

test("Tern sends Money to a page inside a section, and nowhere else", () => {
  const sent: unknown[] = [];
  const host = hostChannel(m => sent.push(m), "light");
  host.go("/reports/spending");
  expect(host.navigated({ section: "/reports", page: "/reports/spending" }, "light")).toEqual({ section: "/reports", page: "/reports/spending" });
  host.go("/settings?section=rules");
  host.go("/reports/spending");
  for (const to of ["/reports/taxes", "/settings?section=general&x=1", "/accounts/3", "https://example.com"]) host.go(to as never);
  expect(sent).toEqual([{ type: "go", to: "/settings?section=rules" }, { type: "go", to: "/reports/spending" }]);
});

test("hosted on the phone, Money opens in Tern's theme with Tern's shell, before its first paint", () => {
  expect(hosted('<!doctype html><html lang="en" class="old"><head></head></html>', "dark"))
    .toBe('<!doctype html><html lang="en" class="dark host-shell host-phone"><head></head></html>');
  expect(hosted("<!DOCTYPE html><head></head>", "light")).toBe('<!DOCTYPE html><html class="host-shell host-phone"><head></head>');
  expect(hosted("<p>x</p>", "light")).toBe('<html class="host-shell host-phone"><p>x</p>');
});

function start(html: string) {
  const messages: unknown[] = [];
  const frame = { srcdoc: "", contentWindow: {}, style: {}, setAttribute() {}, remove() {} };
  const handlers: Record<string, (event?: unknown) => void> = {};
  const window = { addEventListener(name: string, cb: () => void) { handlers[name] = cb; }, ReactNativeWebView: { postMessage() {} } };
  runInNewContext(html.split("<body><script>")[1].split("</script>")[0], { window, document: { createElement: () => frame, body: { appendChild() {} } }, crypto });
  handlers.load();
  handlers.message({ data: { type: "florin:ready" }, source: frame.contentWindow, origin: "null", ports: [{ postMessage: (m: unknown) => messages.push(m) }] });
  return { messages, srcdoc: frame.srcdoc };
}

test("the phone asks Money for the host's shell, Back and theme; without a theme, Money starts as it always has", () => {
  const bundle = "<!doctype html><html><body></body></html>";
  const dark = start(wrapper(bundle, 4, "owner", undefined, "dark"));
  expect(dark.messages).toEqual([{ type: "start", role: "owner", open: 4, shell: "host", back: "host", theme: "dark" }]);
  expect(dark.srcdoc).toBe('<!doctype html><html class="dark host-shell host-phone"><body></body></html>');
  // beneath Money, the page follows the system, so a theme changed while Money is open leaves no strip of the old one
  expect(wrapper(bundle, undefined, "ledger", undefined, "light")).toContain("html{background:#fff}@media (prefers-color-scheme:dark){html{background:#000}}");
  const plain = start(wrapper(bundle));
  expect(plain.messages).toEqual([{ type: "start" }]);
  expect(plain.srcdoc).toBe(bundle);
  expect(wrapper(bundle)).toContain("color-scheme:light dark}</style>");
});

import { expect, test } from "bun:test";
import { location, pageOf, pagesOf, SECTIONS, sectionOf, stays } from "./sections";

test("Money's places are the eight Tern's sidebar lists, in its order, and nothing else is one", () => {
  expect(SECTIONS.map(s => s.label)).toEqual(["Home", "Transactions", "Budget", "Accounts", "Reports", "Subscriptions", "Activity", "Settings"]);
  expect(sectionOf("/accounts")).toBe("/accounts");
  for (const value of ["/accounts/12", "/setup", "", null, undefined, 1, "javascript:alert(1)", "/settings?x=1"]) expect(sectionOf(value)).toBeNull();
});

test("Reports and Settings list their pages under them, and Money's page is one of its section's or none", () => {
  expect(pagesOf("/reports").map(p => p.label)).toEqual(["Net worth", "Spending", "Income & expenses", "Cash flow"]);
  expect(pagesOf("/settings").map(p => p.label)).toEqual(["General", "Connections", "Payees", "Rules"]);
  expect(pagesOf("/settings", false).map(p => p.label)).toEqual(["General", "Payees", "Rules"]);
  expect(pagesOf("/accounts")).toEqual([]);
  expect(pageOf("/reports", "/reports/cash-flow")).toBe("/reports/cash-flow");
  // a report's index, another section's page, or an older Money's silence: no page
  for (const value of [undefined, "/reports", "/settings?section=rules", "/reports/net-worth?range=1y", 1]) expect(pageOf("/reports", value)).toBeNull();
  // Settings on its own is General, as Money shows it
  expect(pageOf("/settings", undefined)).toBe("/settings?section=general");
  expect(pageOf("/settings", "/settings?section=payees")).toBe("/settings?section=payees");
  expect(pageOf("/accounts", "/reports/spending")).toBeNull();
});

test("choosing the place Money is in still asks and goes, so an open editor closes; only the open report or Settings page stays", () => {
  // New transaction is open over Transactions, and Money has no Back history yet
  expect(stays("/transactions", { section: "/transactions", page: null })).toBe(false);
  expect(stays("/", { section: "/", page: null })).toBe(false);
  // from a page inside a section, its row goes back to the section's start
  expect(stays("/reports", { section: "/reports", page: "/reports/cash-flow" })).toBe(false);
  expect(stays("/reports/spending", { section: "/reports", page: "/reports/cash-flow" })).toBe(false);
  // the page already open, or Settings while it shows General
  expect(stays("/reports/cash-flow", { section: "/reports", page: "/reports/cash-flow" })).toBe(true);
  expect(stays("/settings", { section: "/settings", page: "/settings?section=general" })).toBe(true);
  expect(stays("/settings?section=general", { section: "/settings", page: "/settings?section=general" })).toBe(true);
  expect(stays("/settings", { section: "/settings", page: "/settings?section=rules" })).toBe(false);
});

test("detail routes keep the right menu selected", () => {
  expect(location("/accounts/21?from=2025-03-01").section).toBe("/accounts");
  expect(location("/reports/spending?range=1y").page).toBe("/reports/spending");
  expect(location("/settings?section=connections#ibkr").page).toBe("/settings?section=connections");
});

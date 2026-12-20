import { describe, expect, it } from "bun:test";
import {
  accountUrl,
  actionUrl,
  activityUrl,
  budgetUrl,
  homeUrl,
  parseInsightsRoute,
  reportUrl,
  subscriptionsUrl,
  transactionsUrl,
} from "./routes";

describe("insights routes", () => {
  it("parses and builds Home routes with optional through date", () => {
    expect(parseInsightsRoute("/")).toEqual({ kind: "home", through: undefined });
    expect(parseInsightsRoute(homeUrl({ through: "2026-05-12" }))).toEqual({
      kind: "home",
      through: "2026-05-12",
    });
    expect(parseInsightsRoute("/?concept=c&through=2026-05-12")).toEqual({
      kind: "home",
      through: "2026-05-12",
    });
  });

  it("parses and builds Budget routes", () => {
    expect(parseInsightsRoute("/budget", "2026-05")).toEqual({
      kind: "budget",
      month: "2026-05",
      search: {},
    });
    const url = budgetUrl("2026-04", { categoryId: 12, hidden: true });
    expect(parseInsightsRoute(url, "2026-05")).toEqual({
      kind: "budget",
      month: "2026-04",
      search: { categoryId: 12, hidden: true },
    });
  });

  it("parses and builds Report routes preserving custom ranges and accounts", () => {
    expect(parseInsightsRoute("/reports")).toEqual({
      kind: "reports",
      report: "net-worth",
      search: {},
    });
    const url = reportUrl("spending", {
      range: "custom",
      from: "2026-01-01",
      to: "2026-03-31",
      accounts: [1, 3],
    });
    expect(parseInsightsRoute(url)).toEqual({
      kind: "reports",
      report: "spending",
      search: {
        range: "custom",
        from: "2026-01-01",
        to: "2026-03-31",
        accounts: [1, 3],
      },
    });
  });

  it("parses and builds Subscriptions and Activity routes", () => {
    expect(parseInsightsRoute(subscriptionsUrl("new"))).toEqual({
      kind: "subscriptions",
      open: "new",
    });
    expect(parseInsightsRoute(subscriptionsUrl(7))).toEqual({
      kind: "subscriptions",
      open: 7,
    });
    const act = activityUrl({
      source: "mcp:",
      kind: "transactions",
      from: "2026-05-01",
      to: "2026-05-10",
      entry: 99,
    });
    expect(parseInsightsRoute(act)).toEqual({
      kind: "activity",
      search: {
        source: "mcp:",
        kind: "transactions",
        from: "2026-05-01",
        to: "2026-05-10",
        entry: 99,
      },
    });
  });

  it("builds transaction, account and attention drill-down URLs", () => {
    expect(
      transactionsUrl({
        scope: "spending",
        from: "2026-05-01",
        to: "2026-05-31",
        categoryIds: [4, 5],
        accountIds: [2],
      }),
    ).toBe("/transactions?scope=spending&from=2026-05-01&to=2026-05-31&accountIds=2&categoryIds=4%2C5");

    expect(accountUrl(3, { from: "2026-01-01", to: "2026-05-31" })).toBe(
      "/accounts/3?from=2026-01-01&to=2026-05-31",
    );

    expect(
      actionUrl({
        to: "/settings",
        search: { section: "connections" },
        hash: "enable-banking",
      }),
    ).toBe("/settings?section=connections#enable-banking");
  });
});

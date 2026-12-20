import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assignDelta,
  budgetCarry,
  budgetMonthsFromLines,
  budgetShortfalls,
  collectConnectionIssues,
  combinedSubscriptionTotal,
  describeBudgetChange,
  describeSyncResult,
  foldRuns,
  isPlanDraftDirty,
  monthPeriod,
  perMonth,
  planProgress,
  previewMove,
  renewalSummary,
  reportEntryDrill,
  reportQuery,
  rowEvidence,
  runSummary,
  spendingComparison,
  spendingDrivers,
  wealthComposition,
} from "./logic";
import type {
  ActivityEntry,
  BudgetMonth,
  HistoryLine,
  SpendingReport,
  Subscriptions,
} from "./types";

const sampleBudget: BudgetMonth = {
  month: "2026-05",
  firstMonth: "2025-01",
  income: 400000,
  budgeted: 150000,
  activity: -120000,
  available: 30000,
  overspent: 5000,
  lastMonthOverspent: 0,
  toBudget: 250000,
  goal: { amount: 200000, planned: 150000, spent: 120000, left: 80000 },
  groups: [
    {
      id: 1,
      name: "Essentials",
      budgeted: 150000,
      activity: -120000,
      available: 30000,
      categories: [
        {
          id: 10,
          name: "Groceries",
          hidden: false,
          outsideGoal: false,
          budgeted: 100000,
          activity: -65000,
          available: 35000,
        },
        {
          id: 11,
          name: "Dining",
          hidden: false,
          outsideGoal: false,
          budgeted: 50000,
          activity: -55000,
          available: -5000,
        },
      ],
    },
  ],
};

describe("insights domain logic", () => {
  it("computes optimistic budget assign and move previews accurately", () => {
    expect(budgetCarry(sampleBudget.groups[0].categories[0])).toBe(0);
    expect(budgetShortfalls(sampleBudget).map((c) => c.id)).toEqual([11]);

    const assigned = assignDelta(sampleBudget, 11, 5000);
    expect(assigned.toBudget).toBe(245000);
    expect(assigned.overspent).toBe(0);
    expect(assigned.groups[0].categories[1].available).toBe(0);

    const moved = previewMove(sampleBudget, {
      fromCategoryId: 10,
      toCategoryId: 11,
      amount: 5000,
    });
    expect(moved.toBudget).toBe(250000);
    expect(moved.overspent).toBe(0);
    expect(moved.groups[0].categories[0].available).toBe(30000);
    expect(moved.groups[0].categories[1].available).toBe(0);
  });

  it("describes budget changes and computes plan progress", () => {
    const progress = planProgress(sampleBudget);
    expect(progress.used).toBe(120000);
    expect(progress.target).toBe(200000);
    expect(progress.drill.scope).toBe("goal");

    const text = describeBudgetChange(
      {
        id: 1,
        entry: 42,
        into: true,
        at: "2026-05-10T10:00:00Z",
        actor: "person",
        summary: "Moved GBP 50.00 from Groceries to Dining in 2026-05",
      },
      "2026-05",
    );
    expect(text).toContain("You moved");
    expect(text).toContain("Groceries");
  });

  it("never sums subscription totals across currencies when FX is missing", () => {
    const subs: Subscriptions = {
      today: "2026-05-10",
      currency: "GBP",
      subscriptions: [
        {
          id: 1,
          name: "iCloud+",
          amount: 899,
          currency: "GBP",
          cadence: "monthly",
          anchor: "2026-01-12",
          active: true,
          source: "manual",
          accountName: null,
          charges: [],
          nextRenewal: "2026-05-12",
        },
        {
          id: 2,
          name: "Foreign Tool",
          amount: 12000,
          currency: "USD",
          cadence: "yearly",
          anchor: "2026-05-20",
          active: true,
          source: "manual",
          accountName: null,
          charges: [],
          nextRenewal: "2026-05-20",
        },
      ],
      suggestions: [],
      totals: [
        { currency: "GBP", monthly: 899, yearly: 10788, converted: { monthly: 899, yearly: 10788 } },
        { currency: "USD", monthly: 1000, yearly: 12000, converted: null },
      ],
    };

    expect(combinedSubscriptionTotal(subs)).toBeNull();
    expect(perMonth(subs.subscriptions[1])).toBe(1000);
    const summary = renewalSummary(subs, 3);
    expect(summary.monthly).toBeNull();
    expect(summary.separateTotals).toHaveLength(2);
    expect(summary.upcoming[0].name).toBe("iCloud+");
  });

  it("preserves exact date ranges and account filters in report drills", () => {
    const q = reportQuery({ range: "custom", from: "2026-02-01", to: "2026-04-30", accounts: [2, 5] });
    expect(q).toEqual({ from: "2026-02-01", to: "2026-04-30", accountIds: [2, 5] });

    const clipped = monthPeriod({ from: "2026-02-15", to: "2026-04-10" }, "2026-02");
    expect(clipped.from).toBe("2026-02-15");
    expect(clipped.to).toBe("2026-02-28");

    const drill = reportEntryDrill("spending", clipped, [2, 5], 10);
    expect(drill).toEqual({
      scope: "spending",
      from: "2026-02-15",
      to: "2026-02-28",
      accountIds: [2, 5],
      categoryIds: [10],
    });
  });

  it("extracts spending drivers and wealth composition safely on missing FX", () => {
    const report: SpendingReport = {
      from: "2026-05-01",
      to: "2026-05-15",
      dataFrom: "2026-01-01",
      months: 1,
      previousFrom: "2026-04-01",
      previousTo: "2026-04-15",
      total: 80000,
      previousTotal: 60000,
      groups: [
        {
          groupId: 1,
          name: "Living",
          amount: 80000,
          previous: 60000,
          categories: [
            { categoryId: 10, name: "Groceries", amount: 50000, previous: 35000 },
            { categoryId: 11, name: "Travel", amount: 30000, previous: 25000 },
          ],
        },
      ],
    };
    expect(spendingComparison(report)).toEqual({ from: "2026-04-01", to: "2026-04-15" });
    expect(spendingDrivers(report)[0].name).toBe("Groceries");

    // If any account has null converted end balance, wealthComposition returns [] instead of a broken sum.
    expect(
      wealthComposition(
        [
          { id: 1, end: 50000 },
          { id: 2, end: null },
        ],
        [
          { id: 1, type: "checking" },
          { id: 2, type: "investment" },
        ],
      ),
    ).toEqual([]);
  });

  it("folds consecutive activity runs, preserves deep-linked entry, and tracks later reclassifications", () => {
    const mk = (id: number, min: number): ActivityEntry => ({
      id,
      at: `2026-05-10T10:${String(min).padStart(2, "0")}:00Z`,
      actor: "mcp:Claude",
      kind: "transactions",
      summary: "categorised 2 transactions",
      count: 2,
      transactions: 2,
      lines: [],
      lineCount: 0,
    });
    const list = [mk(4, 15), mk(3, 12), mk(2, 10), mk(1, 5)];
    const folded = foldRuns(list, { keep: 3 });
    expect(folded.some((i) => i.type === "entry" && i.entry.id === 3)).toBe(true);
    expect(runSummary([mk(4, 15), mk(2, 10)])).toBe("categorised 4 transactions");

    const history: HistoryLine[] = [
      { id: 1, batch: 10, at: "2026-05-09T09:00:00Z", actor: "bank-sync", text: "Added" },
      { id: 2, batch: 11, at: "2026-05-09T10:00:00Z", actor: "person", text: "Category set to Dining" },
      { id: 3, batch: 12, at: "2026-05-10T10:00:00Z", actor: "mcp:Claude", text: "Category set to Groceries" },
      { id: 4, batch: 13, at: "2026-05-11T10:00:00Z", actor: "person", text: "Category set to Household" },
    ];
    const ev = rowEvidence(history, 12);
    expect(ev.did[0]).toMatchObject({ field: "Category", was: "Dining", value: "Groceries" });
    expect(ev.later).toHaveLength(1);
    expect(ev.later[0].text).toBe("Category set to Household");

    expect(budgetMonthsFromLines(["Moved £50 in 2026-05", "Planned £200 in 2026-06"])).toEqual([
      "2026-05",
      "2026-06",
    ]);
  });

  it("collects connection issues cleanly across providers", () => {
    const issues = collectConnectionIssues(
      {
        links: [
          {
            id: 1,
            bank: "Monzo",
            state: "expired",
            validUntil: null,
            daysLeft: 0,
            lastSyncAt: null,
            lastError: null,
            syncing: false,
          },
        ],
      },
      { configured: true, lastPullAt: null, nextPullAllowedAt: null, lastError: "Your Flex token has expired.", running: false },
      null,
    );
    expect(issues).toHaveLength(2);
    expect(issues[0].name).toBe("Monzo");
    expect(issues[1].settingsProvider).toBe("ibkr");

    expect(
      describeSyncResult({ error: "Bank session expired." }, "Monzo"),
    ).toBe("Bank session expired");
    expect(
      describeSyncResult({ lastError: "Flex token invalid." }, "Interactive Brokers"),
    ).toBe("Flex token invalid");
    expect(
      describeSyncResult({
        accounts: [
          { name: "Schwab", value: 10000, asOf: "2026-05-10", lastError: null },
          { name: "Vanguard", value: null, asOf: null, lastError: "Broker rate limited." },
        ],
      }),
    ).toBe("Vanguard: Broker rate limited");
    expect(
      describeSyncResult({
        accounts: [{ name: "IBKR", value: null, asOf: null, lastError: null }],
      }),
    ).toBe("Still waiting for a valuation");
    expect(
      describeSyncResult({ added: 3, updated: 1, matched: 2, removed: 0 }, "Monzo"),
    ).toBe("3 added, 1 updated");
  });

  it("tracks budget plan draft dirtiness across unchanged, modified, and invalid edits", () => {
    expect(isPlanDraftDirty(undefined, 40000, "GBP")).toBe(false);
    expect(isPlanDraftDirty("400", 40000, "GBP")).toBe(false);
    expect(isPlanDraftDirty("400.00", 40000, "GBP")).toBe(false);
    expect(isPlanDraftDirty("450", 40000, "GBP")).toBe(true);
    expect(isPlanDraftDirty("", 40000, "GBP")).toBe(true);
    expect(isPlanDraftDirty("abc", 40000, "GBP")).toBe(true);
    expect(isPlanDraftDirty("0", 0, "GBP")).toBe(false);
    expect(isPlanDraftDirty("500", 500, "JPY")).toBe(false);
    expect(isPlanDraftDirty("501", 500, "JPY")).toBe(true);
  });

  it("contains zero middle-dot separators or Florin branding in insights UI files", () => {
    const dir = import.meta.dir;
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
    for (const file of files) {
      if (file.endsWith(".test.ts")) continue;
      const source = readFileSync(join(dir, file), "utf8");
      expect(source).not.toContain("·");
      expect(source.toLowerCase()).not.toContain("florin");
    }
  });
});

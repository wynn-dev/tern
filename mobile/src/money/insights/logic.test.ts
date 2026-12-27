import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { operation } from "../operation";
import { getInsightsTimeZone, setInsightsTimeZone, today } from "./format";
import {
  activityEntries,
  attentionPostPath,
  assignDelta,
  activityHeadline,
  budgetCarry,
  budgetLine,
  budgetShare,
  budgetSums,
  budgetMonthsFromLines,
  budgetShortfalls,
  collectConnectionIssues,
  combinedSubscriptionTotal,
  describeBudgetChange,
  describeSyncResult,
  foldRuns,
  groupAttentionItems,
  homePaceSummary,
  paceSentence,
  homePlanSummary,
  isPlanDraftDirty,
  monthPeriod,
  netWorthSummary,
  payeeLabel,
  perMonth,
  planProgress,
  previewMove,
  renewalDayTotal,
  renewalSummary,
  reportEntryDrill,
  reportQuery,
  rowEvidence,
  runSummary,
  spendingComparison,
  spendingDrivers,
  spendingPaceDomain,
  toActivityFilter,
  wealthComposition,
} from "./logic";
import type {
  ActivityEntry,
  BudgetMonth,
  HistoryLine,
  NetWorthReport,
  SpendingByDay,
  SpendingReport,
  Subscriptions,
} from "./types";

it("keeps recovery requests owner-only and shows each attention item once", () => {
  for (const post of ["/api/connections/enable-banking/links/1/renew", "/api/connections/enable-banking/links/1/sync", "/api/connections/ibkr/pull"]) {
    const request = { method: "POST", path: attentionPostPath(post), body: post.endsWith("renew") ? { returnTo: "/" } : undefined };
    expect(operation(request, "owner")?.path).toBe(post.slice(4));
    expect(operation(request, "ledger")).toBeNull();
  }
  const items = ["bank:1", "ibkr", "uncategorized", "overspent:1", "overspent:2"].map(id => ({
    id, text: id, who: "person" as const, since: "", action: { label: "Review", to: "/settings" },
  }));
  expect(groupAttentionItems(items, 3, [{ id: 1 }]).flat().map(item => item.id)).toEqual(["bank:1", "ibkr", "overspent:2"]);
  expect(collectConnectionIssues({ links: [{ id: 1, bank: "Bank", state: "expired", validUntil: null,
    daysLeft: 0, lastSyncAt: null, lastError: null, syncing: false }] },
    { configured: true, lastPullAt: null, nextPullAllowedAt: null, lastError: "Failed", running: false }, null, items)).toEqual([]);
});

it("uses opening balances for change and closing conversions even with gaps in history", () => {
  const date = "2026-04-30";
  const report: NetWorthReport = {
    from: date, to: date, dataFrom: date, step: "day", missingRates: false, leftOut: [],
    points: [{ date, netWorth: 10000, assets: 10000, liabilities: 0 }],
    accounts: [{ id: 1, name: "Checking", currency: "EUR", group: "cash", closed: false,
      start: 0, end: 10000, change: 10000, startConversion: null, endConversion: null }],
  };
  expect(netWorthSummary(report)).toEqual({ latest: 10000, change: 10000 });
  report.missingRates = true;
  report.accounts.push({ ...report.accounts[0], id: 2, name: "Savings", currency: "USD", start: null, end: 90000, change: null });
  report.points[0].netWorth = 100000;
  expect(netWorthSummary(report)).toEqual({ latest: 100000, change: null });
  report.leftOut = ["Savings"];
  report.accounts[1].end = null;
  report.points[0].netWorth = 10000;
  expect(netWorthSummary(report)).toEqual({ latest: 10000, change: null });
  report.accounts.shift();
  report.points[0].netWorth = 0;
  expect(netWorthSummary(report)).toEqual({ latest: null, change: null });
});

it("uses the ledger day for Activity, including daylight saving and signed transfers", () => {
  const previous = getInsightsTimeZone();
  try {
    setInsightsTimeZone("America/Los_Angeles");
    expect(today(new Date("2026-12-20T03:00:00Z"))).toBe("2026-12-19");
    expect(toActivityFilter({ from: "2026-03-08", to: "2026-03-08" })).toMatchObject({
      from: "2026-03-08T08:00:00.000Z", to: "2026-03-09T07:00:00.000Z",
    });
  } finally {
    setInsightsTimeZone(previous);
  }
  const transfer = { transferAccountName: "Checking", payeeName: null, importedPayee: null };
  expect(payeeLabel({ ...transfer, amount: 100 })).toBe("Transfer from Checking");
  expect(payeeLabel({ ...transfer, amount: -100 })).toBe("Transfer to Checking");
});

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

  it("totals a renewal day in one currency, converting only when every rate is known", () => {
    const gbp = { id: 1, name: "iCloud+", amount: 899, currency: "GBP", cadence: "monthly" as const, anchor: "2026-05-20",
      active: true, source: "manual" as const, accountName: null, charges: [], nextRenewal: "2026-05-20" };
    const usd = { ...gbp, id: 2, name: "Tool", amount: 1000, currency: "USD" };
    const day = [{ date: "2026-05-20", subscription: gbp }, { date: "2026-05-20", subscription: usd }];
    const base = { today: "2026-05-01", currency: "GBP", subscriptions: [gbp, usd], suggestions: [] };
    const unknown = { ...base, totals: [
      { currency: "GBP", monthly: 899, yearly: 10788, converted: { monthly: 899, yearly: 10788 } },
      { currency: "USD", monthly: 1000, yearly: 12000, converted: null },
    ] };
    expect(renewalDayTotal(unknown, day)).toEqual({ amount: 899, currency: "GBP", converted: false, others: [{ currency: "USD", amount: 1000 }] });
    const known = { ...base, totals: [unknown.totals[0], { ...unknown.totals[1], converted: { monthly: 800, yearly: 9600 } }] };
    expect(renewalDayTotal(known, day)).toEqual({ amount: 1699, currency: "GBP", converted: true, others: [] });
    expect(renewalDayTotal(known, [day[1]])).toEqual({ amount: 1000, currency: "USD", converted: false, others: [] });
    expect(renewalDayTotal(known, [])).toEqual({ amount: 0, currency: "GBP", converted: false, others: [] });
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
    expect(activityEntries([{ items: list.slice(0, 2), next: 3 }, { items: list.slice(1, 3), next: 2 },
      { items: list.slice(2), next: null }])).toEqual(list);
    const folded = foldRuns(list, { keep: 3 });
    expect(folded.some((i) => i.type === "entry" && i.entry.id === 3)).toBe(true);
    expect(runSummary([mk(4, 15), mk(2, 10)])).toBe("categorized 4 transactions");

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

  it("reconciles Dec 2026 Home spending, monthly plan, category shortfalls, refunds, and month-end x-axis", () => {
    // Regression example from real Dec 20 2026 unfolded Home data:
    // - All on-budget spending (1–20 Dec, incl. uncategorized): €4,856.18 vs Nov 1–20 €4,841.16 (+€15.02)
    // - Whole-month budgeted/categorized spending: €4,704.23 vs €3,718.00 planned (€986.23 over)
    // - Difference (€151.95) is uncategorized spending excluded from budget activity
    // - 4 individual overspent categories sum to €1,323.88 (distinct from net €986.23 plan variance
    //   because other categories hold positive carryover/surplus)
    const decDays = Array.from({ length: 20 }, (_, i) => (i === 19 ? 485618 : (i + 1) * 20000));
    const novDays = Array.from({ length: 30 }, (_, i) => (i === 19 ? 484116 : (i + 1) * 19500));
    const byDay: SpendingByDay = {
      current: { month: "2026-12", days: decDays },
      previous: { month: "2026-11", days: novDays },
    };

    const pace = homePaceSummary(byDay, decDays.length, "2025-01-01");
    expect(pace.current).toBe(485618);
    expect(pace.previous).toBe(484116);
    expect(pace.delta).toBe(1502);
    expect(pace.comparable).toBe(true);
    expect(pace.tone).toBe("warn");
    expect(pace.isNetRefund).toBe(false);
    expect(pace.periodLabel).toBe("1–20 Dec");
    expect(pace.priorPeriodLabel).toBe("1–20 Nov");

    // Home's one sentence under the figure compares with the same day last month.
    expect(paceSentence(pace, "2026-11", "EUR")).toEqual({ text: "€15.02 above 1\u2060–\u206020\u00A0Nov", tone: "warn" });
    expect(paceSentence(homePaceSummary(byDay, 5, "2025-01-01"), "2026-11", "EUR")).toEqual({
      text: "€25.00 above 1\u2060–\u20605\u00A0Nov",
      tone: "warn",
    });
    expect(paceSentence({ ...pace, delta: -31200 }, "2026-11", "EUR")).toEqual({
      text: "€312.00 below 1\u2060–\u206020\u00A0Nov",
      tone: "good",
    });
    expect(paceSentence({ ...pace, delta: 0 }, "2026-11", "EUR")).toEqual({ text: "Same as 1\u2060–\u206020\u00A0Nov" });
    expect(paceSentence(homePaceSummary(byDay, 20, "2026-12-01"), "2026-11", "EUR")).toEqual({
      text: "No Nov spending to compare yet",
    });

    // X-axis must end on 31 Dec (not 30 Dec from Nov's 30 days), and clip Jan 31 in Feb.
    const decDomain = spendingPaceDomain(byDay);
    expect(decDomain.monthDays).toBe(31);
    expect(decDomain.startDate).toBe("2026-12-01");
    expect(decDomain.midDate).toBe("2026-12-16");
    expect(decDomain.endDate).toBe("2026-12-31");
    expect(decDomain.previousDays).toHaveLength(30);

    const febDomain = spendingPaceDomain({
      current: { month: "2026-02", days: [1000, 2000] },
      previous: { month: "2026-01", days: Array.from({ length: 31 }, (_, i) => (i + 1) * 100) },
    });
    expect(febDomain.monthDays).toBe(28);
    expect(febDomain.endDate).toBe("2026-02-28");
    expect(febDomain.previousDays).toHaveLength(28);

    const leapFebDomain = spendingPaceDomain({
      current: { month: "2024-02", days: [1000] },
      previous: { month: "2024-01", days: Array.from({ length: 31 }, (_, i) => (i + 1) * 100) },
    });
    expect(leapFebDomain.monthDays).toBe(29);
    expect(leapFebDomain.endDate).toBe("2024-02-29");
    expect(leapFebDomain.previousDays).toHaveLength(29);

    const decBudget: BudgetMonth = {
      month: "2026-12",
      firstMonth: "2025-01",
      income: 350000,
      budgeted: 371800,
      activity: -470423,
      available: 1981731,
      overspent: 132388,
      lastMonthOverspent: 0,
      toBudget: -2928738,
      goal: null,
      groups: [
        {
          id: 1,
          name: "Bills & Everyday",
          budgeted: 371800,
          activity: -470423,
          available: 1981731,
          categories: [
            { id: 1, name: "Rent", hidden: false, outsideGoal: false, budgeted: 125000, activity: -125000, available: 2000 },
            { id: 2, name: "Utilities", hidden: false, outsideGoal: false, budgeted: 11000, activity: -10713, available: 19680 },
            { id: 3, name: "Shopping", hidden: false, outsideGoal: false, budgeted: 18000, activity: -95453, available: -77453 },
            { id: 4, name: "Holidays", hidden: false, outsideGoal: false, budgeted: 0, activity: -31798, available: -31798 },
            { id: 5, name: "Dining out", hidden: false, outsideGoal: false, budgeted: 25000, activity: -40578, available: -15578 },
            { id: 6, name: "Transport", hidden: false, outsideGoal: false, budgeted: 10000, activity: -17559, available: -7559 },
          ],
        },
      ],
    };

    const plan = homePlanSummary(decBudget, "2026-12-20");
    expect(plan.kind).toBe("budget");
    expect(plan.used).toBe(470423);
    expect(plan.target).toBe(371800);
    expect(plan.variance).toBe(98623);
    expect(plan.over).toBe(true);
    expect(plan.meterRatio).toBe(1);
    expect(plan.elapsedDay).toBe(20);
    expect(plan.monthDays).toBe(31);
    expect(plan.elapsedRatio).toBeCloseTo(20 / 31, 4);
    expect(plan.overspentCount).toBe(4);
    expect(plan.overspentTotal).toBe(132388);
    // Uncategorized delta between all-spending (€4,856.18) and budgeted activity (€4,704.23):
    expect(pace.current - plan.used).toBe(15195);

    // Negative/refund handling: net refunds produce negative `used`, 0 meter width, and `isNetRefund: true`.
    const refundPace = homePaceSummary(
      {
        current: { month: "2026-12", days: [-12500] },
        previous: { month: "2026-11", days: [30000] },
      },
      1,
      "2025-01-01",
    );
    expect(refundPace.isNetRefund).toBe(true);
    expect(refundPace.delta).toBe(-42500);
    expect(refundPace.tone).toBe("good");

    const refundPlan = homePlanSummary(
      { ...decBudget, budgeted: 100000, activity: 25000, overspent: 0 },
      "2026-12-10",
    );
    expect(refundPlan.used).toBe(-25000);
    expect(refundPlan.variance).toBe(-125000);
    expect(refundPlan.over).toBe(false);
    expect(refundPlan.meterRatio).toBe(0);
    expect(refundPlan.elapsedDay).toBe(10);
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

it("a category's line adds up to what it has left, carryover included", () => {
  // Utilities, €107.13 spent of a €110.00 plan with €191.34 left: €188.47 came in from the months before
  const utilities = { budgeted: 11000, activity: -10713, available: 19134 };
  expect(budgetCarry(utilities)).toBe(18847);
  expect(budgetLine(utilities, "EUR")).toBe("€107.13 of €110.00 + €188.47 carried\u00a0in");
  expect(budgetShare(utilities)).toBeCloseTo(10713 / 29847);
  expect(budgetLine({ budgeted: 125000, activity: -125000, available: 0 }, "EUR")).toBe("€1,250.00 of €1,250.00");
  expect(budgetLine({ budgeted: 0, activity: -500, available: 1500 }, "EUR")).toBe("€5.00 of €20.00 carried\u00a0in");
  expect(budgetLine({ budgeted: 0, activity: -500, available: -500 }, "EUR")).toBe("€5.00 spent, nothing planned");
  expect(budgetLine({ budgeted: 0, activity: 0, available: 0 }, "EUR")).toBe("Nothing planned");
  // carryover moved out to another category leaves a plan below zero
  expect(budgetLine({ budgeted: -3000, activity: 0, available: 1000 }, "EUR")).toBe("€0.00 spent, −€30.00 planned, €40.00 carried\u00a0in");
  expect(budgetShare({ budgeted: 1000, activity: -1500, available: -500 })).toBe(1);
});

it("the month's two figures each come out of their own sums", () => {
  const month = { income: 420000, budgeted: 371800, activity: -519417, available: 1903484, toBudget: -2456331, lastMonthOverspent: 5000 };
  const { before, carried } = budgetSums(month);
  expect(before - month.lastMonthOverspent + month.income - month.budgeted).toBe(month.toBudget);
  expect(carried).toBe(2051101);
  expect(carried + month.budgeted + month.activity).toBe(month.available);
});

it("spells the server's own verb as the app does, and leaves a quoted note alone", () => {
  const entry = { kind: "transactions", count: 1, summary: "Categorised \u20ac5.00 at Jumbo in Current account on 2026-12-25 as Groceries: memo \"categorised\"" } as const;
  const { text } = activityHeadline(entry);
  expect(text.startsWith("Categorized Jumbo")).toBe(true);
  expect(text).toContain('memo "categorised"');
});

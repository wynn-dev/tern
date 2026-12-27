// Pure business logic for Home, Budget, Reports, Subscriptions, and Activity.
// Preserves every Money calculation, missing-FX safeguard, opt-in subscription rule,
// date-range drill-down, and Activity run folding / evidence diffing.
import {
  CURRENCIES,
  addDays,
  addMonths,
  currentMonth,
  firstDay,
  formatDate,
  formatDateTime,
  formatMoney,
  formatMonth,
  formatMonthShort,
  formatQuantity,
  getInsightsTimeZone,
  lastDay,
  localiseAmounts,
  planText,
  readPlan,
  renewalDates,
  today,
} from "./format";
import { qs, type ActivitySearch, type ReportSearch, type TransactionDrill } from "./routes";
import type {
  Account,
  ActivityEntry,
  ActivityFilter,
  ActivityPage,
  Actor,
  AttentionItem,
  BudgetCategory,
  BudgetCategoryDetail,
  BudgetMonth,
  Cadence,
  HistoryLine,
  NetWorthAccount,
  NetWorthReport,
  ReportBase,
  ReportQuery,
  SpendingByDay,
  SpendingReport,
  Subscription,
  Subscriptions,
  Transaction,
} from "./types";

// ---------------------------------------------------------------- Home logic

export function spendingPeriod({ current }: SpendingByDay, through?: string): { from: string; to: string } {
  const from = firstDay(current.month);
  const end = addDays(from, Math.max(0, current.days.length - 1));
  const to = through && through >= from && through <= end ? through : end;
  return { from, to };
}

export function spendingDateline(
  { current, previous }: SpendingByDay,
  day: number,
  dataFrom?: string | null,
): string {
  const days = day === 1 ? formatQuantity(1) : `${formatQuantity(1)}–${formatQuantity(day)}`;
  const label = (month: string) => `${days} ${formatMonthShort(month)}`;
  return dataFrom && dataFrom <= firstDay(previous.month) && day <= previous.days.length
    ? `${label(current.month)} vs ${label(previous.month)}`
    : label(current.month);
}

export function canCompareSpending(report: SpendingReport): boolean {
  return (
    !!report.dataFrom &&
    report.dataFrom <= report.previousFrom &&
    report.to.slice(8) === report.previousTo.slice(8)
  );
}

export function spendingDrivers(report: SpendingReport) {
  const compare = canCompareSpending(report);
  return report.groups
    .flatMap((group) => group.categories)
    .map((row) => ({
      ...row,
      change: compare ? row.amount - row.previous : row.amount,
    }))
    .filter((row) => row.categoryId !== null && row.change !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, 3);
}

export function spendingEntries(from: string, to: string, categoryId?: number): TransactionDrill {
  return {
    scope: "spending",
    from,
    to,
    categoryIds: categoryId ? [categoryId] : undefined,
  };
}

export function planProgress({
  month,
  goal,
  activity,
  budgeted,
}: Pick<BudgetMonth, "month" | "goal" | "activity" | "budgeted">) {
  return {
    used: goal?.spent ?? (-activity || 0),
    target: goal?.amount ?? budgeted,
    drill: {
      scope: goal ? ("goal" as const) : ("budget" as const),
      from: firstDay(month),
      to: lastDay(month),
    },
  };
}

/**
 * Exact calendar-month x-axis domain for SpendingPaceChart.
 * Always ends on the actual last day of `current.month` (e.g. 31 Dec, 28/29 Feb, 30 Nov)
 * rather than `previous.days.length`, and clips the prior month if longer (e.g. Jan 31 in Feb).
 */
export function spendingPaceDomain(data: SpendingByDay): {
  monthDays: number;
  currentDays: number[];
  previousDays: number[];
  startDate: string;
  midDate: string;
  endDate: string;
} {
  const calendarDays = Number(lastDay(data.current.month).slice(8, 10)) || 30;
  const monthDays = Math.max(calendarDays, data.current.days.length, 1);
  const startDate = firstDay(data.current.month);
  const midDate = addDays(startDate, Math.floor((monthDays - 1) / 2));
  const endDate = lastDay(data.current.month);
  return {
    monthDays,
    currentDays: data.current.days,
    previousDays: data.previous.days.slice(0, monthDays),
    startDate,
    midDate,
    endDate,
  };
}

export type HomePaceSummary = {
  day: number;
  current: number;
  previous: number | null;
  delta: number | null;
  comparable: boolean;
  isNetRefund: boolean;
  tone: "neutral" | "good" | "warn";
  periodLabel: string;
  priorPeriodLabel: string;
  currentMonthShort: string;
  previousMonthShort: string;
};

/**
 * Month-to-date on-budget spending pace (all on-budget non-transfer expenses,
 * including uncategorized items and refunds) compared against the same day span last month.
 */
export function homePaceSummary(
  data: SpendingByDay,
  day: number,
  dataFrom?: string | null,
): HomePaceSummary {
  const clampedDay = Math.max(1, Math.min(data.current.days.length || 1, day));
  const idx = clampedDay - 1;
  const current = data.current.days[idx] ?? 0;
  const comparable =
    Boolean(dataFrom && dataFrom <= firstDay(data.previous.month)) &&
    idx < data.previous.days.length;
  const previous = comparable ? data.previous.days[idx] : null;
  const delta = previous !== null ? current - previous : null;
  const tone =
    delta === null || delta === 0 ? "neutral" : delta < 0 ? "good" : "warn";
  const days =
    clampedDay === 1
      ? formatQuantity(1)
      : `${formatQuantity(1)}–${formatQuantity(clampedDay)}`;
  const currentMonthShort = formatMonthShort(data.current.month);
  const previousMonthShort = formatMonthShort(data.previous.month);
  return {
    day: clampedDay,
    current,
    previous,
    delta,
    comparable,
    isNetRefund: current < 0,
    tone,
    periodLabel: `${days} ${currentMonthShort}`,
    priorPeriodLabel: `${days} ${previousMonthShort}`,
    currentMonthShort,
    previousMonthShort,
  };
}

/**
 * Home's one plain sentence under the spending figure: how spending so far compares
 * with the same days last month ("€15.02 above 1–20 Nov").
 */
export function paceSentence(
  pace: HomePaceSummary,
  previousMonth: string,
  currency: string,
): { text: string; tone?: "good" | "warn" } {
  if (!pace.comparable || pace.previous === null || pace.delta === null) {
    return { text: `No ${pace.previousMonthShort} spending to compare yet` };
  }
  void previousMonth;
  // "1–21 Nov" stays on one line when the sentence wraps.
  const period = pace.priorPeriodLabel.replace(/ /g, "\u00A0").replace("–", "\u2060–\u2060");
  if (pace.delta === 0) return { text: `Same as ${period}` };
  const amount = formatMoney(Math.abs(pace.delta), currency);
  return pace.delta < 0
    ? { text: `${amount} below ${period}`, tone: "good" }
    : { text: `${amount} above ${period}`, tone: "warn" };
}

export type HomePlanSummary = {
  kind: "goal" | "budget";
  used: number;
  target: number;
  variance: number;
  over: boolean;
  meterRatio: number;
  elapsedDay: number | null;
  monthDays: number;
  elapsedRatio: number | null;
  hasExcludedCategories: boolean;
  overspentCount: number;
  overspentTotal: number;
  drill: TransactionDrill;
};

/**
 * Whole-month budget/goal plan summary reconciled separately from month-to-date
 * all-spending (`homePaceSummary`) and individual category shortfalls (`overspentTotal`).
 */
export function homePlanSummary(
  budget: BudgetMonth,
  todayIso: string,
): HomePlanSummary {
  const base = planProgress(budget);
  const kind = budget.goal !== null ? "goal" : "budget";
  const used = base.used;
  const target = base.target;
  const variance = target > 0 ? used - target : 0;
  const over = target > 0 && used > target;
  const meterRatio =
    target > 0 ? Math.max(0, Math.min(1, used / target)) : 0;
  const monthDays = Number(lastDay(budget.month).slice(8, 10)) || 30;
  const inMonth = todayIso.startsWith(`${budget.month}-`);
  const elapsedDay = inMonth
    ? Math.max(1, Math.min(monthDays, Number(todayIso.slice(8, 10)) || 1))
    : null;
  const elapsedRatio =
    elapsedDay !== null
      ? Math.max(0.03, Math.min(0.97, elapsedDay / monthDays))
      : null;
  const visibleCategories = budget.groups
    .flatMap((g) => g.categories)
    .filter((c) => !c.hidden);
  const overspentCategories = visibleCategories.filter((c) => c.available < 0);
  const overspentTotal = overspentCategories.reduce(
    (sum, c) => sum + Math.abs(c.available),
    0,
  );
  const hasExcludedCategories = visibleCategories.some((c) => c.outsideGoal);
  return {
    kind,
    used,
    target,
    variance,
    over,
    meterRatio,
    elapsedDay,
    monthDays,
    elapsedRatio,
    hasExcludedCategories,
    overspentCount: overspentCategories.length,
    overspentTotal,
    drill: base.drill,
  };
}

export function wealthComposition(
  rows: Pick<NetWorthAccount, "id" | "end">[],
  accounts: Pick<Account, "id" | "type">[],
): { label: string; value: number }[] {
  const types = new Map(accounts.map((a) => [a.id, a.type]));
  let cash = 0;
  let investments = 0;
  let owed = 0;
  let other = 0;
  for (const { id, end } of rows) {
    if (end === null) return [];
    const type = types.get(id);
    if (end < 0) owed -= end;
    else if (type === "investment") investments += end;
    else if (type === "checking" || type === "savings" || type === "cash") cash += end;
    else other += end;
  }
  return [
    { label: "Cash", value: cash },
    { label: "Investments", value: investments },
    ...(other ? [{ label: "Other", value: other }] : []),
    { label: "Owed", value: owed },
  ];
}

export function netWorthSummary(report: NetWorthReport) {
  const missingClose = report.accounts.length > 0 && report.accounts.every(account => account.end === null);
  const latest = missingClose ? null : report.points.at(-1)?.netWorth ?? null;
  let change = 0;
  for (const account of report.accounts) {
    if (account.change === null) return { latest, change: null };
    change += account.change;
  }
  return { latest, change: latest === null ? null : change };
}

// ---------------------------------------------------------------- Attention & connections

export function attentionPostPath(path: string) {
  return path.replace(/^\/api\//, "/");
}

export function groupAttentionItems(items: AttentionItem[], uncategorized = 0, overspent: { id: number }[] = []): AttentionItem[][] {
  const byKey = new Map<string, AttentionItem[]>();
  const represented = new Set(overspent.map(category => `overspent:${category.id}`));
  if (uncategorized > 0) represented.add("uncategorized");
  for (const item of items) {
    if (represented.has(item.id)) continue;
    const key = "post" in item.action ? item.id : `${item.text}\u0000${item.action.label}`;
    byKey.set(key, [...(byKey.get(key) ?? []), item]);
  }
  return [...byKey.values()];
}

export function splitAttentionText(text: string): [string, string | undefined] {
  const at = text.indexOf(": ");
  return at > 0 ? [text.slice(0, at), text.slice(at + 2)] : [text, undefined];
}

export type BankLinkStatus = {
  id: number;
  bank: string;
  state: "active" | "expiring" | "expired" | "revoked";
  validUntil: string | null;
  daysLeft: number | null;
  lastSyncAt: string | null;
  lastError: string | null;
  syncing: boolean;
};

export type EnableBankingStatus = { links: BankLinkStatus[] };
export type IbkrStatus = {
  configured: boolean;
  lastPullAt: string | null;
  lastError: string | null;
  running: boolean;
  nextPullAllowedAt: string | null;
};
export type SnapTradeStatus = {
  configured: boolean;
  accounts: { id: number; name: string; lastSyncAt: string | null; lastError: string | null }[];
  lastSyncAt: string | null;
  lastError: string | null;
  running: boolean;
};

export type ConnectionIssue = {
  key: string;
  name: string;
  problem: string;
  tone: "warning" | "negative";
  actionLabel: string;
  postPath?: string;
  postBody?: Record<string, unknown>;
  settingsProvider?: "enable-banking" | "ibkr" | "snaptrade";
  wait: string | null;
};

export function firstSentence(text: string, max = 90): string {
  const sentence = text.split(/(?<=[.!?])\s/)[0].replace(/\.$/, "");
  return sentence.length > max ? `${sentence.slice(0, max - 1)}…` : sentence;
}

export function ibkrRecovery(error: string): { kind: "retry" | "settings"; label: string } {
  if (/token has expired|accept this flex token|generate a token/i.test(error)) {
    return { kind: "settings", label: "Update token" };
  }
  if (/find this flex query|legacy flex query/i.test(error)) {
    return { kind: "settings", label: "Fix query" };
  }
  return { kind: "retry", label: "Retry" };
}

export function snaptradeProblem(error: string): {
  problem: string;
  settingsLabel: string | null;
} {
  if (/accept these keys/i.test(error)) {
    return { problem: `Sync failed: ${firstSentence(error)}`, settingsLabel: "Update keys" };
  }
  if (/reconnect|no longer has|link to .* is broken/i.test(error)) {
    return { problem: "Connection lost. Reconnect in SnapTrade", settingsLabel: "Details" };
  }
  return { problem: `Sync failed: ${firstSentence(error)}`, settingsLabel: null };
}

export function collectConnectionIssues(
  bank: EnableBankingStatus | null | undefined,
  ibkr: IbkrStatus | null | undefined,
  snaptrade: SnapTradeStatus | null | undefined,
  personAttention: AttentionItem[] = [],
  now = new Date(),
): ConnectionIssue[] {
  const handled = new Set(personAttention.map((item) => item.id));
  const out: ConnectionIssue[] = [];

  for (const link of bank?.links ?? []) {
    if (link.state === "revoked") continue;
    const key = `bank-${link.id}`;
    if (handled.has(`bank:${link.id}`)) continue;
    const ended = link.state === "expired";
    const ending = !ended && link.daysLeft !== null && link.daysLeft <= 7 ? link.daysLeft : null;
    const problem = ended
      ? "Access ended"
      : ending !== null
        ? ending <= 0
          ? "Access ends today"
          : `Access ends in ${ending} ${ending === 1 ? "day" : "days"}`
        : link.lastError
          ? `Sync failed: ${link.lastError}`
          : null;
    if (!problem) continue;
    const renew = ended || ending !== null;
    out.push({
      key,
      name: link.bank,
      problem,
      tone: ended || link.lastError ? "negative" : "warning",
      actionLabel: renew ? "Renew" : "Retry",
      postPath: renew
        ? `/connections/enable-banking/links/${link.id}/renew`
        : `/connections/enable-banking/links/${link.id}/sync`,
      postBody: renew ? { returnTo: "/" } : undefined,
      wait: null,
    });
  }

  if (!handled.has("ibkr") && ibkr?.configured && ibkr.lastError) {
    const rec = ibkrRecovery(ibkr.lastError);
    const next = ibkr.nextPullAllowedAt;
    const wait =
      next && new Date(next) > now ? `Next at ${formatDateTime(next).split(", ").at(-1) ?? ""}` : null;
    out.push({
      key: "ibkr",
      name: "Interactive Brokers",
      problem: `Report failed: ${firstSentence(ibkr.lastError)}`,
      tone: "negative",
      actionLabel: rec.label,
      postPath: rec.kind === "retry" ? "/connections/ibkr/pull" : undefined,
      settingsProvider: rec.kind === "settings" ? "ibkr" : undefined,
      wait,
    });
  }

  if (snaptrade?.configured) {
    const anyAccountError = snaptrade.accounts.some((a) => a.lastError);
    if (snaptrade.accounts.length === 0 && snaptrade.lastError) {
      const said = snaptradeProblem(snaptrade.lastError);
      out.push({
        key: "snaptrade",
        name: "SnapTrade",
        problem: said.problem,
        tone: "negative",
        actionLabel: said.settingsLabel ?? "Retry",
        postPath: said.settingsLabel ? undefined : "/connections/snaptrade/sync",
        settingsProvider: said.settingsLabel ? "snaptrade" : undefined,
        wait: null,
      });
    }
    for (const account of snaptrade.accounts) {
      const error = account.lastError ?? (anyAccountError ? null : snaptrade.lastError);
      if (!error) continue;
      const said = snaptradeProblem(error);
      out.push({
        key: `snaptrade-${account.id}`,
        name: account.name,
        problem: said.problem,
        tone: "negative",
        actionLabel: said.settingsLabel ?? "Retry",
        postPath: said.settingsLabel ? undefined : "/connections/snaptrade/sync",
        settingsProvider: said.settingsLabel ? "snaptrade" : undefined,
        wait: null,
      });
    }
  }

  return out.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "negative" ? -1 : 1));
}

export type SyncAnswer = {
  url?: string;
  flow?: string;
  error?: string | null;
  lastError?: string | null;
  added?: number;
  updated?: number;
  matched?: number;
  removed?: number;
  accounts?: {
    name?: string;
    value?: number | null;
    asOf?: string | null;
    lastError?: string | null;
  }[];
};

/**
 * Formats bank/broker sync outcomes honestly: reports top-level errors,
 * per-account partial failures, and stale/missing valuations rather than
 * claiming success from a job timestamp alone.
 */
export function describeSyncResult(answer: SyncAnswer | null | undefined, label?: string): string {
  if (!answer) return label ? `Checked ${label}` : "Sync finished";
  if (answer.error) return firstSentence(answer.error, 120);
  if (answer.lastError) return firstSentence(answer.lastError, 120);
  if (Array.isArray(answer.accounts)) {
    const failed = answer.accounts.filter((a) => Boolean(a.lastError));
    if (failed.length === 1) {
      const who = failed[0].name ? `${failed[0].name.replace(/\s\u00b7\s/g, ", ")}: ` : "";
      return `${who}${firstSentence(failed[0].lastError!, 100)}`;
    }
    if (failed.length > 1) {
      return `${failed.length} accounts failed to sync`;
    }
    if (answer.accounts.length > 0 && answer.accounts.every((a) => a.value == null || !a.asOf)) {
      return "Still waiting for a valuation";
    }
    return "Check the latest account values";
  }
  if (typeof answer.added === "number") {
    const parts: string[] = [];
    if (answer.added > 0) parts.push(`${answer.added} added`);
    if ((answer.updated ?? 0) > 0) parts.push(`${answer.updated} updated`);
    if ((answer.removed ?? 0) > 0) parts.push(`${answer.removed} pending removed`);
    return parts.length > 0 ? parts.join(", ") : label ? `${label} is up to date` : "Up to date";
  }
  return label ? `Checked ${label}` : "Sync finished";
}

// ---------------------------------------------------------------- Budget logic

export function budgetCarry(row: Pick<BudgetCategory, "available" | "budgeted" | "activity">): number {
  return row.available - row.budgeted - row.activity;
}

/**
 * How a month's two figures come about, from what the month already says. `carried` is what categories brought in from
 * last month: carried + planned - spent = left in them. `before` is what wasn't planned yet when the month began (less
 * than nothing when more was planned than had come in): before - last month's shortfall + income - planned = toBudget.
 */
export function budgetSums(month: Pick<BudgetMonth, "available" | "budgeted" | "activity" | "toBudget" | "income" | "lastMonthOverspent">) {
  return {
    carried: budgetCarry(month),
    before: month.toBudget - month.income + month.budgeted + month.lastMonthOverspent,
  };
}

/** What a category had this month and what went, in one line that adds up to what's left beside it. */
export function budgetLine(row: Pick<BudgetCategory, "available" | "budgeted" | "activity">, currency: string): string {
  const spent = formatMoney(-row.activity, currency);
  const carry = budgetCarry(row);
  const planned = formatMoney(row.budgeted, currency);
  if (row.budgeted < 0) return `${spent} spent, ${planned} planned, ${formatMoney(carry, currency)} carried\u00a0in`;
  if (carry !== 0) return `${spent} of ${row.budgeted ? `${planned} + ` : ""}${formatMoney(carry, currency)} carried\u00a0in`;
  if (row.budgeted) return `${spent} of ${planned}`;
  return row.activity ? `${spent} spent, nothing planned` : "Nothing planned";
}

/** The share of what a category had (its plan and what it carried in) that is spent. */
export function budgetShare(row: Pick<BudgetCategory, "available" | "budgeted" | "activity">): number {
  const had = row.available - row.activity;
  return row.available < 0 ? 1 : had > 0 ? Math.max(0, -row.activity) / had : 0;
}

export function isPlanDraftDirty(
  draft: string | undefined,
  budgeted: number,
  currency: string,
): boolean {
  if (draft === undefined) return false;
  const baseline = planText(budgeted, currency).trim();
  if (draft.trim() === baseline) return false;
  const parsed = readPlan(draft, currency);
  return parsed === null || parsed !== budgeted;
}

export function budgetShortfalls(month: BudgetMonth): BudgetCategory[] {
  return month.groups
    .flatMap((g) => g.categories)
    .filter((c) => c.available < 0)
    .sort((a, b) => a.available - b.available);
}

export function budgetEntries(month: string, categoryId?: number | number[]): TransactionDrill {
  return {
    from: firstDay(month),
    to: lastDay(month),
    ...(categoryId === undefined
      ? { scope: "goal" as const }
      : {
          scope: "budget" as const,
          categoryIds: Array.isArray(categoryId) ? categoryId : [categoryId],
        }),
  };
}

export function assignDelta(month: BudgetMonth, categoryId: number, delta: number): BudgetMonth {
  const groups = month.groups.map((group) =>
    group.categories.some((c) => c.id === categoryId)
      ? {
          ...group,
          budgeted: group.budgeted + delta,
          available: group.available + delta,
          categories: group.categories.map((c) =>
            c.id === categoryId
              ? { ...c, budgeted: c.budgeted + delta, available: c.available + delta }
              : c,
          ),
        }
      : group,
  );
  const categories = groups.flatMap((g) => g.categories);
  return {
    ...month,
    goal: month.goal && {
      ...month.goal,
      planned: categories.reduce((sum, c) => sum + (c.outsideGoal ? 0 : c.budgeted), 0),
    },
    budgeted: month.budgeted + delta,
    available: month.available + delta,
    overspent: categories.reduce((sum, c) => sum + Math.max(0, -c.available), 0),
    toBudget: month.toBudget - delta,
    groups,
  };
}

export type BudgetMove = {
  fromCategoryId: number | null;
  toCategoryId: number | null;
  amount: number;
};

export function previewMove(month: BudgetMonth, move: BudgetMove): BudgetMonth {
  let next = month;
  if (move.fromCategoryId !== null) next = assignDelta(next, move.fromCategoryId, -move.amount);
  if (move.toCategoryId !== null) next = assignDelta(next, move.toCategoryId, move.amount);
  return next;
}

export function describeBudgetChange(
  change: NonNullable<BudgetCategoryDetail["lastChange"]>,
  month: string,
): string {
  const inMonth = (m: string) => (m === month ? "" : ` in ${formatMonth(m)}`);
  const planned =
    /^(?:Planned|Budgeted) (.+?)( more| less)? for .+ in (\d{4}-\d{2})( to cover what went over)?$/.exec(
      change.summary,
    );
  const moved = /^Moved (.+?) from (.+) to (.+) in (\d{4}-\d{2})$/.exec(change.summary);
  const unplanned = "Ready to assign";
  const what = planned
    ? planned[4]
      ? `covered ${planned[1]} over${inMonth(planned[3])}`
      : `planned ${planned[1]}${planned[2] ?? ""}${inMonth(planned[3])}`
    : moved && (moved[2] === unplanned || moved[3] === unplanned)
      ? `planned ${moved[1]} ${moved[2] === unplanned ? "more" : "less"}${inMonth(moved[4])}`
      : moved
        ? `moved ${moved[1]} ${change.into ? `from ${moved[2]}` : `to ${moved[3]}`}${inMonth(moved[4])}`
        : change.summary.charAt(0).toLowerCase() + change.summary.slice(1);
  return `${sourceName(change.actor)} ${localiseAmounts(what)}`;
}

// ---------------------------------------------------------------- Reports logic

export function reportQuery(search: ReportSearch, now = new Date()): ReportQuery {
  const month = currentMonth(now);
  const year = Number(today(now).slice(0, 4));
  const accountIds = search.accounts;
  const back = (months: number) => ({
    from: `${addMonths(month, -(months - 1))}-01`,
    accountIds,
  });
  switch (search.range ?? "12m") {
    case "this-month":
      return back(1);
    case "last-month":
      return { ...back(2), to: lastDay(addMonths(month, -1)) };
    case "3m":
      return back(3);
    case "6m":
      return back(6);
    case "this-year":
      return { from: `${year}-01-01`, accountIds };
    case "last-year":
      return { from: `${year - 1}-01-01`, to: lastDay(`${year - 1}-12`), accountIds };
    case "all":
      return { all: true, accountIds };
    case "custom":
      return { from: search.from, to: search.to, accountIds };
    default:
      return { accountIds };
  }
}

export function reportApiQuery(query: ReportQuery & { step?: "day" | "week" | "month" }): string {
  return qs({
    from: query.from,
    to: query.to,
    all: query.all || undefined,
    accounts: query.accountIds,
    step: query.step,
  });
}

export function formatPeriodDates({ from, to }: Pick<ReportBase, "from" | "to">): string {
  if (from === to) return formatDate(from);
  const start = formatDate(from);
  const end = formatDate(to);
  const firstDayNumber = start.match(/^(\d+) /)?.[1];
  if (firstDayNumber && start.slice(firstDayNumber.length) === end.replace(/^\d+/, "")) {
    return `${firstDayNumber}–${end}`;
  }
  return `${start} – ${end}`;
}

export function monthPeriod(range: Pick<ReportBase, "from" | "to">, month: string) {
  const from = firstDay(month);
  const to = lastDay(month);
  const period = {
    from: from < range.from ? range.from : from,
    to: to > range.to ? range.to : to,
  };
  const full = from === period.from && to === period.to;
  return { ...period, full, label: full ? formatMonth(month) : formatPeriodDates(period) };
}

export function previousMonthPeriod(report: ReportBase, month: string) {
  const current = monthPeriod(report, month);
  const before = addMonths(month, -1);
  const from = `${before}-${current.from.slice(-2)}`;
  const to = current.full ? lastDay(before) : `${before}-${current.to.slice(-2)}`;
  if (!report.dataFrom || report.dataFrom > from || to > lastDay(before)) return null;
  return {
    from,
    to,
    label: current.full ? formatMonth(before) : formatPeriodDates({ from, to }),
  };
}

export function spendingComparison(report: SpendingReport) {
  const { from, to, previousFrom, previousTo, dataFrom } = report;
  if (
    !dataFrom ||
    dataFrom > previousFrom ||
    from.slice(-2) !== previousFrom.slice(-2) ||
    to.slice(-2) !== previousTo.slice(-2)
  ) {
    return null;
  }
  return { from: previousFrom, to: previousTo };
}

export function completeTotal(values: (number | null)[]): number | null {
  let total = 0;
  for (const value of values) {
    if (value === null) return null;
    total += value;
  }
  return total;
}

export function reportEntryDrill(
  scope: "spending" | "income" | "cash",
  { from, to }: Pick<ReportBase, "from" | "to">,
  accountIds?: number[],
  categoryId?: number | number[] | null,
): TransactionDrill {
  return {
    scope,
    from,
    to,
    accountIds,
    ...(categoryId === null
      ? { uncategorized: true }
      : categoryId === undefined
        ? {}
        : { categoryIds: Array.isArray(categoryId) ? categoryId : [categoryId] }),
  };
}

// ---------------------------------------------------------------- Subscriptions logic

export const CADENCE_META: Record<Cadence, { label: string; every: string; perYear: number }> = {
  weekly: { label: "Weekly", every: "Week", perYear: 52 },
  monthly: { label: "Monthly", every: "Month", perYear: 12 },
  quarterly: { label: "Quarterly", every: "Quarter", perYear: 4 },
  yearly: { label: "Yearly", every: "Year", perYear: 1 },
};

export function perMonth(s: Pick<Subscription, "amount" | "cadence">): number {
  return Math.round((s.amount * CADENCE_META[s.cadence].perYear) / 12);
}

export type Renewal = { date: string; subscription: Subscription };

export function renewalsBetween(subscriptions: Subscription[], from: string, to: string): Renewal[] {
  return subscriptions
    .filter((s) => s.active)
    .flatMap((s) =>
      renewalDates(s.anchor, s.cadence, s.nextRenewal > from ? s.nextRenewal : from, to).map((date) => ({
        date,
        subscription: s,
      })),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.subscription.name.localeCompare(b.subscription.name));
}

export function combinedSubscriptionTotal(data: Subscriptions): {
  monthly: number;
  yearly: number;
  currency: string;
  approximate: boolean;
} | null {
  const [only, ...rest] = data.totals;
  if (!only) return null;
  if (!rest.length) return { ...only, approximate: false };
  let monthly = 0;
  let yearly = 0;
  for (const t of data.totals) {
    if (!t.converted) return null;
    monthly += t.converted.monthly;
    yearly += t.converted.yearly;
  }
  return { monthly, yearly, currency: data.currency, approximate: true };
}

export function subscriptionScaleOf(data: Subscriptions, currency: string): number {
  const total = data.totals.find((t) => t.currency === currency);
  return total?.converted && total.yearly ? total.converted.yearly / total.yearly : 1;
}

export function renewalDayWeight(data: Subscriptions, renewals: Renewal[]): number {
  const comparable = combinedSubscriptionTotal(data) !== null;
  return renewals.reduce(
    (sum, { subscription: s }) => sum + (comparable ? s.amount * subscriptionScaleOf(data, s.currency) : 1),
    0,
  );
}

/**
 * A day's renewals as one amount. One currency sums as it is; several convert into the page's currency when every
 * rate is known; otherwise the page's (or the first) currency leads and the rest stay apart in `others`.
 */
export function renewalDayTotal(data: Subscriptions, renewals: Renewal[]): {
  amount: number; currency: string; converted: boolean; others: { currency: string; amount: number }[];
} {
  const sums = new Map<string, number>();
  for (const { subscription: s } of renewals) sums.set(s.currency, (sums.get(s.currency) ?? 0) + s.amount);
  if (sums.size > 1 && combinedSubscriptionTotal(data)) {
    let amount = 0;
    for (const [currency, sum] of sums) amount += sum * subscriptionScaleOf(data, currency);
    return { amount: Math.round(amount), currency: data.currency, converted: true, others: [] };
  }
  const currency = sums.has(data.currency) || sums.size === 0 ? data.currency : [...sums.keys()][0];
  return {
    amount: sums.get(currency) ?? 0,
    currency,
    converted: false,
    others: [...sums].filter(([code]) => code !== currency).map(([code, amount]) => ({ currency: code, amount })),
  };
}

export function currencyChoices(current: string, budget: string, accounts: readonly string[]): string[] {
  return [...new Set([current, budget, ...accounts, ...CURRENCIES].filter(Boolean))];
}

export type RenewalSummary = {
  count: number;
  monthly: { amount: number; currency: string; approximate: boolean } | null;
  separateTotals: { currency: string; monthly: number; yearly: number }[];
  upcoming: { id: number; date: string; name: string; amount: number; currency: string }[];
  toReview: number;
};

export function renewalSummary(data: Subscriptions, limit = 3): RenewalSummary {
  const active = data.subscriptions.filter((s) => s.active);
  const total = combinedSubscriptionTotal(data);
  const monthly = total
    ? { amount: total.monthly, currency: total.currency, approximate: total.approximate }
    : null;
  const upcoming = renewalsBetween(active, data.today, addDays(data.today, 400))
    .slice(0, limit)
    .map(({ date, subscription: s }) => ({
      id: s.id,
      date,
      name: s.name,
      amount: s.amount,
      currency: s.currency,
    }));
  return {
    count: active.length,
    monthly,
    separateTotals: total ? [] : data.totals.map((t) => ({ currency: t.currency, monthly: t.monthly, yearly: t.yearly })),
    upcoming,
    toReview: data.suggestions.length,
  };
}

// ---------------------------------------------------------------- Activity logic

export function sourceName(actor: Actor, detail: { bank?: string; file?: string } = {}): string {
  if (actor === "person") return "You";
  if (actor === "ibkr") return "IBKR";
  if (actor === "demo") return "Demo data";
  if (actor === "bank-sync") return detail.bank ? `${detail.bank} sync` : "Bank sync";
  if (actor === "import") return detail.file ? `Import (${detail.file})` : "Import";
  if (actor.startsWith("bank-sync:")) return `${actor.slice(10)} sync`;
  if (actor.startsWith("import:")) return `Import (${actor.slice(7)})`;
  if (actor.startsWith("mcp:")) return actor.slice(4) || "MCP client";
  return actor;
}

export type SourceRole = "person" | "agent" | "sync" | "import" | "demo";

export function sourceRole(actor: Actor): SourceRole {
  if (actor === "person") return "person";
  if (actor.startsWith("mcp:")) return "agent";
  if (actor === "ibkr" || actor.startsWith("bank-sync")) return "sync";
  if (actor.startsWith("import")) return "import";
  return "demo";
}

export function sourceOptions(actors: Actor[]): { value: string; label: string }[] {
  const order = (a: string) =>
    a === "person"
      ? 0
      : a.startsWith("mcp:")
        ? 1
        : a.startsWith("bank-sync")
          ? 2
          : a === "ibkr"
            ? 3
            : a.startsWith("import")
              ? 4
              : 5;
  const options = new Map<string, string>();
  for (const actor of [...actors].sort((a, b) => order(a) - order(b) || a.localeCompare(b))) {
    if (actor === "import" || actor.startsWith("import:")) options.set("import:", "Import");
    else options.set(actor, sourceName(actor));
  }
  return [...options].map(([value, label]) => ({ value, label }));
}

export function capitalise(text: string): string {
  return text.replace(/^[a-z]/, (c) => c.toUpperCase());
}

export function readableActivity(summary: string): string {
  return localiseAmounts(summary)
    .replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (_, d: string) => formatDate(d))
    .replace(/\b(\d{4}-\d{2})\b/g, (_, m: string) => formatMonth(m));
}

/** The server's own verb, spelled as the rest of the app spells it; nothing further in, which may be the person's words. */
function spelled(summary: string): string {
  return summary.replace(/^((?:un)?categori)s(?=ed\b)/i, "$1z");
}

const MONEY_VERB =
  /^(Added|Edited|Categorized|Uncategorized|Deleted) (.+?) (at|in|from) (.+ on \d{4}-\d{2}-\d{2}(?:\b.*)?)$/s;

export function activityHeadline(entry: Pick<ActivityEntry, "summary" | "kind" | "count">): {
  text: string;
  amount?: string;
} {
  const text = capitalise(spelled(entry.summary));
  if (entry.kind !== "transactions" || entry.count !== 1) return { text };
  const match = MONEY_VERB.exec(text);
  if (!match || !/\d/.test(match[2]) || match[2].includes(" at ")) return { text };
  const [, verb, amount, prep, rest] = match;
  const what =
    prep === "at" ? rest : prep === "from" ? `transfer from ${rest}` : `transaction in ${rest}`;
  return { text: `${verb} ${what}`, amount };
}

export type ActivityLogItem =
  | { type: "entry"; entry: ActivityEntry }
  | { type: "run"; id: number; entries: ActivityEntry[] };

export function foldRuns(
  entries: ActivityEntry[],
  {
    min = 3,
    gapMinutes = 15,
    keep,
    day = (iso: string) => iso.slice(0, 10),
  }: { min?: number; gapMinutes?: number; keep?: number; day?: (iso: string) => string } = {},
): ActivityLogItem[] {
  const items: ActivityLogItem[] = [];
  let run: ActivityEntry[] = [];
  const flush = () => {
    if (run.length >= min) items.push({ type: "run", id: run[0].id, entries: run });
    else for (const entry of run) items.push({ type: "entry", entry });
    run = [];
  };
  for (const entry of entries) {
    const last = run.at(-1);
    const joins =
      last !== undefined &&
      entry.id !== keep &&
      last.actor === entry.actor &&
      day(last.at) === day(entry.at) &&
      Math.abs(Date.parse(last.at) - Date.parse(entry.at)) <= gapMinutes * 60_000;
    if (!joins) flush();
    if (entry.id === keep) items.push({ type: "entry", entry });
    else run.push(entry);
  }
  flush();
  return items;
}

const COUNTED = /^(\w+) (\d+) transactions?$/;

export function runSummary(entries: ActivityEntry[]): string {
  const verbs = new Map<string, number>();
  for (const e of entries) {
    const summary = spelled(e.summary);
    const counted = COUNTED.exec(summary);
    const single = e.kind === "transactions" && e.count === 1 ? /^(\w+) /.exec(summary) : null;
    const verb = counted?.[1] ?? single?.[1];
    if (!verb) {
      const changes = entries.reduce((n, x) => n + x.count, 0);
      return `made ${changes} ${changes === 1 ? "change" : "changes"}`;
    }
    verbs.set(verb.toLowerCase(), (verbs.get(verb.toLowerCase()) ?? 0) + (counted ? Number(counted[2]) : 1));
  }
  const phrases = [...verbs].map(([verb, n]) => `${verb} ${n}`);
  const total = [...verbs.values()].reduce((a, b) => a + b, 0);
  const joined =
    phrases.length < 2 ? phrases[0] : `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)}`;
  return `${joined} ${total === 1 && phrases.length === 1 ? "transaction" : "transactions"}`;
}

export type ChangePart = {
  field?: string;
  value?: string | null;
  text: string;
};

const PART_START =
  /, (?=(?:category|payee|date|amount|received|memo|marked|moved to|made a transfer|no longer a transfer)\b)/i;

export function changeParts(detail: string): ChangePart[] {
  return detail
    .split(PART_START)
    .filter(Boolean)
    .map((raw) => {
      const text = capitalise(raw.trim());
      const set = /^(Category|Payee|Date|Amount|Received) set to (.+)$/i.exec(text);
      if (set) return { field: capitalise(set[1].toLowerCase()), value: set[2], text };
      const cleared = /^(Category|Payee|Memo) cleared$/i.exec(text);
      if (cleared) return { field: capitalise(cleared[1].toLowerCase()), value: null, text };
      if (/^Memo edited$/i.test(text)) return { field: "Memo", text };
      const marked = /^Marked (.+)$/i.exec(text);
      if (marked) return { field: "Status", value: marked[1], text };
      return { text };
    });
}

export type RowEvidence = {
  did: (ChangePart & { was?: string | null })[];
  added: boolean;
  later: HistoryLine[];
};

export function rowEvidence(history: HistoryLine[], batch: number): RowEvidence {
  const mine = history.filter((l) => l.batch === batch);
  const first = mine[0];
  const before = first ? history.filter((l) => l.id < first.id) : [];
  const last = mine.at(-1);
  const later = last ? history.filter((l) => l.id > last.id && l.batch !== batch) : [];
  const did: RowEvidence["did"] = [];
  let added = false;
  for (const line of mine) {
    if (line.text === "Added") {
      added = true;
      continue;
    }
    for (const part of changeParts(line.text)) {
      const earlier =
        part.field && part.value !== undefined
          ? before
              .flatMap((l) => changeParts(l.text))
              .filter((p) => p.field === part.field && p.value !== undefined)
              .at(-1)
          : undefined;
      did.push(earlier ? { ...part, was: earlier.value } : part);
    }
  }
  return { did, added, later };
}

export function budgetMonthsFromLines(lines: string[]): string[] {
  const months = new Set<string>();
  for (const line of lines) {
    for (const m of line.matchAll(/\bin (\d{4}-(?:0[1-9]|1[0-2]))\b/g)) months.add(m[1]);
  }
  return [...months];
}

function midnight(date: string): string {
  if (!getInsightsTimeZone()) return new Date(`${date}T00:00:00`).toISOString();
  const utc = Date.parse(`${date}T00:00:00Z`);
  let start = utc - 86_400_000;
  let end = utc + 86_400_000;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (today(new Date(middle)) < date) start = middle + 1;
    else end = middle;
  }
  return new Date(start).toISOString();
}

export function toActivityFilter(search: ActivitySearch): ActivityFilter {
  return {
    source: search.source,
    kind: search.kind,
    from: search.from ? midnight(search.from) : undefined,
    to: search.to ? midnight(addDays(search.to, 1)) : undefined,
  };
}

export function activityEntries(pages: ActivityPage[]): ActivityEntry[] {
  const entries = new Map<number, ActivityEntry>();
  for (const page of pages) {
    for (const entry of page.items) if (!entries.has(entry.id)) entries.set(entry.id, entry);
  }
  return [...entries.values()];
}

export function activityHasDetail(entry: ActivityEntry): boolean {
  return (
    entry.transactions > 0 ||
    entry.lineCount > 1 ||
    (entry.kind === "budget" && budgetMonthsFromLines(entry.lines).length > 0)
  );
}

export function payeeLabel(t: Pick<Transaction, "payeeName" | "importedPayee" | "transferAccountName" | "amount">): string {
  return transferLabel(t) || t.payeeName || t.importedPayee || "No payee";
}

export function transferLabel(t: Pick<Transaction, "transferAccountName" | "amount">): string | null {
  if (!t.transferAccountName) return null;
  return t.amount < 0 ? `Transfer to ${t.transferAccountName}` : `Transfer from ${t.transferAccountName}`;
}

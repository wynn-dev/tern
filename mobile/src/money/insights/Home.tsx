import { SymbolView } from "expo-symbols";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import { Group, IconButton, Page, Row, useMoney, useRead } from "../native";
import { NetWorthSparkline, SpendingPaceChart } from "./charts";
import {
  addDays,
  currentMonth,
  firstDay,
  formatDate,
  formatMoney,
  formatMonth,
  formatMonthShort,
  inDaysLabel,
  localiseAmounts,
  today as todayIso,
} from "./format";
import {
  canCompareSpending,
  collectConnectionIssues,
  describeSyncResult,
  formatPeriodDates,
  groupAttentionItems,
  homePaceSummary,
  homePlanSummary,
  renewalSummary,
  spendingDrivers,
  spendingEntries,
  spendingPeriod,
  splitAttentionText,
  type ConnectionIssue,
  type EnableBankingStatus,
  type IbkrStatus,
  type SnapTradeStatus,
  type SyncAnswer,
} from "./logic";
import {
  actionUrl,
  budgetUrl,
  reportUrl,
  subscriptionsUrl,
  transactionsUrl,
} from "./routes";
import type {
  Account,
  Attention,
  AttentionAction,
  AttentionItem,
  BudgetMonth,
  NetWorthReport,
  SpendingByDay,
  SpendingReport,
  Subscriptions,
} from "./types";
import {
  Hairline,
  InlineLoad,
  Meter,
  SectionHeader,
  Surface,
  TabularText,
  useThemeInk,
  useWideLayout,
} from "./ui";

type HomeData = {
  today: string;
  month: string;
  monthStart: string;
  monthEnd: string;
  currency: string;
  accounts: Account[];
  spendingByDay?: SpendingByDay;
  spending?: SpendingReport;
  budget?: BudgetMonth;
  netWorth?: NetWorthReport;
  subscriptions?: Subscriptions;
  attentionGroups: AttentionItem[][];
  connIssues: ConnectionIssue[];
  uncategorizedCount: number;
  overspent: { id: number; name: string; available: number }[];
  onConnectionAction: (issue: ConnectionIssue) => void;
  onAttentionAction: (action: AttentionAction, key: string) => void;
  busyKey: string | null;
};

function currencyMixSummary(
  accounts: Account[],
  currency: string,
): { currency: string; total: number }[] {
  const byCurrency = new Map<string, number>();
  for (const a of accounts) {
    if (a.closed) continue;
    byCurrency.set(a.currency, (byCurrency.get(a.currency) ?? 0) + a.balance);
  }
  return [...byCurrency.entries()]
    .sort((a, b) =>
      a[0] === currency ? -1 : b[0] === currency ? 1 : a[0].localeCompare(b[0]),
    )
    .map(([code, total]) => ({ currency: code, total }));
}

// ---------------------------------------------------------------------------
// Empty State
// ---------------------------------------------------------------------------

function EmptyHome() {
  const { go, owner } = useMoney();
  return (
    <Surface style={styles.emptyHero}>
      <SymbolView name="banknote" size={34} weight="light" tintColor={C.label} />
      <Text style={styles.emptyHeroTitle}>Start your ledger</Text>
      <Text style={styles.emptyHeroBody}>
        Add an account to track net worth, spending pace, monthly plan and upcoming renewals.
      </Text>
      <View style={styles.emptyActions}>
        {owner ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptic.select();
              go("/accounts?add=bank");
            }}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.dim]}
          >
            <Text style={styles.primaryBtnText}>Connect Bank</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptic.select();
            go("/accounts?add=choose");
          }}
          style={({ pressed }) => [
            owner ? styles.secondaryBtn : styles.primaryBtn,
            pressed && styles.dim,
          ]}
        >
          <Text style={owner ? styles.secondaryBtnText : styles.primaryBtnText}>
            Add Account
          </Text>
        </Pressable>
      </View>
    </Surface>
  );
}

// ---------------------------------------------------------------------------
// Home Building Blocks (Financial Brief)
// ---------------------------------------------------------------------------

function NeedsYouBlock({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const ink = useThemeInk();
  const overspentTotal = useMemo(
    () => data.overspent.reduce((sum, c) => sum + Math.abs(c.available), 0),
    [data.overspent],
  );
  const hasAnything =
    data.connIssues.length > 0 ||
    data.attentionGroups.length > 0 ||
    data.uncategorizedCount > 0 ||
    data.overspent.length > 0;

  if (!hasAnything) return null;

  return (
    <Group title="Needs You">
      {data.connIssues.map((issue) => (
        <Row
          key={issue.key}
          icon="exclamationmark.triangle"
          color={issue.tone === "negative" ? ink.red : ink.orange}
          title={issue.name}
          subtitle={issue.problem}
          value={data.busyKey === issue.key ? "Working…" : issue.actionLabel}
          disabled={data.busyKey === issue.key}
          onPress={() => data.onConnectionAction(issue)}
        />
      ))}

      {data.attentionGroups.map((group) => {
        const first = group[0];
        const [title, detail] = splitAttentionText(localiseAmounts(first.text));
        const key = `att-${first.id}`;
        return (
          <Row
            key={key}
            icon={first.who === "person" ? "exclamationmark.circle" : "bell"}
            color={first.who === "person" ? ink.orange : C.label}
            title={title}
            subtitle={detail}
            value={
              data.busyKey === key
                ? "Working…"
                : group.length > 1
                  ? String(group.length)
                  : first.action.label
            }
            disabled={data.busyKey === key}
            onPress={() => data.onAttentionAction(first.action, key)}
          />
        );
      })}

      {data.uncategorizedCount > 0 ? (
        <Row
          title="Uncategorized"
          value={
            <TabularText style={styles.rowAmount}>
              {String(data.uncategorizedCount)}
            </TabularText>
          }
          onPress={() => go(transactionsUrl({ uncategorized: true }))}
        />
      ) : null}

      {data.overspent.length === 1 ? (
        <Row
          title={data.overspent[0].name}
          subtitle="Category overspent"
          value={
            <TabularText style={[styles.rowAmount, { color: ink.red }]}>
              {formatMoney(-data.overspent[0].available, data.currency)}
            </TabularText>
          }
          onPress={() =>
            go(budgetUrl(data.month, { categoryId: data.overspent[0].id }))
          }
        />
      ) : data.overspent.length > 1 ? (
        <Row
          title={`${data.overspent.length} categories overspent`}
          subtitle="Category shortfalls"
          value={
            <TabularText style={[styles.rowAmount, { color: ink.red }]}>
              {formatMoney(overspentTotal, data.currency)}
            </TabularText>
          }
          onPress={() => go(budgetUrl(data.month))}
        />
      ) : null}
    </Group>
  );
}

function DriversSection({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const ink = useThemeInk();
  const top = useMemo(
    () => (data.spending ? spendingDrivers(data.spending) : []),
    [data.spending],
  );
  const compare = data.spending ? canCompareSpending(data.spending) : false;

  if (!top.length || !data.spending) return null;

  const priorHeading = compare
    ? `VS ${formatPeriodDates({
        from: data.spending.previousFrom,
        to: data.spending.previousTo,
      }).toUpperCase()}`
    : null;

  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title={compare ? "Biggest Changes" : "Top Spending"}
        actionLabel="Spending"
        onAction={() => go(reportUrl("spending", { range: "this-month" }))}
      />
      <Surface>
        {priorHeading ? (
          <>
            <View style={styles.driverHead}>
              <Text numberOfLines={1} style={styles.kicker}>
                {priorHeading}
              </Text>
              <Text style={styles.kicker}>SPENT</Text>
            </View>
            <Hairline inset={0} />
          </>
        ) : null}
        {top.map((item, idx) => {
          const up = item.change > 0;
          return (
            <View key={item.categoryId ?? item.name}>
              {idx > 0 ? <Hairline /> : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  haptic.select();
                  go(
                    transactionsUrl(
                      spendingEntries(
                        data.monthStart,
                        data.monthEnd,
                        item.categoryId ?? undefined,
                      ),
                    ),
                  );
                }}
                style={({ pressed }) => [
                  styles.driverRow,
                  pressed && { backgroundColor: C.selected },
                ]}
              >
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text numberOfLines={1} style={styles.rowTitle}>
                    {item.name}
                  </Text>
                  {compare ? (
                    <TabularText
                      style={[
                        styles.driverDelta,
                        { color: up ? ink.orange : ink.green },
                      ]}
                    >
                      {formatMoney(item.change, data.currency, { signed: true })}
                    </TabularText>
                  ) : null}
                </View>
                <TabularText style={styles.rowAmount}>
                  {formatMoney(item.amount, data.currency)}
                </TabularText>
                <SymbolView
                  name="chevron.right"
                  size={13}
                  weight="semibold"
                  tintColor={C.tertiary}
                />
              </Pressable>
            </View>
          );
        })}
      </Surface>
    </View>
  );
}

function PlanSection({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const ink = useThemeInk();
  if (!data.budget) return null;

  const plan = homePlanSummary(data.budget, data.today);
  const monthShort = formatMonthShort(data.month);
  const scopeCaption =
    plan.kind === "goal"
      ? plan.hasExcludedCategories
        ? "Goal categories, some excluded"
        : `Goal categories, whole ${monthShort}`
      : `Categorized, whole ${monthShort}`;
  const rightCaption =
    plan.elapsedDay !== null
      ? `Day ${plan.elapsedDay} of ${plan.monthDays}`
      : data.budget.toBudget > 0
        ? `${formatMoney(data.budget.toBudget, data.currency)} unplanned`
        : null;

  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title={plan.kind === "goal" ? "Monthly Goal" : "Monthly Plan"}
        actionLabel="Budget"
        onAction={() => go(budgetUrl(data.month))}
      />
      <Surface>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptic.select();
            go(budgetUrl(data.month));
          }}
          style={({ pressed }) => [
            styles.planBody,
            pressed && { backgroundColor: C.selected },
          ]}
        >
          <View style={styles.planTop}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={styles.kicker}>
                {plan.kind === "goal" ? "GOAL SPENDING" : "BUDGETED SPENDING"}
              </Text>
              <TabularText style={styles.mediumNumber}>
                {formatMoney(plan.used, data.currency)}
              </TabularText>
              <Text numberOfLines={1} style={styles.subLine}>
                {plan.target > 0
                  ? `of ${formatMoney(plan.target, data.currency)} ${plan.kind === "goal" ? "goal" : "planned"}`
                  : "No monthly plan set"}
              </Text>
            </View>

            {plan.target > 0 ? (
              <View style={{ alignItems: "flex-end", gap: 2 }}>
                <Text style={styles.kicker}>
                  {plan.over ? "OVER PLAN" : "LEFT"}
                </Text>
                <TabularText
                  style={[
                    styles.planVariance,
                    { color: plan.over ? ink.red : ink.green },
                  ]}
                >
                  {formatMoney(Math.abs(plan.variance), data.currency)}
                </TabularText>
              </View>
            ) : null}
          </View>

          {plan.target > 0 ? (
            <Meter
              ratio={plan.meterRatio}
              markerRatio={plan.elapsedRatio}
              tone={
                plan.over
                  ? "negative"
                  : plan.meterRatio > 0.9
                    ? "warning"
                    : "neutral"
              }
              height={7}
            />
          ) : null}

          <View style={styles.planFoot}>
            <Text numberOfLines={1} style={[styles.footNote, { flex: 1 }]}>
              {scopeCaption}
            </Text>
            {rightCaption ? (
              <Text numberOfLines={1} style={styles.footNote}>
                {rightCaption}
              </Text>
            ) : null}
          </View>
        </Pressable>
      </Surface>
    </View>
  );
}

function UpcomingBlock({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const subs = data.subscriptions;
  if (!subs) return null;

  const summary = useMemo(() => renewalSummary(subs, 5), [subs]);
  const suggestionCount = subs.suggestions.length;

  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title="Upcoming Renewals"
        actionLabel="All"
        onAction={() => go(subscriptionsUrl())}
      />
      <Surface>
        {summary.upcoming.length > 0 ? (
          summary.upcoming.map((item, idx) => (
            <View key={`${item.id}-${item.date}`}>
              {idx > 0 ? <Hairline /> : null}
              <Row
                title={item.name}
                subtitle={`${inDaysLabel(item.date, data.today)} (${formatDate(item.date)})`}
                value={
                  <TabularText style={styles.rowAmount}>
                    {formatMoney(item.amount, item.currency)}
                  </TabularText>
                }
                onPress={() => go(subscriptionsUrl(item.id))}
              />
            </View>
          ))
        ) : (
          <Row
            title="Nothing due in the next 14 days"
            subtitle={
              suggestionCount > 0
                ? `${suggestionCount} possible ${suggestionCount === 1 ? "subscription" : "subscriptions"} to review`
                : "Your tracked renewals are clear"
            }
            onPress={() => go(subscriptionsUrl())}
          />
        )}
      </Surface>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Financial Brief Layout
// ---------------------------------------------------------------------------

function FinancialBrief({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const ink = useThemeInk();
  const wide = useWideLayout();
  const [scrubDay, setScrubDay] = useState<number | null>(null);

  const nw = data.netWorth;
  const hasFxGap = Boolean(nw && (nw.missingRates || nw.leftOut.length > 0));
  const nativeTotals = hasFxGap
    ? currencyMixSummary(data.accounts, data.currency)
    : [];
  const nwLatest = nw?.points[nw.points.length - 1]?.netWorth ?? 0;
  const nwEarliest = nw?.points[0]?.netWorth ?? nwLatest;
  const nwChange = nw && nw.points.length > 1 ? nwLatest - nwEarliest : null;
  const nwPoints = nw
    ? nw.points.map((p) => ({ date: p.date, value: p.netWorth }))
    : [];

  const latestDay = Math.max(1, data.spendingByDay?.current.days.length ?? 1);
  const pace = data.spendingByDay
    ? homePaceSummary(
        data.spendingByDay,
        latestDay,
        data.spending?.dataFrom,
      )
    : null;
  const scrubbedPace =
    scrubDay !== null && data.spendingByDay
      ? homePaceSummary(
          data.spendingByDay,
          scrubDay,
          data.spending?.dataFrom,
        )
      : null;

  const paceDeltaText = pace
    ? pace.comparable && pace.delta !== null
      ? pace.delta === 0
        ? `Same as ${pace.previousMonthShort}`
        : `${formatMoney(pace.delta, data.currency, { signed: true })} vs ${pace.previousMonthShort}`
      : pace.periodLabel
    : formatMonthShort(data.month);

  const paceRefText = pace
    ? pace.comparable && pace.previous !== null
      ? `${pace.priorPeriodLabel}: ${formatMoney(pace.previous, data.currency)}`
      : "All on-budget spending"
    : null;

  const topLedger = (
    <View style={styles.briefLedger}>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          haptic.select();
          go(reportUrl("net-worth"));
        }}
        style={({ pressed }) => [styles.briefCell, pressed && styles.dim]}
      >
        <Text style={styles.kicker}>NET WORTH</Text>
        {hasFxGap && nativeTotals[0] ? (
          <TabularText minimumFontScale={0.7} style={styles.briefNumber}>
            {formatMoney(nativeTotals[0].total, nativeTotals[0].currency)}
          </TabularText>
        ) : nw ? (
          <TabularText minimumFontScale={0.7} style={styles.briefNumber}>
            {formatMoney(nwLatest, data.currency)}
          </TabularText>
        ) : (
          <Text style={styles.briefNumber}>—</Text>
        )}
        <Text
          numberOfLines={1}
          style={[
            styles.briefDelta,
            !hasFxGap && nwChange !== null
              ? { color: nwChange >= 0 ? ink.green : ink.red }
              : null,
          ]}
        >
          {hasFxGap
            ? `${nativeTotals.length} currencies`
            : nwChange !== null
              ? `${formatMoney(nwChange, data.currency, { signed: true })} (90d)`
              : "90-day view"}
        </Text>
        {!hasFxGap && nwPoints.length > 1 ? (
          <View style={{ marginTop: 6 }}>
            <NetWorthSparkline
              points={nwPoints}
              positive={(nwChange ?? 0) >= 0}
              height={28}
            />
          </View>
        ) : null}
      </Pressable>

      <View style={styles.briefDivider} />

      <Pressable
        accessibilityRole="button"
        onPress={() => {
          haptic.select();
          go(reportUrl("spending", { range: "this-month" }));
        }}
        style={({ pressed }) => [styles.briefCell, pressed && styles.dim]}
      >
        <Text style={styles.kicker}>
          {pace?.isNetRefund ? "NET SPENDING" : "SPENT SO FAR"}
        </Text>
        <TabularText minimumFontScale={0.7} style={styles.briefNumber}>
          {pace ? formatMoney(pace.current, data.currency) : "—"}
        </TabularText>
        <TabularText
          minimumFontScale={0.85}
          style={[
            styles.briefDelta,
            pace?.tone === "good"
              ? { color: ink.green }
              : pace?.tone === "warn"
                ? { color: ink.orange }
                : null,
          ]}
        >
          {paceDeltaText}
        </TabularText>
        {paceRefText ? (
          <TabularText minimumFontScale={0.85} style={styles.briefRef}>
            {paceRefText}
          </TabularText>
        ) : null}
      </Pressable>
    </View>
  );

  const spendingPaceCard = data.spendingByDay ? (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title="Spending Pace"
        actionLabel="Report"
        onAction={() => go(reportUrl("spending", { range: "this-month" }))}
      />
      <Surface>
        <View style={styles.paceHeader}>
          {scrubbedPace ? (
            <>
              <View style={styles.paceTopRow}>
                <Text style={styles.kicker}>
                  {formatDate(
                    addDays(
                      firstDay(data.spendingByDay.current.month),
                      scrubbedPace.day - 1,
                    ),
                  ).toUpperCase()}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setScrubDay(null)}
                  hitSlop={8}
                >
                  <Text style={styles.linkSm}>Reset</Text>
                </Pressable>
              </View>
              <TabularText style={styles.mediumNumber}>
                {formatMoney(scrubbedPace.current, data.currency)}
              </TabularText>
              <Text
                numberOfLines={1}
                style={[
                  styles.subLine,
                  scrubbedPace.tone === "good" && { color: ink.green },
                  scrubbedPace.tone === "warn" && { color: ink.orange },
                ]}
              >
                {scrubbedPace.previous !== null && scrubbedPace.delta !== null
                  ? `${formatMoney(scrubbedPace.previous, data.currency)} in ${scrubbedPace.previousMonthShort} (${formatMoney(scrubbedPace.delta, data.currency, { signed: true })})`
                  : "No prior-month data for this day"}
              </Text>
            </>
          ) : (
            <View style={styles.paceTopRow}>
              <Text numberOfLines={1} style={[styles.paceCaption, { flex: 1 }]}>
                {pace
                  ? pace.comparable
                    ? `${pace.periodLabel} vs ${pace.previousMonthShort}`
                    : pace.periodLabel
                  : formatMonth(data.month)}
              </Text>
              <View style={styles.legendRow}>
                <View style={styles.legendItem}>
                  <View
                    style={[styles.legendSolid, { backgroundColor: ink.accent }]}
                  />
                  <Text style={styles.legendText}>
                    {pace?.currentMonthShort ?? formatMonthShort(data.month)}
                  </Text>
                </View>
                {pace?.comparable ? (
                  <View style={styles.legendItem}>
                    <View
                      style={[styles.legendDash, { borderColor: ink.secondary }]}
                    />
                    <Text style={styles.legendText}>
                      {pace.previousMonthShort}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          )}
        </View>
        <View style={styles.chartPad}>
          <SpendingPaceChart
            data={data.spendingByDay}
            currency={data.currency}
            goalAmount={data.budget?.goal?.amount ?? null}
            activeDay={scrubDay}
            onActiveDayChange={setScrubDay}
            height={172}
          />
        </View>
      </Surface>
    </View>
  ) : null;

  if (wide) {
    return (
      <View key="wide" style={{ gap: 20 }}>
        {topLedger}
        <View style={styles.wideColumns}>
          <View style={{ flex: 1.2, flexBasis: 0, minWidth: 0, gap: 20 }}>
            {spendingPaceCard}
            <PlanSection data={data} />
          </View>
          <View style={{ flex: 0.95, flexBasis: 0, minWidth: 0, gap: 20 }}>
            <NeedsYouBlock data={data} />
            <DriversSection data={data} />
            <UpcomingBlock data={data} />
          </View>
        </View>
      </View>
    );
  }

  return (
    <View key="narrow" style={{ gap: 20 }}>
      {topLedger}
      <NeedsYouBlock data={data} />
      {spendingPaceCard}
      <PlanSection data={data} />
      <DriversSection data={data} />
      <UpcomingBlock data={data} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Home Screen Container
// ---------------------------------------------------------------------------

export function HomeScreen({ through }: { through?: string }) {
  const { go, owner, settings, api, followBank, notify, refresh, suspended } =
    useMoney();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const today = todayIso();
  const month = currentMonth();
  const monthStart = firstDay(month);
  const nwFrom = addDays(today, -90);
  const currency = settings.currency || "GBP";

  // Fire all Home reads in parallel on mount (no waterfall behind /accounts).
  const accountsQ = useRead<Account[]>("/accounts");
  const spendingByDayQ = useRead<SpendingByDay>("/reports/spending-by-day");
  const period = useMemo(
    () =>
      spendingByDayQ.data
        ? spendingPeriod(spendingByDayQ.data, through)
        : { from: monthStart, to: today },
    [spendingByDayQ.data, through, monthStart, today],
  );
  const spendingQ = useRead<SpendingReport>(
    `/reports/spending?from=${period.from}&to=${period.to}`,
  );
  const budgetQ = useRead<BudgetMonth>(`/budget/${month}`);
  const netWorthQ = useRead<NetWorthReport>(
    `/reports/net-worth?from=${nwFrom}&to=${today}&step=week`,
  );
  const subsQ = useRead<Subscriptions>("/subscriptions");
  const attentionQ = useRead<Attention>("/attention");
  const uncatQ = useRead<{ total: number }>(
    "/transactions?uncategorized=true&limit=1",
  );

  // Owner-only connections (404s are harmless when unconfigured).
  const ebQ = useRead<EnableBankingStatus>(
    owner ? "/connections/enable-banking" : null,
  );
  const ibkrQ = useRead<IbkrStatus>(owner ? "/connections/ibkr" : null);
  const snapQ = useRead<SnapTradeStatus>(owner ? "/connections/snaptrade" : null);

  const hasAccounts = (accountsQ.data?.length ?? 0) > 0;

  const onConnectionAction = async (issue: ConnectionIssue) => {
    if (suspended) return;
    if (issue.settingsProvider && !issue.postPath) {
      go(`/settings?section=connections#${issue.settingsProvider}`);
      return;
    }
    if (!issue.postPath) return;
    setBusyKey(issue.key);
    try {
      const answer = await api<SyncAnswer>(issue.postPath, {
        method: "POST",
        body: issue.postBody,
      });
      if (answer?.url) {
        await followBank({ url: answer.url, flow: answer.flow });
      } else {
        await refresh();
        notify(describeSyncResult(answer, issue.name));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyKey(null);
    }
  };

  const onAttentionAction = async (action: AttentionAction, key: string) => {
    if (suspended) return;
    if ("to" in action) {
      go(actionUrl(action));
      return;
    }
    setBusyKey(key);
    try {
      const answer = await api<SyncAnswer>(action.post, {
        method: "POST",
        body: action.body,
      });
      if (answer?.url) {
        await followBank({ url: answer.url, flow: answer.flow });
      } else {
        await refresh();
        notify(describeSyncResult(answer));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyKey(null);
    }
  };

  const attentionGroups = useMemo(
    () => groupAttentionItems(attentionQ.data?.items ?? []),
    [attentionQ.data?.items],
  );
  const connIssues = useMemo(
    () =>
      owner
        ? collectConnectionIssues(ebQ.data, ibkrQ.data, snapQ.data)
        : [],
    [owner, ebQ.data, ibkrQ.data, snapQ.data],
  );

  const overspent = useMemo(() => {
    if (!budgetQ.data) return [];
    return budgetQ.data.groups
      .flatMap((g) => g.categories)
      .filter((c) => !c.hidden && c.available < 0)
      .sort((a, b) => a.available - b.available)
      .map((c) => ({ id: c.id, name: c.name, available: c.available }));
  }, [budgetQ.data]);

  const data: HomeData = {
    today,
    month,
    monthStart: period.from,
    monthEnd: period.to,
    currency,
    accounts: accountsQ.data ?? [],
    spendingByDay: spendingByDayQ.data,
    spending: spendingQ.data,
    budget: budgetQ.data,
    netWorth: netWorthQ.data,
    subscriptions: subsQ.data,
    attentionGroups,
    connIssues,
    uncategorizedCount: uncatQ.data?.total ?? 0,
    overspent,
    onConnectionAction,
    onAttentionAction,
    busyKey,
  };

  return (
    <Page
      title="Home"
      action={
        <IconButton
          title="Add transaction"
          icon="plus"
          onPress={() => {
            haptic.select();
            go("/transactions/new");
          }}
        />
      }
    >
      <Text style={styles.dateline}>{formatMonth(month)}</Text>

      {accountsQ.isLoading ? (
        <InlineLoad />
      ) : accountsQ.error ? (
        <InlineLoad
          error={accountsQ.error}
          retry={() => void accountsQ.refetch()}
        />
      ) : !hasAccounts ? (
        <EmptyHome />
      ) : (
        <FinancialBrief data={data} />
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  dateline: {
    fontSize: 15,
    color: C.secondary,
    marginTop: -14,
  },
  wideColumns: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 20,
  },
  sectionBlock: {
    gap: 8,
  },
  kicker: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.4,
    color: C.secondary,
  },
  mediumNumber: {
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: -0.5,
    color: C.label,
  },
  paceHeader: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 6,
    gap: 4,
  },
  paceTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  paceCaption: {
    fontSize: 14,
    fontWeight: "500",
    color: C.secondary,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  legendSolid: {
    width: 12,
    height: 2,
    borderRadius: 1,
  },
  legendDash: {
    width: 12,
    height: 0,
    borderTopWidth: 1.5,
    borderStyle: "dashed",
  },
  legendText: {
    fontSize: 12,
    fontWeight: "500",
    color: C.secondary,
  },
  subLine: {
    fontSize: 14,
    color: C.secondary,
  },
  linkSm: {
    fontSize: 14,
    fontWeight: "500",
    color: C.tint,
  },
  chartPad: {
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  driverHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingVertical: 10,
    gap: 8,
  },
  driverRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 11,
    minHeight: 54,
  },
  driverDelta: {
    fontSize: 13,
    fontWeight: "600",
  },
  rowTitle: {
    fontSize: 17,
    color: C.label,
  },
  rowAmount: {
    fontSize: 16,
    fontWeight: "600",
    color: C.label,
  },
  planBody: {
    paddingHorizontal: 18,
    paddingVertical: 15,
    gap: 12,
  },
  planTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
  },
  planVariance: {
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  planFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  footNote: {
    fontSize: 12,
    color: C.secondary,
  },
  briefLedger: {
    flexDirection: "row",
    alignItems: "stretch",
    paddingHorizontal: 4,
    paddingTop: 2,
    paddingBottom: 6,
    gap: 16,
  },
  briefCell: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
    gap: 3,
  },
  briefDivider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: C.separator,
    marginVertical: 4,
  },
  briefNumber: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.7,
    color: C.label,
  },
  briefDelta: {
    fontSize: 13,
    fontWeight: "600",
    color: C.secondary,
  },
  briefRef: {
    fontSize: 12,
    color: C.secondary,
    marginTop: 4,
  },
  emptyHero: {
    paddingHorizontal: 24,
    paddingVertical: 32,
    alignItems: "center",
    gap: 10,
  },
  emptyHeroTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: C.label,
  },
  emptyHeroBody: {
    fontSize: 15,
    lineHeight: 21,
    color: C.secondary,
    textAlign: "center",
    maxWidth: 340,
  },
  emptyActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 10,
    marginTop: 8,
  },
  primaryBtn: {
    backgroundColor: C.label,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 12,
    borderCurve: "continuous",
  },
  primaryBtnText: {
    color: C.bg,
    fontSize: 15,
    fontWeight: "600",
  },
  secondaryBtn: {
    backgroundColor: C.selected,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 12,
    borderCurve: "continuous",
  },
  secondaryBtnText: {
    color: C.label,
    fontSize: 15,
    fontWeight: "600",
  },
  dim: { opacity: 0.55 },
});

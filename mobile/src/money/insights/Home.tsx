import { SymbolView } from "expo-symbols";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import { Group, IconButton, Page, Row, useMoney, useRead } from "../native";
import {
  NetWorthSparkline,
  NetWorthTrendChart,
  SpendingPaceChart,
} from "./charts";
import {
  addDays,
  currentMonth,
  firstDay,
  formatDate,
  formatMoney,
  formatMonth,
  formatMonthShort,
  inDaysLabel,
  lastDay,
  localiseAmounts,
  today as todayIso,
} from "./format";
import {
  canCompareSpending,
  collectConnectionIssues,
  describeSyncResult,
  groupAttentionItems,
  planProgress,
  renewalSummary,
  spendingDateline,
  spendingDrivers,
  spendingEntries,
  spendingPeriod,
  splitAttentionText,
  wealthComposition,
  type ConnectionIssue,
  type EnableBankingStatus,
  type IbkrStatus,
  type SnapTradeStatus,
  type SyncAnswer,
} from "./logic";
import {
  actionUrl,
  budgetUrl,
  homeUrl,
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
  HomeConcept,
  NetWorthReport,
  SpendingByDay,
  SpendingReport,
  Subscriptions,
} from "./types";
import {
  Hairline,
  InlineLoad,
  Meter,
  NoticeRow,
  SectionHeader,
  SegmentedControl,
  Surface,
  TabularText,
  useMenu,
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

function paceSummary(
  data: SpendingByDay,
  currency: string,
  day: number,
  dataFrom?: string | null,
): { text: string; tone: "neutral" | "good" | "warn" } {
  const idx = Math.max(0, day - 1);
  const current = data.current.days[idx] ?? data.current.days[data.current.days.length - 1] ?? 0;
  const comparable =
    Boolean(dataFrom && dataFrom <= firstDay(data.previous.month)) &&
    idx < data.previous.days.length;
  if (!comparable) {
    return {
      text: spendingDateline(data, day, dataFrom),
      tone: "neutral",
    };
  }
  const prev = data.previous.days[idx];
  const diff = current - prev;
  if (diff === 0) {
    return { text: `Matching ${formatMonthShort(data.previous.month)}`, tone: "neutral" };
  }
  if (diff < 0) {
    return {
      text: `${formatMoney(-diff, currency)} below ${formatMonthShort(data.previous.month)}`,
      tone: "good",
    };
  }
  return {
    text: `${formatMoney(diff, currency)} above ${formatMonthShort(data.previous.month)}`,
    tone: "warn",
  };
}

function elapsedMonthRatio(month: string, today: string): number | null {
  if (!today.startsWith(month)) return null;
  const totalDays = Number(lastDay(month).slice(8, 10)) || 30;
  const currentDay = Number(today.slice(8, 10)) || 1;
  return Math.max(0.03, Math.min(0.97, currentDay / totalDays));
}

// ---------------------------------------------------------------------------
// Shared Home Building Blocks
// ---------------------------------------------------------------------------

function EmptyHome() {
  const { go, owner } = useMoney();
  return (
    <Surface style={styles.emptyHero}>
      <SymbolView name="banknote" size={34} weight="light" tintColor={C.label} />
      <Text style={styles.emptyHeroTitle}>Start your ledger</Text>
      <Text style={styles.emptyHeroBody}>
        Add an account to track spending pace, monthly plan, net worth and upcoming renewals.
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

function NeedsYouBlock({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const overspentTotal = useMemo(
    () => data.overspent.reduce((sum, c) => sum + Math.abs(c.available), 0),
    [data.overspent],
  );
  const overspentNames = useMemo(
    () => data.overspent.slice(0, 3).map((c) => c.name).join(", "),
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
          color={issue.tone === "negative" ? C.red : C.orange}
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
            color={first.who === "person" ? C.orange : C.label}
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
          icon="tray"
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
          icon="exclamationmark.circle"
          title={data.overspent[0].name}
          subtitle="Over plan"
          value={
            <TabularText style={[styles.rowAmount, { color: C.red }]}>
              {formatMoney(-data.overspent[0].available, data.currency)}
            </TabularText>
          }
          onPress={() =>
            go(budgetUrl(data.month, { categoryId: data.overspent[0].id }))
          }
        />
      ) : data.overspent.length > 1 ? (
        <Row
          icon="exclamationmark.circle"
          title={`${data.overspent.length} over plan`}
          subtitle={overspentNames}
          value={
            <TabularText style={[styles.rowAmount, { color: C.red }]}>
              {formatMoney(overspentTotal, data.currency)}
            </TabularText>
          }
          onPress={() => go(budgetUrl(data.month))}
        />
      ) : null}
    </Group>
  );
}

function PaceHeader({
  report,
  dataFrom,
  currency,
  scrubDay,
  onClearScrub,
  onOpenReport,
}: {
  report: SpendingByDay;
  dataFrom?: string | null;
  currency: string;
  scrubDay: number | null;
  onClearScrub: () => void;
  onOpenReport: () => void;
}) {
  const latestDay = Math.max(1, report.current.days.length);
  const shownDay = scrubDay ?? latestDay;
  const shownIdx = shownDay - 1;
  const currentAmt =
    report.current.days[shownIdx] ??
    report.current.days[report.current.days.length - 1] ??
    0;
  const prevAmt = report.previous.days[shownIdx];
  const hasPrev = prevAmt !== undefined;
  const summary = paceSummary(report, currency, shownDay, dataFrom);
  const scrubDate = addDays(firstDay(report.current.month), shownIdx);

  return (
    <View style={styles.paceHeader}>
      <View style={styles.paceTopRow}>
        <Text style={styles.kicker}>
          {scrubDay !== null
            ? formatDate(scrubDate).toUpperCase()
            : "SPENDING THIS MONTH"}
        </Text>
        {scrubDay !== null ? (
          <Pressable
            accessibilityRole="button"
            onPress={onClearScrub}
            hitSlop={8}
          >
            <Text style={styles.linkSm}>Reset</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={onOpenReport}
            hitSlop={8}
          >
            <Text style={styles.linkSm}>Report</Text>
          </Pressable>
        )}
      </View>

      <TabularText style={styles.heroNumber}>
        {formatMoney(currentAmt, currency)}
      </TabularText>

      <View style={styles.paceSubRow}>
        {scrubDay !== null ? (
          <Text numberOfLines={1} style={styles.subLine}>
            {hasPrev
              ? `${formatMoney(prevAmt, currency)} in ${formatMonthShort(report.previous.month)} (${formatMoney(currentAmt - prevAmt, currency, { signed: true })})`
              : "No prior-month data for this day"}
          </Text>
        ) : (
          <Text
            numberOfLines={1}
            style={[
              styles.subLine,
              summary.tone === "good" && { color: C.green },
              summary.tone === "warn" && { color: C.orange },
            ]}
          >
            {summary.text}
          </Text>
        )}
      </View>
    </View>
  );
}

function DriversRows({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const top = useMemo(
    () => (data.spending ? spendingDrivers(data.spending) : []),
    [data.spending],
  );
  const compare = data.spending ? canCompareSpending(data.spending) : false;

  if (!top.length) return null;

  return (
    <>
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
              <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={1} style={styles.rowTitle}>
                  {item.name}
                </Text>
                {compare ? (
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.driverDelta,
                      up ? { color: C.orange } : { color: C.green },
                    ]}
                  >
                    {formatMoney(item.change, data.currency, { signed: true })}{" "}
                    vs last month
                  </Text>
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
    </>
  );
}

function PlanBlock({
  data,
  embedded,
}: {
  data: HomeData;
  embedded?: boolean;
}) {
  const { go } = useMoney();
  if (!data.budget) return null;
  const plan = planProgress(data.budget);
  const goalAmount = data.budget.goal?.amount ?? null;
  const remaining = plan.target - plan.used;
  const over = plan.target > 0 && remaining < 0;
  const ratio = plan.target > 0 ? plan.used / plan.target : 0;
  const marker = elapsedMonthRatio(data.month, data.today);

  const content = (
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
          {embedded ? (
            <Text style={styles.kicker}>
              {goalAmount !== null ? "MONTHLY GOAL" : "MONTHLY PLAN"}
            </Text>
          ) : null}
          <TabularText style={styles.mediumNumber}>
            {formatMoney(plan.used, data.currency)}
          </TabularText>
        </View>
        {plan.target > 0 ? (
          <View style={{ alignItems: "flex-end", gap: 2 }}>
            <Text style={styles.subLabel}>{over ? "Over" : "Left"}</Text>
            <TabularText
              style={[
                styles.rowAmount,
                over ? { color: C.red } : { color: C.green },
              ]}
            >
              {formatMoney(Math.abs(remaining), data.currency)}
            </TabularText>
          </View>
        ) : null}
      </View>

      {plan.target > 0 ? (
        <Meter
          ratio={ratio}
          markerRatio={marker}
          tone={over ? "negative" : ratio > 0.9 ? "warning" : "neutral"}
          height={7}
        />
      ) : null}

      <View style={styles.planFoot}>
        <Text style={styles.subLine}>
          {goalAmount !== null
            ? `Of ${formatMoney(goalAmount, data.currency)} goal`
            : plan.target > 0
              ? `Of ${formatMoney(plan.target, data.currency)} planned`
              : "No monthly plan yet"}
        </Text>
        {data.budget.toBudget > 0 ? (
          <Text style={styles.linkSm}>
            {formatMoney(data.budget.toBudget, data.currency)} unplanned
          </Text>
        ) : null}
      </View>
    </Pressable>
  );

  if (embedded) return content;
  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title={goalAmount !== null ? "Monthly Goal" : "Monthly Plan"}
        actionLabel={formatMonthShort(data.month)}
        onAction={() => go(budgetUrl(data.month))}
      />
      <Surface>{content}</Surface>
    </View>
  );
}

function NetWorthBlock({ data, fullWidth }: { data: HomeData; fullWidth?: boolean }) {
  const { go } = useMoney();
  const nw = data.netWorth;
  if (!nw) return null;

  const hasFxGap = nw.missingRates || nw.leftOut.length > 0;
  const points = nw.points.map((p) => ({ date: p.date, value: p.netWorth }));
  const latest = nw.points[nw.points.length - 1]?.netWorth ?? 0;
  const earliest = nw.points[0]?.netWorth ?? latest;
  const change = nw.points.length > 1 ? latest - earliest : null;
  const comp = hasFxGap ? [] : wealthComposition(nw.accounts, data.accounts);
  const nativeTotals = hasFxGap
    ? currencyMixSummary(data.accounts, data.currency)
    : [];

  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title="Net Worth"
        actionLabel="Details"
        onAction={() => go(reportUrl("net-worth"))}
      />
      <Surface>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptic.select();
            go(reportUrl("net-worth"));
          }}
          style={({ pressed }) => [
            styles.nwHeader,
            pressed && { backgroundColor: C.selected },
          ]}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            {hasFxGap ? (
              <View style={{ gap: 2 }}>
                {nativeTotals.slice(0, 3).map((item) => (
                  <TabularText key={item.currency} style={styles.mediumNumber}>
                    {formatMoney(item.total, item.currency)}
                  </TabularText>
                ))}
              </View>
            ) : (
              <TabularText style={styles.heroNumber}>
                {formatMoney(latest, data.currency)}
              </TabularText>
            )}
            {!hasFxGap && change !== null ? (
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                style={[
                  styles.subLine,
                  change >= 0 ? { color: C.green } : { color: C.red },
                ]}
              >
                {formatMoney(change, data.currency, { signed: true })} over 90 days
              </Text>
            ) : null}
          </View>

          {!hasFxGap && points.length > 1 ? (
            <View style={{ width: fullWidth ? 168 : 96 }}>
              <NetWorthSparkline
                points={points}
                positive={(change ?? 0) >= 0}
                height={fullWidth ? 52 : 42}
              />
            </View>
          ) : null}
        </Pressable>

        {hasFxGap ? (
          <>
            <Hairline />
            <NoticeRow
              tone="warning"
              text={
                nw.leftOut.length > 0
                  ? `Missing exchange rates for ${nw.leftOut.join(", ")}. Balances are shown separately.`
                  : "Missing exchange rates. Balances are shown in their own currencies."
              }
            />
          </>
        ) : comp.length > 0 ? (
          <>
            <Hairline />
            <View style={styles.compRow}>
              {comp.slice(0, 3).map((bucket, idx) => (
                <Pressable
                  key={bucket.label}
                  accessibilityRole="button"
                  onPress={() => {
                    haptic.select();
                    go(reportUrl("net-worth"));
                  }}
                  style={({ pressed }) => [
                    styles.compCol,
                    idx > 0 && styles.compColBorder,
                    pressed && { backgroundColor: C.selected },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                    style={styles.compLabel}
                  >
                    {bucket.label}
                  </Text>
                  <TabularText minimumFontScale={0.8} style={styles.compValue}>
                    {formatMoney(bucket.value, data.currency)}
                  </TabularText>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}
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
// Concept A — "Pace & Pulse" (Spending-first editorial rhythm)
// ---------------------------------------------------------------------------

function ConceptA({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const wide = useWideLayout();
  const [scrubDay, setScrubDay] = useState<number | null>(null);

  const spendingSurface = data.spendingByDay ? (
    <Surface>
      <PaceHeader
        report={data.spendingByDay}
        dataFrom={data.spending?.dataFrom}
        currency={data.currency}
        scrubDay={scrubDay}
        onClearScrub={() => setScrubDay(null)}
        onOpenReport={() => go(reportUrl("spending", { range: "this-month" }))}
      />
      <View style={styles.chartPad}>
        <SpendingPaceChart
          data={data.spendingByDay}
          currency={data.currency}
          activeDay={scrubDay}
          onActiveDayChange={setScrubDay}
        />
      </View>
      {data.spending && spendingDrivers(data.spending).length > 0 ? (
        <>
          <Hairline inset={0} />
          <View style={styles.subBandHeader}>
            <Text style={styles.kicker}>BIGGEST CHANGES</Text>
          </View>
          <DriversRows data={data} />
        </>
      ) : null}
    </Surface>
  ) : null;

  if (wide) {
    return (
      <View style={{ gap: 20 }}>
        <View style={styles.wideColumns}>
          <View style={{ flex: 1.25, minWidth: 0, gap: 20 }}>
            {spendingSurface}
          </View>
          <View style={{ flex: 0.9, minWidth: 0, gap: 20 }}>
            <NeedsYouBlock data={data} />
            <PlanBlock data={data} />
            <UpcomingBlock data={data} />
          </View>
        </View>
        <NetWorthBlock data={data} fullWidth />
      </View>
    );
  }

  return (
    <View style={{ gap: 20 }}>
      {spendingSurface}
      <NeedsYouBlock data={data} />
      <PlanBlock data={data} />
      <NetWorthBlock data={data} />
      <UpcomingBlock data={data} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Concept B — "Financial Brief" (Dual-headline ledger + Unified Pace & Plan)
// ---------------------------------------------------------------------------

function ConceptB({ data }: { data: HomeData }) {
  const { go } = useMoney();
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
  const nwPoints = nw ? nw.points.map((p) => ({ date: p.date, value: p.netWorth })) : [];

  const spentNow =
    data.spendingByDay?.current.days[
      data.spendingByDay.current.days.length - 1
    ] ?? 0;
  const pace = data.spendingByDay
    ? paceSummary(
        data.spendingByDay,
        data.currency,
        Math.max(1, data.spendingByDay.current.days.length),
        data.spending?.dataFrom,
      )
    : null;
  const plan = data.budget ? planProgress(data.budget) : null;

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
              ? nwChange >= 0
                ? { color: C.green }
                : { color: C.red }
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
              height={32}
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
        <Text style={styles.kicker}>SPENT</Text>
        <TabularText minimumFontScale={0.7} style={styles.briefNumber}>
          {data.spendingByDay ? formatMoney(spentNow, data.currency) : "—"}
        </TabularText>
        <Text
          numberOfLines={1}
          style={[
            styles.briefDelta,
            plan && plan.target > 0
              ? plan.used > plan.target
                ? { color: C.red }
                : { color: C.secondary }
              : pace?.tone === "good"
                ? { color: C.green }
                : pace?.tone === "warn"
                  ? { color: C.orange }
                  : null,
          ]}
        >
          {plan && plan.target > 0
            ? plan.used > plan.target
              ? `${formatMoney(plan.used - plan.target, data.currency)} over plan`
              : `${formatMoney(plan.target - plan.used, data.currency)} left in plan`
            : pace
              ? pace.text
              : formatMonthShort(data.month)}
        </Text>
        {plan && plan.target > 0 ? (
          <View style={{ marginTop: 14 }}>
            <Meter
              ratio={plan.used / plan.target}
              markerRatio={elapsedMonthRatio(data.month, data.today)}
              tone={plan.used > plan.target ? "negative" : "neutral"}
              height={5}
            />
          </View>
        ) : null}
      </Pressable>
    </View>
  );

  const briefScrubIdx =
    scrubDay !== null && data.spendingByDay
      ? Math.max(0, Math.min(data.spendingByDay.current.days.length - 1, scrubDay - 1))
      : null;
  const briefScrubAmt =
    briefScrubIdx !== null && data.spendingByDay
      ? (data.spendingByDay.current.days[briefScrubIdx] ?? spentNow)
      : spentNow;
  const briefScrubPrev =
    briefScrubIdx !== null && data.spendingByDay
      ? data.spendingByDay.previous.days[briefScrubIdx]
      : undefined;

  const unifiedInstrument = data.spendingByDay ? (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title="Pace & Plan"
        actionLabel="Budget"
        onAction={() => go(budgetUrl(data.month))}
      />
      <Surface>
        <View style={styles.paceHeader}>
          {scrubDay !== null ? (
            <>
              <View style={styles.paceTopRow}>
                <Text style={styles.kicker}>
                  {formatDate(addDays(firstDay(data.spendingByDay.current.month), scrubDay - 1)).toUpperCase()}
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
                {formatMoney(briefScrubAmt, data.currency)}
              </TabularText>
              <Text numberOfLines={1} style={styles.subLine}>
                {briefScrubPrev !== undefined
                  ? `${formatMoney(briefScrubPrev, data.currency)} in ${formatMonthShort(data.spendingByDay.previous.month)} (${formatMoney(briefScrubAmt - briefScrubPrev, data.currency, { signed: true })})`
                  : "No prior-month data for this day"}
              </Text>
            </>
          ) : (
            <View style={styles.paceTopRow}>
              <Text
                numberOfLines={1}
                style={[
                  styles.briefPaceHeadline,
                  { flex: 1 },
                  pace?.tone === "good" && { color: C.green },
                  pace?.tone === "warn" && { color: C.orange },
                ]}
              >
                {pace ? pace.text : formatMonth(data.month)}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => go(reportUrl("spending", { range: "this-month" }))}
                hitSlop={8}
              >
                <Text style={styles.linkSm}>Report</Text>
              </Pressable>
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
            height={176}
          />
        </View>
        {data.budget ? (
          <>
            <Hairline inset={0} />
            <PlanBlock data={data} embedded />
          </>
        ) : null}
      </Surface>
    </View>
  ) : null;

  const driversGroup =
    data.spending && spendingDrivers(data.spending).length > 0 ? (
      <View style={styles.sectionBlock}>
        <SectionHeader
          title="Biggest Changes"
          actionLabel="Spending"
          onAction={() => go(reportUrl("spending", { range: "this-month" }))}
        />
        <Surface>
          <DriversRows data={data} />
        </Surface>
      </View>
    ) : null;

  if (wide) {
    return (
      <View style={{ gap: 20 }}>
        {topLedger}
        <View style={styles.wideColumns}>
          <View style={{ flex: 1.2, minWidth: 0, gap: 20 }}>{unifiedInstrument}</View>
          <View style={{ flex: 0.95, minWidth: 0, gap: 20 }}>
            <NeedsYouBlock data={data} />
            {driversGroup}
            <UpcomingBlock data={data} />
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={{ gap: 20 }}>
      {topLedger}
      <NeedsYouBlock data={data} />
      {unifiedInstrument}
      {driversGroup}
      <UpcomingBlock data={data} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Concept C — "Today's Focus" (Interactive Native Lens + Compact Snapshot)
// ---------------------------------------------------------------------------

function ConceptC({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const wide = useWideLayout();
  const [lens, setLens] = useState<0 | 1 | 2>(0);
  const [paceScrub, setPaceScrub] = useState<number | null>(null);
  const [nwScrub, setNwScrub] = useState<number | null>(null);

  const nw = data.netWorth;
  const hasFxGap = Boolean(nw && (nw.missingRates || nw.leftOut.length > 0));
  const nwPoints = useMemo(
    () => (nw ? nw.points.map((p) => ({ date: p.date, value: p.netWorth })) : []),
    [nw],
  );
  const nwLatest = nw?.points[nw.points.length - 1]?.netWorth ?? 0;
  const nwEarliest = nw?.points[0]?.netWorth ?? nwLatest;
  const nwChange = nw && nw.points.length > 1 ? nwLatest - nwEarliest : null;
  const plan = data.budget ? planProgress(data.budget) : null;
  const spentNow =
    data.spendingByDay?.current.days[
      data.spendingByDay.current.days.length - 1
    ] ?? 0;

  const lensCard = (
    <View style={{ gap: 12 }}>
      <SegmentedControl
        values={["Spending", "Plan", "Net worth"]}
        selectedIndex={lens}
        onChange={(e) => {
          haptic.select();
          setLens(e.nativeEvent.selectedSegmentIndex as 0 | 1 | 2);
          setPaceScrub(null);
          setNwScrub(null);
        }}
      />

      {lens === 0 && data.spendingByDay ? (
        <Surface>
          <PaceHeader
            report={data.spendingByDay}
            dataFrom={data.spending?.dataFrom}
            currency={data.currency}
            scrubDay={paceScrub}
            onClearScrub={() => setPaceScrub(null)}
            onOpenReport={() => go(reportUrl("spending", { range: "this-month" }))}
          />
          <View style={styles.chartPad}>
            <SpendingPaceChart
              data={data.spendingByDay}
              currency={data.currency}
              goalAmount={data.budget?.goal?.amount ?? null}
              activeDay={paceScrub}
              onActiveDayChange={setPaceScrub}
            />
          </View>
          {data.spending && spendingDrivers(data.spending).length > 0 ? (
            <>
              <Hairline inset={0} />
              <DriversRows data={data} />
            </>
          ) : null}
        </Surface>
      ) : null}

      {lens === 1 && data.budget && plan ? (
        <Surface>
          <PlanBlock data={data} embedded />
          {data.overspent.length > 0 ? (
            <>
              <Hairline inset={0} />
              {data.overspent.slice(0, 3).map((cat, idx) => (
                <View key={cat.id}>
                  {idx > 0 ? <Hairline /> : null}
                  <Row
                    title={cat.name}
                    subtitle="Over plan"
                    value={
                      <TabularText style={[styles.rowAmount, { color: C.red }]}>
                        {formatMoney(-cat.available, data.currency)}
                      </TabularText>
                    }
                    onPress={() => go(budgetUrl(data.month, { categoryId: cat.id }))}
                  />
                </View>
              ))}
            </>
          ) : (
            <>
              <Hairline inset={0} />
              <Row
                title="All categories on plan"
                subtitle={`Open ${formatMonth(data.month)} budget`}
                onPress={() => go(budgetUrl(data.month))}
              />
            </>
          )}
        </Surface>
      ) : null}

      {lens === 2 && nw ? (
        <Surface>
          <View style={styles.paceHeader}>
            <View style={styles.paceTopRow}>
              <Text style={styles.kicker}>
                {nwScrub !== null && nwPoints[nwScrub]
                  ? formatDate(nwPoints[nwScrub].date).toUpperCase()
                  : "NET WORTH (90 DAYS)"}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => go(reportUrl("net-worth"))}
                hitSlop={8}
              >
                <Text style={styles.linkSm}>Report</Text>
              </Pressable>
            </View>
            {hasFxGap ? (
              <TabularText style={styles.mediumNumber}>
                Multiple currencies
              </TabularText>
            ) : (
              <TabularText style={styles.heroNumber}>
                {formatMoney(
                  nwScrub !== null && nwPoints[nwScrub]
                    ? nwPoints[nwScrub].value
                    : nwLatest,
                  data.currency,
                )}
              </TabularText>
            )}
            {!hasFxGap && nwChange !== null ? (
              <Text
                style={[
                  styles.subLine,
                  nwChange >= 0 ? { color: C.green } : { color: C.red },
                ]}
              >
                {formatMoney(nwChange, data.currency, { signed: true })} over 90 days
              </Text>
            ) : null}
          </View>
          {!hasFxGap && nwPoints.length > 1 ? (
            <View style={styles.chartPad}>
              <NetWorthTrendChart
                points={nwPoints}
                currency={data.currency}
                activeIndex={nwScrub}
                onActiveIndexChange={setNwScrub}
                height={164}
              />
            </View>
          ) : hasFxGap ? (
            <NoticeRow
              tone="warning"
              text={
                nw.leftOut.length > 0
                  ? `Missing exchange rates for ${nw.leftOut.join(", ")}.`
                  : "Missing exchange rates."
              }
            />
          ) : null}
        </Surface>
      ) : null}
    </View>
  );

  const snapshot = (
    <Group title="At a Glance">
      {lens !== 0 && data.spendingByDay ? (
        <Row
          title="Spending this month"
          subtitle={
            paceSummary(
              data.spendingByDay,
              data.currency,
              Math.max(1, data.spendingByDay.current.days.length),
              data.spending?.dataFrom,
            ).text
          }
          value={
            <TabularText style={styles.rowAmount}>
              {formatMoney(spentNow, data.currency)}
            </TabularText>
          }
          onPress={() => setLens(0)}
        />
      ) : null}
      {lens !== 1 && plan ? (
        <Row
          title="Monthly plan"
          subtitle={
            plan.target > 0
              ? plan.used > plan.target
                ? `${formatMoney(plan.used - plan.target, data.currency)} over`
                : `${formatMoney(plan.target - plan.used, data.currency)} left`
              : "No target set"
          }
          value={
            <TabularText style={styles.rowAmount}>
              {formatMoney(plan.used, data.currency)}
            </TabularText>
          }
          onPress={() => setLens(1)}
        />
      ) : null}
      {lens !== 2 && nw ? (
        <Row
          title="Net worth"
          subtitle={
            hasFxGap
              ? "Missing exchange rates"
              : nwChange !== null
                ? `${formatMoney(nwChange, data.currency, { signed: true })} (90d)`
                : "90 days"
          }
          value={
            <TabularText style={styles.rowAmount}>
              {hasFxGap ? "View" : formatMoney(nwLatest, data.currency)}
            </TabularText>
          }
          onPress={() => setLens(2)}
        />
      ) : null}
    </Group>
  );

  if (wide) {
    return (
      <View style={styles.wideColumns}>
        <View style={{ flex: 1.25, minWidth: 0, gap: 20 }}>{lensCard}</View>
        <View style={{ flex: 0.9, minWidth: 0, gap: 20 }}>
          <NeedsYouBlock data={data} />
          {snapshot}
          <UpcomingBlock data={data} />
        </View>
      </View>
    );
  }

  return (
    <View style={{ gap: 20 }}>
      {lensCard}
      {snapshot}
      <NeedsYouBlock data={data} />
      <UpcomingBlock data={data} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Home Screen Container
// ---------------------------------------------------------------------------

export function HomeScreen({
  concept,
  through,
}: {
  concept: HomeConcept;
  through?: string;
}) {
  const { go, owner, settings, api, followBank, notify, refresh, suspended } = useMoney();
  const openMenu = useMenu();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const today = todayIso();
  const month = currentMonth();
  const monthStart = firstDay(month);
  const monthEnd = lastDay(month);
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
      <Pressable
        accessibilityRole="text"
        onLongPress={() => {
          haptic.select();
          openMenu({
            title: "Home Layout Preview",
            options: [
              {
                label: "Concept A: Pace & Pulse",
                onPress: () => go(homeUrl({ concept: "a", through }), { replace: true }),
              },
              {
                label: "Concept B: Financial Brief",
                onPress: () => go(homeUrl({ concept: "b", through }), { replace: true }),
              },
              {
                label: "Concept C: Today’s Focus",
                onPress: () => go(homeUrl({ concept: "c", through }), { replace: true }),
              },
            ],
          });
        }}
      >
        <Text style={styles.dateline}>{formatMonth(month)}</Text>
      </Pressable>

      {accountsQ.isLoading ? (
        <InlineLoad />
      ) : accountsQ.error ? (
        <InlineLoad error={accountsQ.error} retry={() => void accountsQ.refetch()} />
      ) : !hasAccounts ? (
        <EmptyHome />
      ) : concept === "b" ? (
        <ConceptB data={data} />
      ) : concept === "c" ? (
        <ConceptC data={data} />
      ) : (
        <ConceptA data={data} />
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
  heroNumber: {
    fontSize: 34,
    fontWeight: "700",
    letterSpacing: -0.9,
    color: C.label,
  },
  mediumNumber: {
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: -0.5,
    color: C.label,
  },
  paceHeader: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 6,
    gap: 4,
  },
  paceTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  paceSubRow: {
    minHeight: 20,
    justifyContent: "center",
  },
  subLine: {
    fontSize: 14,
    color: C.secondary,
  },
  subLabel: {
    fontSize: 12,
    fontWeight: "600",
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
  subBandHeader: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 4,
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
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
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
    paddingVertical: 16,
    gap: 12,
  },
  planTop: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
  },
  planFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  nwHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 14,
  },
  compRow: {
    flexDirection: "row",
  },
  compCol: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
  },
  compColBorder: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: C.separator,
  },
  compLabel: {
    fontSize: 12,
    fontWeight: "500",
    color: C.secondary,
  },
  compValue: {
    fontSize: 15,
    fontWeight: "600",
    color: C.label,
  },
  briefLedger: {
    flexDirection: "row",
    alignItems: "stretch",
    paddingHorizontal: 4,
    paddingVertical: 4,
    gap: 14,
  },
  briefCell: {
    flex: 1,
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
    fontWeight: "500",
    color: C.secondary,
  },
  briefPaceHeadline: {
    fontSize: 18,
    fontWeight: "600",
    letterSpacing: -0.3,
    color: C.label,
  },
  emptyHero: {
    paddingHorizontal: 24,
    paddingVertical: 32,
    alignItems: "center",
    gap: 10,
  },
  emptyHeroTitle: {
    fontSize: 22,
    fontWeight: "700",
    color: C.label,
    textAlign: "center",
  },
  emptyHeroBody: {
    fontSize: 15,
    lineHeight: 21,
    color: C.secondary,
    textAlign: "center",
    maxWidth: 320,
  },
  emptyActions: {
    flexDirection: "row",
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
    fontSize: 16,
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
    fontSize: 16,
    fontWeight: "600",
  },
  dim: { opacity: 0.5 },
});

import { SymbolView } from "expo-symbols";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import { homeReads } from "../data";
import { Page, useBar, useMoney, useRead } from "../native";
import { NetWorthSparkline, SpendingPaceChart } from "./charts";
import {
  addDays,
  firstDay,
  formatDate,
  formatMoney,
  formatMonth,
  formatMonthName,
  formatMonthShort,
  inDaysLabel,
  localiseAmounts,
  today as todayIso,
} from "./format";
import {
  attentionPostPath,
  canCompareSpending,
  collectConnectionIssues,
  describeSyncResult,
  formatPeriodDates,
  groupAttentionItems,
  homePaceSummary,
  homePlanSummary,
  netWorthSummary,
  paceSentence,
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
import { Figure, Item, List, MARGIN, SectionTitle, tone, type as typeScale } from "../design";
import {
  Column,
  InlineLoad,
  Lede,
  Meter,
  Overline,
  useThemeInk,
} from "./ui";

type HomeData = {
  today: string;
  month: string;
  monthStart: string;
  monthEnd: string;
  currency: string;
  spendingByDay?: SpendingByDay;
  spending?: SpendingReport;
  budget?: BudgetMonth;
  netWorth?: NetWorthReport;
  subscriptions?: Subscriptions;
  attentionGroups: AttentionItem[][];
  bankLinks: EnableBankingStatus["links"];
  connIssues: ConnectionIssue[];
  uncategorizedCount: number;
  overspent: { id: number; name: string; available: number }[];
  onConnectionAction: (issue: ConnectionIssue) => void;
  onAttentionAction: (action: AttentionAction, key: string) => void;
  busyKey: string | null;
};

// ---------------------------------------------------------------------------
// Empty State
// ---------------------------------------------------------------------------

function EmptyHome() {
  const { go, owner } = useMoney();
  return (
    <View style={styles.empty}>
      <SymbolView name="banknote" size={44} weight="ultraLight" tintColor={C.secondary} />
      <Text style={styles.emptyTitle}>Start your ledger</Text>
      <Text style={styles.emptyBody}>
        Add an account to see what you’ve spent, what you’re worth and what’s coming up.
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
    </View>
  );
}

// ---------------------------------------------------------------------------
// Sections under the focal figure: plain titled lists, no boxes
// ---------------------------------------------------------------------------

function NeedsYouBlock({ data }: { data: HomeData }) {
  const { go, owner } = useMoney();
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
    <View style={styles.section}>
      <SectionTitle title="Needs You" />
      <List>
        {data.connIssues.map((issue) => (
          <Item
            key={issue.key}
            leading={
              <SymbolView
                name="exclamationmark.triangle.fill"
                size={17}
                tintColor={issue.tone === "negative" ? C.red : C.orange}
              />
            }
            title={issue.name}
            subtitle={issue.problem}
            trailing={
              <Text style={styles.actionText}>
                {data.busyKey === issue.key ? "Working…" : issue.actionLabel}
              </Text>
            }
            disabled={data.busyKey === issue.key}
            onPress={() => data.onConnectionAction(issue)}
          />
        ))}

        {data.attentionGroups.map((group) => {
          const first = group[0];
          const text = localiseAmounts(first.text);
          const [title, detail] = splitAttentionText(text);
          const bank = first.id.startsWith("bank:") && "post" in first.action && first.action.post.endsWith("/sync")
            ? data.bankLinks.find(link => `bank:${link.id}` === first.id)?.bank ?? `Bank connection ${first.id.slice(5)}`
            : undefined;
          const key = `att-${first.id}`;
          const restricted = !owner && ("post" in first.action || first.action.to === "/settings");
          const label = restricted
            ? undefined
            : data.busyKey === key
              ? "Working…"
              : group.length > 1
                ? String(group.length)
                : first.action.label;
          return (
            <Item
              key={key}
              leading={
                <SymbolView
                  name={first.who === "person" ? "exclamationmark.circle.fill" : "bell.fill"}
                  size={17}
                  tintColor={first.who === "person" ? C.orange : C.secondary}
                />
              }
              title={bank ?? title}
              subtitle={restricted ? "Manage this connection on your computer." : bank ? text : detail}
              trailing={label ? <Text style={styles.actionText}>{label}</Text> : undefined}
              disabled={data.busyKey === key}
              onPress={restricted ? undefined : () => data.onAttentionAction(first.action, key)}
            />
          );
        })}

        {data.uncategorizedCount > 0 ? (
          <Item
            key="uncategorized"
            title="Uncategorized"
            subtitle={
              data.uncategorizedCount === 1
                ? "1 transaction to sort"
                : `${data.uncategorizedCount} transactions to sort`
            }
            value={String(data.uncategorizedCount)}
            onPress={() => go(transactionsUrl({ uncategorized: true }))}
          />
        ) : null}

        {data.overspent.length === 1 ? (
          <Item
            key="overspent"
            title={data.overspent[0].name}
            subtitle="Over its plan"
            value={formatMoney(-data.overspent[0].available, data.currency)}
            valueTone="negative"
            onPress={() =>
              go(budgetUrl(data.month, { categoryId: data.overspent[0].id }))
            }
          />
        ) : data.overspent.length > 1 ? (
          <Item
            key="overspent"
            title={`${data.overspent.length} categories over plan`}
            subtitle={data.overspent
              .slice(0, 3)
              .map((c) => c.name)
              .join(", ")}
            value={formatMoney(overspentTotal, data.currency)}
            valueTone="negative"
            onPress={() => go(budgetUrl(data.month))}
          />
        ) : null}
      </List>
    </View>
  );
}

function DriversSection({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const top = useMemo(
    () => (data.spending ? spendingDrivers(data.spending) : []),
    [data.spending],
  );
  const compare = data.spending ? canCompareSpending(data.spending) : false;

  if (!top.length || !data.spending) return null;

  const priorLabel = compare
    ? `vs ${formatPeriodDates({
        from: data.spending.previousFrom,
        to: data.spending.previousTo,
      })}`
    : undefined;

  return (
    <View style={styles.section}>
      <SectionTitle
        title={compare ? "Biggest Changes" : "Top Spending"}
        detail={priorLabel}
        onPress={() => go(reportUrl("spending", { range: "this-month" }))}
      />
      <List>
        {top.map((item) => (
          <Item
            key={String(item.categoryId ?? item.name)}
            title={item.name}
            subtitle={
              compare ? (
                <Text style={[typeScale.subhead, { color: item.change > 0 ? tone.warning : tone.positive }]}>
                  {item.change > 0
                    ? `${formatMoney(item.change, data.currency)} more`
                    : `${formatMoney(-item.change, data.currency)} less`}
                </Text>
              ) : undefined
            }
            value={formatMoney(item.amount, data.currency)}
            onPress={() =>
              go(
                transactionsUrl(
                  spendingEntries(
                    data.monthStart,
                    data.monthEnd,
                    item.categoryId ?? undefined,
                  ),
                ),
              )
            }
          />
        ))}
      </List>
    </View>
  );
}

function PlanSection({ data }: { data: HomeData }) {
  const { go } = useMoney();
  if (!data.budget) return null;

  const plan = homePlanSummary(data.budget, data.today);
  const monthShort = formatMonthShort(data.month);
  const scope =
    plan.kind === "goal"
      ? plan.hasExcludedCategories
        ? "Goal categories, some excluded"
        : `Goal categories, all of ${monthShort}`
      : `Categorized spending, all of ${monthShort}`;
  const when =
    plan.elapsedDay !== null
      ? `Day ${plan.elapsedDay} of ${plan.monthDays}`
      : data.budget.toBudget > 0
        ? `${formatMoney(data.budget.toBudget, data.currency)} not planned`
        : null;
  const open = () => go(budgetUrl(data.month));

  return (
    <View style={styles.section}>
      <SectionTitle
        title={plan.kind === "goal" ? "Monthly Goal" : "Monthly Plan"}
        onPress={open}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          plan.target > 0
            ? `${formatMoney(plan.used, data.currency)} of ${formatMoney(plan.target, data.currency)}, ${formatMoney(Math.abs(plan.variance), data.currency)} ${plan.over ? "over" : "left"}`
            : "No monthly plan set"
        }
        onPress={() => {
          haptic.select();
          open();
        }}
        style={({ pressed }) => [styles.plan, pressed && styles.dim]}
      >
        <View style={styles.planTop}>
          <Text numberOfLines={1} style={styles.planUsed}>
            <Text style={styles.planStrong}>{formatMoney(plan.used, data.currency)}</Text>
            {plan.target > 0
              ? ` of ${formatMoney(plan.target, data.currency)}`
              : " spent, no plan set"}
          </Text>
          {plan.target > 0 ? (
            <Text
              numberOfLines={1}
              style={[styles.planVariance, { color: plan.over ? C.red : C.green }]}
            >
              {formatMoney(Math.abs(plan.variance), data.currency)} {plan.over ? "over" : "left"}
            </Text>
          ) : null}
        </View>
        {plan.target > 0 ? (
          <Meter
            ratio={plan.meterRatio}
            markerRatio={plan.elapsedRatio}
            tone={plan.over ? "negative" : plan.meterRatio > 0.9 ? "warning" : "neutral"}
            height={5}
          />
        ) : null}
        <View style={styles.planFoot}>
          <Text numberOfLines={1} style={[styles.footNote, { flex: 1 }]}>
            {scope}
          </Text>
          {when ? (
            <Text numberOfLines={1} style={styles.footNote}>
              {when}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
}

function UpcomingBlock({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const subs = data.subscriptions;
  const summary = useMemo(() => (subs ? renewalSummary(subs, 4) : null), [subs]);
  if (!subs || !summary) return null;
  const suggestionCount = subs.suggestions.length;

  return (
    <View style={styles.section}>
      <SectionTitle title="Coming Up" onPress={() => go(subscriptionsUrl())} />
      <List>
        {summary.upcoming.length > 0 ? (
          summary.upcoming.map((item) => (
            <Item
              key={`${item.id}-${item.date}`}
              title={item.name}
              subtitle={`${inDaysLabel(item.date, data.today)}, ${formatDate(item.date)}`}
              value={formatMoney(item.amount, item.currency)}
              onPress={() => go(subscriptionsUrl(item.id))}
            />
          ))
        ) : (
          <Item
            title="No renewals coming up"
            subtitle={
              suggestionCount > 0
                ? `${suggestionCount} possible ${suggestionCount === 1 ? "subscription" : "subscriptions"} to review`
                : "Your tracked renewals are clear"
            }
            onPress={() => go(subscriptionsUrl())}
          />
        )}
      </List>
    </View>
  );
}

// ---------------------------------------------------------------------------
// The focal point: what you've spent this month, with the month drawn under it.
// Scrubbing the line rewrites the figure for that day; letting go returns to today.
// ---------------------------------------------------------------------------

const HERO_LAYOUT: "pair" | "stack" = "pair";

function FinancialBrief({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const ink = useThemeInk();
  const [scrubDay, setScrubDay] = useState<number | null>(null);

  const nw = data.netWorth;
  const hasFxGap = Boolean(nw && (nw.missingRates || nw.leftOut.length > 0));
  const nwLatest = nw ? netWorthSummary(nw).latest : null;
  const nwChange = nw && !hasFxGap && nwLatest !== null && nw.points.length > 1
    ? nwLatest - nw.points[0].netWorth
    : null;
  const nwPoints = useMemo(
    () => (nw ? nw.points.map((p) => ({ date: p.date, value: p.netWorth })) : []),
    [nw],
  );

  const byDay = data.spendingByDay;
  const latestDay = Math.max(1, byDay?.current.days.length ?? 1);
  const pace = byDay ? homePaceSummary(byDay, latestDay, data.spending?.dataFrom) : null;
  const shown =
    scrubDay !== null && byDay
      ? homePaceSummary(byDay, scrubDay, data.spending?.dataFrom)
      : pace;
  const scrubbing = scrubDay !== null && shown !== null;
  const sentence = shown && byDay ? paceSentence(shown, byDay.previous.month, data.currency) : null;

  const spentLabel = scrubbing && byDay
    ? `Spent by ${formatDate(addDays(firstDay(byDay.current.month), shown.day - 1))}`
    : pace?.isNetRefund
      ? `Net spending in ${formatMonthName(data.month)}`
      : `Spent in ${formatMonthName(data.month)}`;

  const nwLabel = nw?.leftOut.length ? "Partial net worth" : "Net worth";
  const nwSentence = nw?.leftOut.length
    ? `Leaves out ${nw.leftOut.join(", ")} (missing rates)`
    : nwChange !== null
      ? `${formatMoney(nwChange, data.currency, { signed: true })} in 90 days`
      : "Last 90 days";
  const nwTone = nw?.leftOut.length
    ? "warn"
    : nwChange === null || nwChange === 0
      ? undefined
      : nwChange > 0
        ? "good"
        : "bad";

  const openSpending = () => go(reportUrl("spending", { range: "this-month" }));
  const openNetWorth = () => go(reportUrl("net-worth"));

  const spending = (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Opens the spending report"
      onPress={() => {
        haptic.select();
        openSpending();
      }}
      style={({ pressed }) => [styles.figureBlock, pressed && styles.dim]}
    >
      <Overline>{spentLabel}</Overline>
      <Figure
        text={shown ? formatMoney(shown.current, data.currency) : "—"}
        currency={data.currency}
        size={HERO_LAYOUT === "pair" ? 40 : 52}
      />
      {sentence ? (
        <Lede tone={sentence.tone} numberOfLines={1}>
          {sentence.text}
        </Lede>
      ) : null}
    </Pressable>
  );

  const netWorth = (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Opens the net worth report"
      onPress={() => {
        haptic.select();
        openNetWorth();
      }}
      style={({ pressed }) => [
        HERO_LAYOUT === "pair" ? styles.netWorthPair : styles.netWorthStack,
        pressed && styles.dim,
      ]}
    >
      <View style={HERO_LAYOUT === "pair" ? styles.figureBlockEnd : styles.figureBlock}>
        <Overline>{nwLabel}</Overline>
        <Figure
          text={nwLatest === null ? "—" : formatMoney(nwLatest, data.currency)}
          currency={data.currency}
          size={HERO_LAYOUT === "pair" ? 24 : 30}
        />
        <Lede tone={nwTone} numberOfLines={nw?.leftOut.length ? 2 : 1}>
          {nwSentence}
        </Lede>
      </View>
      {HERO_LAYOUT === "stack" && !hasFxGap && nwPoints.length > 1 ? (
        <View style={styles.spark}>
          <NetWorthSparkline points={nwPoints} positive={(nwChange ?? 0) >= 0} height={40} />
        </View>
      ) : null}
    </Pressable>
  );

  const chart = byDay ? (
    <View style={styles.chart}>
      <SpendingPaceChart
        data={byDay}
        currency={data.currency}
        goalAmount={data.budget?.goal?.amount ?? null}
        activeDay={scrubDay}
        onActiveDayChange={setScrubDay}
        height={HERO_LAYOUT === "pair" ? 150 : 170}
      />
      {pace?.comparable ? (
        <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[styles.legendSwatch, { backgroundColor: ink.accent }]} />
          <Text style={styles.legendText}>{pace.currentMonthShort}</Text>
          <View style={[styles.legendSwatch, { backgroundColor: ink.prior }]} />
          <Text style={styles.legendText}>{pace.previousMonthShort}</Text>
        </View>
      ) : null}
    </View>
  ) : null;

  return (
    <Column gap={0}>
      {HERO_LAYOUT === "pair" ? (
        <View style={styles.lead}>
          <View style={styles.pair}>
            {spending}
            {netWorth}
          </View>
          {chart}
        </View>
      ) : (
        <View style={[styles.lead, { gap: 18 }]}>
          <View style={{ gap: 12 }}>
            {spending}
            {chart}
          </View>
          {netWorth}
        </View>
      )}
      <NeedsYouBlock data={data} />
      <PlanSection data={data} />
      <DriversSection data={data} />
      <UpcomingBlock data={data} />
    </Column>
  );
}

// ---------------------------------------------------------------------------
// Home Screen Container
// ---------------------------------------------------------------------------

export function HomeScreen({ through }: { through?: string }) {
  const { go, owner, settings, api, followBank, notify, suspended } =
    useMoney();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const today = todayIso();
  const month = today.slice(0, 7);
  const monthStart = firstDay(month);
  const currency = settings.currency || "GBP";
  const reads = useMemo(() => homeReads(today, owner), [today, owner]);

  // Fire all Home reads in parallel on mount (no waterfall behind /accounts).
  const accountsQ = useRead<Account[]>(reads.accounts);
  const spendingByDayQ = useRead<SpendingByDay>(reads.spendingByDay);
  const period = useMemo(
    () =>
      spendingByDayQ.data
        ? spendingPeriod(spendingByDayQ.data, through)
        : { from: monthStart, to: today },
    [spendingByDayQ.data, through, monthStart, today],
  );
  const spendingQ = useRead<SpendingReport>(
    period.from === monthStart && period.to === today
      ? reads.spending
      : `/reports/spending?from=${period.from}&to=${period.to}`,
  );
  const budgetQ = useRead<BudgetMonth>(reads.budget);
  const netWorthQ = useRead<NetWorthReport>(reads.netWorth);
  const subsQ = useRead<Subscriptions>(reads.subscriptions);
  const attentionQ = useRead<Attention>(reads.attention);
  const uncatQ = useRead<{ total: number }>(reads.uncategorized);

  // Owner-only connections (404s are harmless when unconfigured).
  const ebQ = useRead<EnableBankingStatus>(reads.enableBanking);
  const ibkrQ = useRead<IbkrStatus>(reads.ibkr);
  const snapQ = useRead<SnapTradeStatus>(reads.snapTrade);

  const hasAccounts = (accountsQ.data?.length ?? 0) > 0;
  const canAddTransaction = accountsQ.data?.some(account => !account.closed);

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
      const answer = await api<SyncAnswer>(attentionPostPath(action.post), {
        method: "POST",
        body: action.body,
      });
      if (answer?.url) {
        await followBank({ url: answer.url, flow: answer.flow });
      } else {
        notify(describeSyncResult(answer));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyKey(null);
    }
  };

  const connIssues = useMemo(
    () =>
      owner
        ? collectConnectionIssues(ebQ.data, ibkrQ.data, snapQ.data, attentionQ.data?.items)
        : [],
    [owner, ebQ.data, ibkrQ.data, snapQ.data, attentionQ.data?.items],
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
    spendingByDay: spendingByDayQ.data,
    spending: spendingQ.data,
    budget: budgetQ.data,
    netWorth: netWorthQ.data,
    subscriptions: subsQ.data,
    attentionGroups: groupAttentionItems(attentionQ.data?.items ?? [], uncatQ.data?.total, overspent),
    bankLinks: ebQ.data?.links ?? [],
    connIssues,
    uncategorizedCount: uncatQ.data?.total ?? 0,
    overspent,
    onConnectionAction,
    onAttentionAction,
    busyKey,
  };

  useBar({
    items: [
      "space",
      {
        key: "add",
        label: canAddTransaction ? "Add Transaction" : "Add Account",
        icon: "plus",
        disabled: !accountsQ.data,
        onPress: () => {
          haptic.select();
          go(canAddTransaction ? "/transactions/new" : "/accounts?add=choose");
        },
      },
    ],
  });

  return (
    <Page title="Home">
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
  lead: {
    gap: 14,
    paddingHorizontal: MARGIN,
    paddingTop: 2,
  },
  pair: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 16,
  },
  figureBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  figureBlockEnd: {
    minWidth: 0,
    gap: 2,
    alignItems: "flex-end",
  },
  netWorthPair: {
    flexShrink: 1,
    maxWidth: "46%",
  },
  netWorthStack: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    paddingTop: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.separator,
  },
  spark: {
    width: 96,
  },
  chart: {
    gap: 6,
  },
  legend: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: -2,
  },
  legendSwatch: {
    width: 14,
    height: 3,
    borderRadius: 1.5,
    marginLeft: 6,
  },
  legendText: {
    fontSize: 12,
    color: C.secondary,
  },
  section: {},
  actionText: {
    fontSize: 15,
    fontWeight: "500",
    color: C.tint,
  },
  plan: {
    paddingHorizontal: MARGIN,
    paddingTop: 6,
    paddingBottom: 4,
    gap: 10,
  },
  planTop: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 12,
  },
  planUsed: {
    flex: 1,
    fontSize: 17,
    color: C.secondary,
    fontVariant: ["tabular-nums"],
  },
  planStrong: {
    color: C.label,
    fontWeight: "600",
  },
  planVariance: {
    fontSize: 17,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  planFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  footNote: {
    fontSize: 13,
    color: C.secondary,
  },
  empty: {
    paddingHorizontal: 24,
    paddingTop: 72,
    paddingBottom: 32,
    alignItems: "center",
    gap: 10,
  },
  emptyTitle: {
    fontSize: 22,
    fontWeight: "600",
    color: C.label,
    marginTop: 6,
  },
  emptyBody: {
    fontSize: 17,
    lineHeight: 23,
    color: C.secondary,
    textAlign: "center",
    maxWidth: 320,
  },
  emptyActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 10,
    marginTop: 14,
  },
  primaryBtn: {
    backgroundColor: C.tint,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
    borderCurve: "continuous",
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 17,
    fontWeight: "600",
  },
  secondaryBtn: {
    backgroundColor: C.fill,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
    borderCurve: "continuous",
  },
  secondaryBtnText: {
    color: C.tint,
    fontSize: 17,
    fontWeight: "600",
  },
  dim: { opacity: 0.55 },
});

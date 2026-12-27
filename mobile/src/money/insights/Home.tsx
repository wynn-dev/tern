import { SymbolView } from "expo-symbols";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import { CategorySheet } from "../category";
import { homeReads } from "../data";
import { transactionTitle } from "../ledger";
import { Page, useBar, useMoney, useRead } from "../native";
import { SpendingPaceChart } from "./charts";
import {
  addDays,
  firstDay,
  formatDate,
  formatMoney,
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
  Transaction,
  TransactionPage,
} from "./types";
import { AccountName, EntryMark, Figure, Item, List, MARGIN, SectionTitle, support, tone, type as typeScale } from "../design";
import {
  Column,
  InlineLoad,
  Lede,
  Meter,
  Overline,
  useThemeInk,
  useWideLayout,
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
  /** The newest few of them, to sort from here. */
  uncategorized: Transaction[];
  accounts: Account[];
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
  const [sorting, sort] = useState<Transaction>();
  const hasAnything =
    data.connIssues.length > 0 ||
    data.attentionGroups.length > 0 ||
    data.uncategorizedCount > 0 ||
    data.overspent.length > 0;

  if (!hasAnything) return null;

  return (
    <View>
      <SectionTitle title="Needs You" style={styles.firstTitle} />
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

        {/* the entries themselves: a tap puts one in its category, without leaving Home */}
        {data.uncategorized.map((entry) => {
          const unit = data.accounts.find((account) => account.id === entry.accountId)?.currency ?? data.currency;
          return (
            <Item
              key={`sort-${entry.id}`}
              leading={<EntryMark category="" uncategorized />}
              title={transactionTitle(entry)}
              titleStyle={{ fontWeight: "500" }}
              subtitle={
                <View style={styles.entryLine}>
                  <Text style={typeScale.subhead}>{formatDate(entry.date)}</Text>
                  <AccountName id={entry.accountId} name={entry.accountName} size={7} style={styles.entryAccount} />
                </View>
              }
              value={formatMoney(entry.amount, unit, { signed: true })}
              valueTone={entry.amount > 0 ? "positive" : "neutral"}
              detail={<Text style={styles.sort}>Categorize</Text>}
              chevron={false}
              label={`${transactionTitle(entry)}, ${formatMoney(entry.amount, unit, { signed: true })}, ${formatDate(entry.date)}, ${entry.accountName}, uncategorized`}
              hint="Chooses its category"
              onPress={() => sort(entry)}
            />
          );
        })}
        {data.uncategorizedCount > data.uncategorized.length ? (
          <Item
            key="uncategorized"
            lines={2}
            title={`All ${data.uncategorizedCount} transactions to categorize`}
            onPress={() => go(transactionsUrl({ uncategorized: true }))}
          />
        ) : null}

        {data.overspent.length === 1 ? (
          <Item
            key="overspent"
            title={data.overspent[0].name}
            lines={2}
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
            lines={2}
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
      {sorting ? <CategorySheet row={sorting} close={() => sort(undefined)} /> : null}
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
              style={[styles.planVariance, { color: plan.over ? tone.negative : tone.positive }]}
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
      // a large change wraps before "in 90 days", which stays whole
      ? `${formatMoney(nwChange, data.currency, { signed: true })} in\u00a090\u00a0days`
      : "Last 90 days";
  // two columns need the room: at larger text sizes each would be too narrow for its figures
  const { fontScale } = useWindowDimensions();
  const wide = useWideLayout() && fontScale < 1.2;

  const chart = byDay ? (
    <View style={styles.chart}>
      <SpendingPaceChart
        data={byDay}
        currency={data.currency}
        goalAmount={data.budget?.goal?.amount ?? null}
        activeDay={scrubDay}
        onActiveDayChange={setScrubDay}
        height={150}
      />
      {pace?.comparable ? (
        <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[styles.legendSwatch, { backgroundColor: ink.accent }]} />
          <Text style={styles.legendText} maxFontSizeMultiplier={1.6}>{`${formatMonthName(byDay.current.month)} so far`}</Text>
          <View style={[styles.legendSwatch, { backgroundColor: ink.prior }]} />
          <Text style={styles.legendText} maxFontSizeMultiplier={1.6}>{formatMonthName(byDay.previous.month)}</Text>
        </View>
      ) : null}
    </View>
  ) : null;

  const spending = (
    <View style={styles.spending}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Opens the spending report"
        onPress={() => {
          haptic.select();
          go(reportUrl("spending", { range: "this-month" }));
        }}
        style={({ pressed }) => [styles.figureBlock, pressed && styles.dim]}
      >
        <Overline>{spentLabel}</Overline>
        <Figure text={shown ? formatMoney(shown.current, data.currency) : "—"} currency={data.currency} size={30} />
        {sentence ? <Lede tone={sentence.tone}>{sentence.text}</Lede> : null}
      </Pressable>
      {chart}
    </View>
  );

  const netWorth = (
    <Item
      title={nwLabel}
      titleStyle={{ fontWeight: "600" }}
      style={styles.netWorth}
      subtitle={<Lede tone={nw?.leftOut.length ? "warn" : undefined} numberOfLines={2}>{nwSentence}</Lede>}
      value={<Figure text={nwLatest === null ? "—" : formatMoney(nwLatest, data.currency)} currency={data.currency} size={22} />}
      hint="Opens the net worth report"
      onPress={() => {
        haptic.select();
        go(reportUrl("net-worth"));
      }}
    />
  );

  // Unfolded, what there is to do stands beside how the month is going, as a list does beside what it opens.
  if (wide) {
    return (
      <View style={styles.wide}>
        <View style={styles.half}>
          <NeedsYouBlock data={data} />
          <UpcomingBlock data={data} />
          <DriversSection data={data} />
        </View>
        <View style={[styles.half, styles.beside]}>
          {spending}
          <PlanSection data={data} />
          {netWorth}
        </View>
      </View>
    );
  }
  return (
    <Column gap={0}>
      <NeedsYouBlock data={data} />
      {spending}
      <PlanSection data={data} />
      {netWorth}
      <UpcomingBlock data={data} />
      <DriversSection data={data} />
    </Column>
  );
}

// ---------------------------------------------------------------------------
// Layout B (comparison only): Home as an agenda. The month's figures are one strip, then what needs you, then what
// is coming and what came through, by day.
// ---------------------------------------------------------------------------

function Cell({ label, text, currency, line, lineTone, onPress }: {
  label: string; text: string; currency: string; line?: string; lineTone?: keyof typeof tone; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[label, text, line].filter(Boolean).join(", ")} onPress={onPress}
      style={({ pressed }) => [styles.cell, pressed && styles.dim]}>
      <Text numberOfLines={1} style={typeScale.footnote}>{label}</Text>
      <Figure text={text} currency={currency} size={20} />
      {line ? <Text numberOfLines={2} style={[typeScale.footnote, lineTone && { color: tone[lineTone] }]}>{line}</Text> : null}
    </Pressable>
  );
}

function AgendaHome({ data }: { data: HomeData }) {
  const { go } = useMoney();
  const recentQ = useRead<TransactionPage>("/transactions?limit=15");
  const { fontScale } = useWindowDimensions();
  const wide = useWideLayout() && fontScale < 1.2;
  const nw = data.netWorth;
  const latest = nw ? netWorthSummary(nw).latest : null;
  const partial = Boolean(nw && (nw.missingRates || nw.leftOut.length > 0));
  const change = nw && !partial && latest !== null && nw.points.length > 1 ? latest - nw.points[0].netWorth : null;
  const byDay = data.spendingByDay;
  const pace = byDay ? homePaceSummary(byDay, Math.max(1, byDay.current.days.length), data.spending?.dataFrom) : null;
  const sentence = pace && byDay ? paceSentence(pace, byDay.previous.month, data.currency) : null;
  const plan = data.budget ? homePlanSummary(data.budget, data.today) : null;
  const upcoming = data.subscriptions ? renewalSummary(data.subscriptions, 4).upcoming : [];

  const strip = (
    <View style={[styles.strip, fontScale >= 1.2 && { flexDirection: "column" }]}>
      <Cell label={`Spent in ${formatMonthName(data.month)}`} text={pace ? formatMoney(pace.current, data.currency) : "—"} currency={data.currency}
        line={sentence?.text} onPress={() => go(reportUrl("spending", { range: "this-month" }))} />
      {plan ? <Cell label={plan.kind === "goal" ? "Monthly goal" : "Monthly plan"} currency={data.currency}
        text={plan.target > 0 ? formatMoney(Math.abs(plan.variance), data.currency) : "None"}
        line={plan.target > 0 ? `${plan.over ? "over" : "left"} of ${formatMoney(plan.target, data.currency)}` : "Set one"}
        lineTone={plan.over ? "negative" : undefined} onPress={() => go(budgetUrl(data.month))} /> : null}
      <Cell label={nw?.leftOut.length ? "Partial net worth" : "Net worth"} text={latest === null ? "—" : formatMoney(latest, data.currency)} currency={data.currency}
        line={change === null ? undefined : `${formatMoney(change, data.currency, { signed: true })} in 90 days`} onPress={() => go(reportUrl("net-worth"))} />
    </View>
  );
  const coming = upcoming.length ? (
    <View>
      <SectionTitle title="Coming Up" onPress={() => go(subscriptionsUrl())} />
      <List>{upcoming.map((item) => <Item key={`${item.id}-${item.date}`} leading={<EntryMark category={item.name} size={38} />} title={item.name}
        subtitle={`${inDaysLabel(item.date, data.today)}, ${formatDate(item.date)}`} value={formatMoney(item.amount, item.currency)}
        chevron={false} onPress={() => go(subscriptionsUrl(item.id))} />)}</List>
    </View>
  ) : null;
  const rows = recentQ.data?.items ?? [];
  const recent = rows.map((entry, index) => {
    const unit = data.accounts.find((account) => account.id === entry.accountId)?.currency ?? data.currency;
    const label = entry.transferId ? "Transfer" : entry.categoryName;
    return (
      <View key={entry.id}>
        {rows[index - 1]?.date !== entry.date ? <SectionTitle title={entry.date === data.today ? "Today" : formatDate(entry.date)} /> : null}
        <Item leading={<EntryMark category={label ?? ""} transfer={!!entry.transferId} uncategorized={!label} />}
          title={transactionTitle(entry)} titleStyle={{ fontWeight: "600" }} chevron={false}
          subtitle={<View style={styles.entryLine}>
            <Text numberOfLines={1} style={[typeScale.subhead, { flexShrink: 1 }, !label && { color: tone.warning }]}>{label ?? "Uncategorized"}</Text>
            <AccountName id={entry.accountId} name={entry.accountName} size={7} style={styles.entryAccount} />
          </View>}
          value={formatMoney(entry.amount, unit, { signed: true })} valueTone={entry.amount > 0 && !entry.transferId ? "positive" : "neutral"}
          onPress={() => go(`/transactions/${entry.id}`)} />
      </View>
    );
  });
  const activity = <View>
    {recentQ.isLoading || recentQ.error ? <InlineLoad error={recentQ.error} retry={() => void recentQ.refetch()} /> : recent}
    {rows.length ? <Item title="All Transactions" onPress={() => go("/transactions")} /> : null}
  </View>;

  if (wide) {
    return <View>
      {strip}
      <View style={styles.wide}>
        <View style={styles.half}>{activity}</View>
        <View style={[styles.half, styles.beside]}><NeedsYouBlock data={data} />{coming}<DriversSection data={data} /></View>
      </View>
    </View>;
  }
  return <Column gap={0}>{strip}<NeedsYouBlock data={data} />{coming}{activity}<DriversSection data={data} /></Column>;
}

// ---------------------------------------------------------------------------
// Home Screen Container
// ---------------------------------------------------------------------------

export function HomeScreen({ through }: { through?: string }) {
  const { go, editEntry, owner, settings, api, followBank, notify, suspended } =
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
  const uncatQ = useRead<TransactionPage>(reads.uncategorized);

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
    uncategorized: uncatQ.data?.items ?? [],
    accounts: accountsQ.data ?? [],
    overspent,
    onConnectionAction,
    onAttentionAction,
    busyKey,
  };

  useBar({
    title: "Home",
    items: [
      "space",
      {
        key: "add",
        label: canAddTransaction ? "Add Transaction" : "Add Account",
        icon: "plus",
        disabled: !accountsQ.data,
        onPress: () => {
          haptic.select();
          canAddTransaction ? editEntry({}) : go("/accounts?add=choose");
        },
      },
    ],
  });

  return (
    <Page>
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
        process.env.EXPO_PUBLIC_MONEY_LAYOUT === "b" ? <AgendaHome data={data} /> : <FinancialBrief data={data} />
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: "row", gap: 16, paddingHorizontal: MARGIN, paddingTop: 6, paddingBottom: 12 },
  cell: { flex: 1, minWidth: 0, gap: 2 },
  spending: {
    gap: 12,
    paddingHorizontal: MARGIN,
    paddingTop: 22,
  },
  figureBlock: {
    gap: 2,
  },
  chart: {
    gap: 6,
  },
  firstTitle: {
    paddingTop: 6,
  },
  netWorth: {
    minHeight: 64,
    marginTop: 18,
  },
  entryLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  entryAccount: {
    fontSize: 14,
    color: C.secondary,
  },
  sort: {
    fontSize: 15,
    fontWeight: "500",
    color: C.tint,
  },
  wide: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  half: {
    flex: 1,
    minWidth: 0,
  },
  beside: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: C.separator,
    paddingBottom: 24,
  },
  legend: {
    flexDirection: "row",
    flexWrap: "wrap",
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
    fontSize: 13,
    color: support,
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
    color: support,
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
    color: support,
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
    color: support,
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

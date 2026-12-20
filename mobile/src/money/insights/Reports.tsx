import { SymbolView } from "expo-symbols";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import { Group, Page, Row, useMoney, useRead } from "../native";
import {
  ComparisonBars,
  DivergingBarsChart,
  GroupedColumnsChart,
  NetWorthTrendChart,
  type ComparisonBarRow,
} from "./charts";
import {
  formatDate,
  formatMoney,
  formatMonth,
  formatPercent,
  formatQuantity,
} from "./format";
import {
  canCompareSpending,
  formatPeriodDates,
  monthPeriod,
  reportApiQuery,
  reportEntryDrill,
  reportQuery,
  spendingComparison,
} from "./logic";
import {
  RANGES,
  REPORTS,
  accountUrl,
  reportUrl,
  transactionsUrl,
  type RangeId,
  type ReportId,
  type ReportSearch,
} from "./routes";
import type {
  Account,
  AccountGroup,
  CashFlowReport,
  IncomeExpenseReport,
  NetWorthAccount,
  NetWorthReport,
  SpendingGroup,
  SpendingReport,
} from "./types";
import {
  ChoiceSheet,
  DateRangeSheet,
  EmptyState,
  FilterButton,
  FilterStrip,
  Hairline,
  InlineLoad,
  NoticeRow,
  SectionHeader,
  Surface,
  TabularText,
  useMenu,
  useThemeInk,
} from "./ui";

const GROUP_LABELS: Record<AccountGroup, string> = {
  cash: "Cash",
  credit: "Credit",
  investments: "Investments",
};

const REPORT_TITLES: Record<ReportId, string> = {
  "net-worth": "Net Worth",
  spending: "Spending",
  "income-expenses": "Income & Expenses",
  "cash-flow": "Cash Flow",
};

function rangeLabel(search: ReportSearch, fallbackPeriod?: string): string {
  if (search.range === "custom" && search.from && search.to) {
    return formatPeriodDates({ from: search.from, to: search.to });
  }
  const preset = RANGES.find((r) => r.id === (search.range ?? "12m"));
  return preset?.label ?? fallbackPeriod ?? "Last 12 months";
}

function accountsLabel(selected: number[] | undefined, eligible: Account[]): string {
  if (!selected || selected.length === 0) return "All accounts";
  if (selected.length === 1) {
    const found = eligible.find((a) => a.id === selected[0]);
    return found?.name ?? "1 account";
  }
  return `${selected.length} accounts`;
}

// ---------------------------------------------------------------------------
// Reports Index (/reports)
// ---------------------------------------------------------------------------

export function ReportsIndexScreen({ search }: { search: ReportSearch }) {
  const { go } = useMoney();
  return (
    <Page title="Reports">
      <Group>
        {REPORTS.map((r) => (
          <Row
            key={r.id}
            icon={
              r.id === "net-worth"
                ? "chart.line.uptrend.xyaxis"
                : r.id === "spending"
                  ? "chart.bar.xaxis"
                  : r.id === "income-expenses"
                    ? "arrow.up.arrow.down"
                    : "water.waves"
            }
            title={r.label}
            subtitle={
              r.id === "net-worth"
                ? "Assets, liabilities and account changes"
                : r.id === "spending"
                  ? "Category groups, comparisons and drills"
                  : r.id === "income-expenses"
                    ? "Monthly income, spending and savings rate"
                    : "Cash inflows, outflows and transfers"
            }
            onPress={() => go(reportUrl(r.id, search))}
          />
        ))}
      </Group>
    </Page>
  );
}

// ---------------------------------------------------------------------------
// 1. Net Worth Report
// ---------------------------------------------------------------------------

function NetWorthView({
  report,
  accounts,
  currency,
}: {
  report: NetWorthReport;
  accounts: Account[];
  currency: string;
}) {
  const { go } = useMoney();
  const [scrubIdx, setScrubIdx] = useState<number | null>(null);

  const hasFxGap = report.missingRates || report.leftOut.length > 0;
  const points = useMemo(
    () => report.points.map((p) => ({ date: p.date, value: p.netWorth })),
    [report.points],
  );
  const firstPt = report.points[0];
  const lastPt = report.points[report.points.length - 1];
  const shownPt =
    scrubIdx !== null && report.points[scrubIdx] ? report.points[scrubIdx] : lastPt;
  const periodChange =
    firstPt && lastPt ? lastPt.netWorth - firstPt.netWorth : null;

  const accountById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts],
  );

  const movers = useMemo(
    () =>
      report.accounts
        .filter((a): a is NetWorthAccount & { change: number } => a.change !== null && a.change !== 0)
        .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
        .slice(0, 5),
    [report.accounts],
  );

  const byGroup = useMemo(() => {
    const order: AccountGroup[] = ["cash", "investments", "credit"];
    return order
      .map((g) => ({
        group: g,
        label: GROUP_LABELS[g],
        items: report.accounts.filter((a) => a.group === g),
      }))
      .filter((section) => section.items.length > 0);
  }, [report.accounts]);

  const leftOutNative = useMemo(() => {
    const map = new Map<string, number>();
    for (const acc of report.accounts) {
      if (acc.end !== null) continue;
      const raw = accountById.get(acc.id);
      if (raw) map.set(raw.currency, (map.get(raw.currency) ?? 0) + raw.balance);
    }
    return [...map.entries()];
  }, [report.accounts, accountById]);

  const allMissingFx =
    hasFxGap &&
    report.accounts.length > 0 &&
    report.accounts.every((a) => a.end === null);

  const openAccount = (id: number) =>
    go(accountUrl(id, { from: report.from, to: report.to }));

  const chartCard = (
    <Surface>
      <View style={styles.cardHead}>
        <View style={styles.headTop}>
          <Text style={styles.kicker}>
            {scrubIdx !== null && shownPt
              ? formatDate(shownPt.date).toUpperCase()
              : hasFxGap
                ? `CONVERTED  ${formatPeriodDates(report)}`.toUpperCase()
                : formatPeriodDates(report).toUpperCase()}
          </Text>
          {scrubIdx !== null ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setScrubIdx(null)}
              hitSlop={8}
            >
              <Text style={styles.linkSm}>Reset</Text>
            </Pressable>
          ) : null}
        </View>
        <TabularText style={styles.heroNum}>
          {allMissingFx
            ? leftOutNative.length === 1
              ? formatMoney(leftOutNative[0][1], leftOutNative[0][0])
              : "Missing FX rates"
            : shownPt
              ? formatMoney(shownPt.netWorth, currency)
              : "—"}
        </TabularText>
        {!allMissingFx && scrubIdx === null && periodChange !== null ? (
          <Text
            style={[
              styles.subLine,
              periodChange >= 0 ? { color: C.green } : { color: C.red },
            ]}
          >
            {formatMoney(periodChange, currency, { signed: true })} in period
          </Text>
        ) : !allMissingFx && shownPt ? (
          <Text style={styles.subLine}>
            {`Assets ${formatMoney(shownPt.assets, currency)}  Liabilities ${formatMoney(shownPt.liabilities, currency)}`}
          </Text>
        ) : null}
      </View>

      {hasFxGap ? (
        <>
          <Hairline />
          <NoticeRow
            tone="warning"
            text={
              report.leftOut.length > 0
                ? `Missing exchange rates for ${report.leftOut.join(", ")}. Those balances are left out of converted totals.`
                : "Some foreign-currency accounts have no exchange rate and are left out of totals."
            }
          />
          {leftOutNative.length > 0 ? (
            <View style={styles.nativeStrip}>
              {leftOutNative.map(([code, total]) => (
                <Text key={code} style={styles.nativeChip}>
                  {`${code}: ${formatMoney(total, code)}`}
                </Text>
              ))}
            </View>
          ) : null}
        </>
      ) : null}

      {!hasFxGap && points.length > 1 ? (
        <View style={styles.chartPad}>
          <NetWorthTrendChart
            points={points}
            currency={currency}
            activeIndex={scrubIdx}
            onActiveIndexChange={setScrubIdx}
          />
        </View>
      ) : null}

      {lastPt ? (
        <>
          <Hairline />
          <View style={styles.biStats}>
            <View style={styles.biCell}>
              <Text style={styles.biLabel}>Assets</Text>
              <TabularText style={styles.biVal}>
                {formatMoney(lastPt.assets, currency)}
              </TabularText>
            </View>
            <View style={[styles.biCell, styles.biBorder]}>
              <Text style={styles.biLabel}>Liabilities</Text>
              <TabularText style={styles.biVal}>
                {formatMoney(lastPt.liabilities, currency)}
              </TabularText>
            </View>
          </View>
        </>
      ) : null}
    </Surface>
  );

  const moversCard =
    movers.length > 0 ? (
      <Group title="Largest Movements">
        {movers.map((acc) => (
          <Row
            key={acc.id}
            title={acc.name}
            subtitle={
              acc.end !== null
                ? `Now ${formatMoney(acc.end, currency)}`
                : "Missing rate"
            }
            value={
              <TabularText
                style={[
                  styles.valBold,
                  acc.change >= 0 ? { color: C.green } : { color: C.red },
                ]}
              >
                {formatMoney(acc.change, currency, { signed: true })}
              </TabularText>
            }
            onPress={() => openAccount(acc.id)}
          />
        ))}
      </Group>
    ) : null;

  const accountGroups = byGroup.map((section) => (
    <Group key={section.group} title={section.label}>
      {section.items.map((acc) => {
        const raw = accountById.get(acc.id);
        const fxNote = acc.endConversion
          ? `${formatMoney(acc.endConversion.amount, acc.currency)} at ${formatQuantity(acc.endConversion.rate, 4)}`
          : acc.end === null
            ? raw
              ? `${formatMoney(raw.balance, raw.currency)} (no rate)`
              : "No exchange rate"
            : acc.change !== null
              ? `${formatMoney(acc.change, currency, { signed: true })} in period`
              : undefined;

        return (
          <Row
            key={acc.id}
            title={acc.name}
            subtitle={fxNote}
            value={
              acc.end !== null ? (
                <TabularText style={styles.valBold}>
                  {formatMoney(acc.end, currency)}
                </TabularText>
              ) : raw ? (
                <TabularText style={styles.val}>
                  {formatMoney(raw.balance, raw.currency)}
                </TabularText>
              ) : (
                "—"
              )
            }
            onPress={() => openAccount(acc.id)}
          />
        );
      })}
    </Group>
  ));

  return (
    <View style={{ gap: 20 }}>
      {chartCard}
      {moversCard}
      {accountGroups}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 2. Spending Report
// ---------------------------------------------------------------------------

function SpendingView({
  report,
  accountIds,
  currency,
}: {
  report: SpendingReport;
  accountIds?: number[];
  currency: string;
}) {
  const { go } = useMoney();
  const ink = useThemeInk();
  const [openGroupId, setOpenGroupId] = useState<number | "uncat" | null>(null);
  const [sortBy, setSortBy] = useState<"amount" | "change">("amount");

  const comparable = canCompareSpending(report);
  const cmp = spendingComparison(report);
  const avgPerMonth = report.months > 0 ? Math.round(report.total / report.months) : report.total;

  const activeGroup: SpendingGroup | null = useMemo(() => {
    if (openGroupId === null) return null;
    return (
      report.groups.find((g) =>
        openGroupId === "uncat" ? g.groupId === null : g.groupId === openGroupId,
      ) ?? null
    );
  }, [report.groups, openGroupId]);

  const rows: ComparisonBarRow[] = useMemo(() => {
    if (activeGroup) {
      const sorted = [...activeGroup.categories].sort((a, b) =>
        sortBy === "change" && comparable
          ? Math.abs(b.amount - b.previous) - Math.abs(a.amount - a.previous)
          : Math.abs(b.amount) - Math.abs(a.amount),
      );
      return sorted.map((cat) => {
        const delta = comparable ? cat.amount - cat.previous : null;
        return {
          id: String(cat.categoryId ?? "uncat"),
          label: cat.name,
          amount: cat.amount,
          prior: comparable ? cat.previous : null,
          subtitle:
            delta !== null
              ? `${formatMoney(delta, currency, { signed: true })} vs prior`
              : undefined,
          onPress: () => {
            if (cat.categoryId === null) {
              go(
                transactionsUrl({
                  scope: "spending",
                  from: report.from,
                  to: report.to,
                  uncategorized: true,
                  accountIds,
                }),
              );
            } else {
              go(
                transactionsUrl(
                  reportEntryDrill("spending", report, accountIds, cat.categoryId),
                ),
              );
            }
          },
        };
      });
    }

    const sorted = [...report.groups].sort((a, b) =>
      sortBy === "change" && comparable
        ? Math.abs(b.amount - b.previous) - Math.abs(a.amount - a.previous)
        : Math.abs(b.amount) - Math.abs(a.amount),
    );

    return sorted.map((group) => {
      const delta = comparable ? group.amount - group.previous : null;
      return {
        id: String(group.groupId ?? "uncat"),
        label: group.name,
        amount: group.amount,
        prior: comparable ? group.previous : null,
        subtitle:
          delta !== null
            ? `${formatMoney(delta, currency, { signed: true })} vs prior`
            : `${group.categories.length} ${group.categories.length === 1 ? "category" : "categories"}`,
        onPress: () => {
          if (group.groupId === null && group.categories.length <= 1) {
            go(
              transactionsUrl({
                scope: "spending",
                from: report.from,
                to: report.to,
                uncategorized: true,
                accountIds,
              }),
            );
          } else {
            setOpenGroupId(group.groupId === null ? "uncat" : group.groupId);
          }
        },
      };
    });
  }, [activeGroup, report, comparable, sortBy, currency, accountIds, go]);

  return (
    <View style={{ gap: 20 }}>
      <Surface>
        <View style={styles.cardHead}>
          <Text style={styles.kicker}>
            {formatPeriodDates(report).toUpperCase()}
          </Text>
          <TabularText style={styles.heroNum}>
            {formatMoney(
              activeGroup ? activeGroup.amount : report.total,
              currency,
            )}
          </TabularText>
          {!activeGroup && cmp ? (
            (() => {
              const diff = report.total - report.previousTotal;
              const ratio =
                report.previousTotal > 0 ? diff / report.previousTotal : null;
              return (
                <Text
                  style={[
                    styles.subLine,
                    diff <= 0 ? { color: ink.green } : { color: ink.orange },
                  ]}
                >
                  {`${formatMoney(diff, currency, { signed: true })}${
                    ratio !== null
                      ? ` (${formatPercent(ratio, { signed: true })})`
                      : ""
                  } vs prior period`}
                </Text>
              );
            })()
          ) : activeGroup ? (
            <Text style={styles.subLine}>
              {`${activeGroup.name} (${report.total > 0 ? formatPercent(activeGroup.amount / report.total) : "0%"})`}
            </Text>
          ) : null}
        </View>

        <Hairline />

        <View style={styles.biStats}>
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              go(
                transactionsUrl(
                  reportEntryDrill("spending", report, accountIds),
                ),
              )
            }
            style={({ pressed }) => [
              styles.biCell,
              pressed && { backgroundColor: C.selected },
            ]}
          >
            <Text style={styles.biLabel}>Monthly avg</Text>
            <TabularText style={styles.biVal}>
              {formatMoney(avgPerMonth, currency)}
            </TabularText>
          </Pressable>
          <View style={[styles.biCell, styles.biBorder]}>
            {comparable ? (
              <>
                <Text style={styles.biLabel}>Prior period</Text>
                <TabularText style={styles.biVal}>
                  {formatMoney(report.previousTotal, currency)}
                </TabularText>
              </>
            ) : report.groups[0] ? (
              <>
                <Text style={styles.biLabel}>Top group</Text>
                <TabularText style={styles.biVal}>
                  {`${report.groups[0].name} (${report.total > 0 ? formatPercent(report.groups[0].amount / report.total) : "0%"})`}
                </TabularText>
              </>
            ) : (
              <>
                <Text style={styles.biLabel}>Prior period</Text>
                <TabularText style={styles.biVal}>—</TabularText>
              </>
            )}
          </View>
        </View>
      </Surface>

      {activeGroup ? (
        <Surface>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptic.select();
              setOpenGroupId(null);
            }}
            style={({ pressed }) => [
              styles.backBanner,
              pressed && { backgroundColor: C.selected },
            ]}
          >
            <SymbolView
              name="chevron.left"
              size={14}
              weight="semibold"
              tintColor={C.tint}
            />
            <Text style={styles.linkSm}>All Groups</Text>
            <Text style={styles.backBannerTitle}>{activeGroup.name}</Text>
          </Pressable>
        </Surface>
      ) : null}

      <View style={{ gap: 8 }}>
        <SectionHeader
          title={activeGroup ? "Categories" : "Groups"}
          actionLabel={
            comparable
              ? sortBy === "amount"
                ? "Sort by change"
                : "Sort by amount"
              : undefined
          }
          onAction={
            comparable
              ? () => setSortBy((s) => (s === "amount" ? "change" : "amount"))
              : undefined
          }
        />
        {rows.length > 0 ? (
          <Surface>
            <ComparisonBars rows={rows} currency={currency} />
          </Surface>
        ) : (
          <EmptyState
            icon="chart.bar"
            title="No spending in this period"
            message="Try widening the date range or account filter."
          />
        )}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 3. Income & Expenses Report
// ---------------------------------------------------------------------------

function IncomeExpensesView({
  report,
  accountIds,
  currency,
}: {
  report: IncomeExpenseReport;
  accountIds?: number[];
  currency: string;
}) {
  const { go } = useMoney();
  const openMenu = useMenu();
  const [scrubIdx, setScrubIdx] = useState<number | null>(null);

  const totals = useMemo(() => {
    let income = 0;
    let expenses = 0;
    for (const m of report.months) {
      income += m.income;
      expenses += m.expenses;
    }
    const net = income - expenses;
    return {
      income,
      expenses,
      net,
      savingsRate: income > 0 ? net / income : null,
    };
  }, [report.months]);

  const activeMonth =
    scrubIdx !== null && report.months[scrubIdx] ? report.months[scrubIdx] : null;
  const shownNet = activeMonth ? activeMonth.net : totals.net;
  const shownInc = activeMonth ? activeMonth.income : totals.income;
  const shownExp = activeMonth ? activeMonth.expenses : totals.expenses;
  const shownRate = activeMonth ? activeMonth.savingsRate : totals.savingsRate;

  const openMonthMenu = (month: string) => {
    const period = monthPeriod(report, month);
    openMenu({
      title: formatMonth(month),
      options: [
        {
          label: "View Income",
          onPress: () =>
            go(
              transactionsUrl(
                reportEntryDrill("income", period, accountIds),
              ),
            ),
        },
        {
          label: "View Expenses",
          onPress: () =>
            go(
              transactionsUrl(
                reportEntryDrill("spending", period, accountIds),
              ),
            ),
        },
      ],
    });
  };

  return (
    <View style={{ gap: 20 }}>
      <Surface>
        <View style={styles.cardHead}>
          <View style={styles.headTop}>
            <Text style={styles.kicker}>
              {activeMonth
                ? formatMonth(activeMonth.month).toUpperCase()
                : formatPeriodDates(report).toUpperCase()}
            </Text>
            {activeMonth ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setScrubIdx(null)}
                hitSlop={8}
              >
                <Text style={styles.linkSm}>Reset</Text>
              </Pressable>
            ) : null}
          </View>
          <TabularText
            style={[
              styles.heroNum,
              shownNet >= 0 ? { color: C.green } : { color: C.red },
            ]}
          >
            {formatMoney(shownNet, currency, { signed: true })}
          </TabularText>
          <Text style={styles.subLine}>
            {shownRate !== null
              ? `Savings rate ${formatPercent(shownRate)}`
              : "Net savings"}
          </Text>
        </View>

        {report.months.length > 0 ? (
          <View style={styles.chartPad}>
            <GroupedColumnsChart
              months={report.months}
              currency={currency}
              activeIndex={scrubIdx}
              onActiveIndexChange={setScrubIdx}
            />
          </View>
        ) : null}

        <Hairline />
        <View style={styles.biStats}>
          <View style={styles.biCell}>
            <Text style={styles.biLabel}>Income</Text>
            <TabularText style={[styles.biVal, { color: C.green }]}>
              {formatMoney(shownInc, currency)}
            </TabularText>
          </View>
          <View style={[styles.biCell, styles.biBorder]}>
            <Text style={styles.biLabel}>Expenses</Text>
            <TabularText style={styles.biVal}>
              {formatMoney(shownExp, currency)}
            </TabularText>
          </View>
        </View>
      </Surface>

      {report.months.length > 0 ? (
        <Group title="By Month">
          {[...report.months].reverse().map((m) => (
            <Row
              key={m.month}
              title={formatMonth(m.month)}
              subtitle={`In ${formatMoney(m.income, currency)}   Out ${formatMoney(m.expenses, currency)}`}
              value={
                <TabularText
                  style={[
                    styles.valBold,
                    m.net >= 0 ? { color: C.green } : { color: C.red },
                  ]}
                >
                  {formatMoney(m.net, currency, { signed: true })}
                </TabularText>
              }
              onPress={() => openMonthMenu(m.month)}
            />
          ))}
        </Group>
      ) : (
        <EmptyState
          icon="arrow.up.arrow.down"
          title="No income or expenses"
          message="No transactions match this range."
        />
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 4. Cash Flow Report
// ---------------------------------------------------------------------------

function CashFlowView({
  report,
  accountIds,
  currency,
}: {
  report: CashFlowReport;
  accountIds?: number[];
  currency: string;
}) {
  const { go } = useMoney();
  const [scrubIdx, setScrubIdx] = useState<number | null>(null);

  const totals = useMemo(() => {
    let inflow = 0;
    let outflow = 0;
    let transfers = 0;
    for (const m of report.months) {
      inflow += m.inflow;
      outflow += m.outflow;
      transfers += m.transfers;
    }
    const starting = report.months[0]?.starting ?? 0;
    const ending = report.months[report.months.length - 1]?.ending ?? starting;
    return {
      inflow,
      outflow,
      transfers,
      net: inflow - outflow + transfers,
      starting,
      ending,
    };
  }, [report.months]);

  const active =
    scrubIdx !== null && report.months[scrubIdx] ? report.months[scrubIdx] : null;
  const shown = active ?? totals;

  return (
    <View style={{ gap: 20 }}>
      <Surface>
        <View style={styles.cardHead}>
          <View style={styles.headTop}>
            <Text style={styles.kicker}>
              {active
                ? formatMonth(active.month).toUpperCase()
                : formatPeriodDates(report).toUpperCase()}
            </Text>
            {active ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setScrubIdx(null)}
                hitSlop={8}
              >
                <Text style={styles.linkSm}>Reset</Text>
              </Pressable>
            ) : null}
          </View>
          <TabularText
            style={[
              styles.heroNum,
              shown.net >= 0 ? { color: C.green } : { color: C.red },
            ]}
          >
            {formatMoney(shown.net, currency, { signed: true })}
          </TabularText>
          <Text style={styles.subLine}>
            {`${formatMoney(shown.starting, currency)} → ${formatMoney(shown.ending, currency)}`}
          </Text>
        </View>

        {report.months.length > 0 ? (
          <View style={styles.chartPad}>
            <DivergingBarsChart
              months={report.months}
              currency={currency}
              activeIndex={scrubIdx}
              onActiveIndexChange={setScrubIdx}
            />
          </View>
        ) : null}

        <Hairline />
        <View style={styles.biStats}>
          <View style={styles.biCell}>
            <Text style={styles.biLabel}>Inflow</Text>
            <TabularText style={[styles.biVal, { color: C.green }]}>
              {formatMoney(shown.inflow, currency)}
            </TabularText>
          </View>
          <View style={[styles.biCell, styles.biBorder]}>
            <Text style={styles.biLabel}>Outflow</Text>
            <TabularText style={styles.biVal}>
              {formatMoney(shown.outflow, currency)}
            </TabularText>
          </View>
          <View style={[styles.biCell, styles.biBorder]}>
            <Text style={styles.biLabel}>Transfers</Text>
            <TabularText style={styles.biVal}>
              {formatMoney(shown.transfers, currency, { signed: true })}
            </TabularText>
          </View>
        </View>
      </Surface>

      {report.months.length > 0 ? (
        <Group title="By Month">
          {[...report.months].reverse().map((m) => (
            <Row
              key={m.month}
              title={formatMonth(m.month)}
              subtitle={`In ${formatMoney(m.inflow, currency)}   Out ${formatMoney(m.outflow, currency)}`}
              value={
                <TabularText
                  style={[
                    styles.valBold,
                    m.net >= 0 ? { color: C.green } : { color: C.red },
                  ]}
                >
                  {formatMoney(m.net, currency, { signed: true })}
                </TabularText>
              }
              onPress={() =>
                go(
                  transactionsUrl(
                    reportEntryDrill("cash", monthPeriod(report, m.month), accountIds),
                  ),
                )
              }
            />
          ))}
        </Group>
      ) : (
        <EmptyState
          icon="water.waves"
          title="No cash flow in this period"
          message="Cash flow covers checking, savings and cash accounts."
        />
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Unified Report Screen Wrapper
// ---------------------------------------------------------------------------

export function ReportScreen({
  reportId,
  search,
}: {
  reportId: ReportId;
  search: ReportSearch;
}) {
  const { go, settings } = useMoney();
  const currency = settings.currency || "GBP";
  const [showDateSheet, setShowDateSheet] = useState(false);
  const [showAccountsSheet, setShowAccountsSheet] = useState(false);

  const accountsQ = useRead<Account[]>("/accounts");
  const allAccounts = accountsQ.data ?? [];
  const eligibleAccounts = useMemo(() => {
    if (reportId === "cash-flow") {
      return allAccounts.filter(
        (a) => a.type === "checking" || a.type === "savings" || a.type === "cash",
      );
    }
    return allAccounts;
  }, [allAccounts, reportId]);

  const query = useMemo(() => reportQuery(search), [search]);
  const selectedIds = search.accounts ?? [];
  const ineligibleSelection =
    reportId === "cash-flow" &&
    selectedIds.length > 0 &&
    !selectedIds.some((id) => eligibleAccounts.some((a) => a.id === id));

  const apiPath = ineligibleSelection
    ? null
    : `/reports/${reportId}${reportApiQuery(query)}`;

  const nwQ = useRead<NetWorthReport>(reportId === "net-worth" ? apiPath : null, {
    keepPrevious: true,
  });
  const spendQ = useRead<SpendingReport>(reportId === "spending" ? apiPath : null, {
    keepPrevious: true,
  });
  const ieQ = useRead<IncomeExpenseReport>(
    reportId === "income-expenses" ? apiPath : null,
    { keepPrevious: true },
  );
  const cfQ = useRead<CashFlowReport>(reportId === "cash-flow" ? apiPath : null, {
    keepPrevious: true,
  });

  const activeQ =
    reportId === "net-worth"
      ? nwQ
      : reportId === "spending"
        ? spendQ
        : reportId === "income-expenses"
          ? ieQ
          : cfQ;

  const updateSearch = (next: ReportSearch) => {
    go(reportUrl(reportId, next), { replace: true });
  };

  return (
    <Page title={REPORT_TITLES[reportId]}>
      <FilterStrip>
        <FilterButton
          label="Date range"
          icon="calendar"
          value={rangeLabel(search)}
          active={Boolean(search.range && search.range !== "12m")}
          onPress={() => setShowDateSheet(true)}
        />
        <FilterButton
          label="Accounts"
          icon="building.columns"
          value={accountsLabel(search.accounts, eligibleAccounts)}
          active={selectedIds.length > 0}
          onPress={() => setShowAccountsSheet(true)}
        />
      </FilterStrip>

      {ineligibleSelection ? (
        <EmptyState
          icon="building.columns"
          title="No cash accounts selected"
          message="Cash flow tracks checking, savings and cash accounts."
          actionLabel="Show All Cash Accounts"
          onAction={() => updateSearch({ ...search, accounts: undefined })}
        />
      ) : activeQ.isLoading && !activeQ.data ? (
        <InlineLoad />
      ) : activeQ.error ? (
        <InlineLoad
          error={activeQ.error}
          retry={() => void activeQ.refetch()}
        />
      ) : reportId === "net-worth" && nwQ.data ? (
        <NetWorthView
          report={nwQ.data}
          accounts={allAccounts}
          currency={currency}
        />
      ) : reportId === "spending" && spendQ.data ? (
        <SpendingView
          report={spendQ.data}
          accountIds={search.accounts}
          currency={currency}
        />
      ) : reportId === "income-expenses" && ieQ.data ? (
        <IncomeExpensesView
          report={ieQ.data}
          accountIds={search.accounts}
          currency={currency}
        />
      ) : reportId === "cash-flow" && cfQ.data ? (
        <CashFlowView
          report={cfQ.data}
          accountIds={search.accounts}
          currency={currency}
        />
      ) : null}

      {showDateSheet ? (
        <DateRangeSheet<RangeId>
          presets={RANGES.map((r) => ({ value: r.id, label: r.label }))}
          activePreset={
            search.range === "custom" ? "custom" : (search.range ?? "12m")
          }
          from={query.from ?? "2025-01-01"}
          to={query.to ?? "2026-01-01"}
          onSelectPreset={(range) =>
            updateSearch({
              ...search,
              range,
              from: undefined,
              to: undefined,
            })
          }
          onSelectCustom={(from, to) =>
            updateSearch({
              ...search,
              range: "custom",
              from,
              to,
            })
          }
          onClose={() => setShowDateSheet(false)}
        />
      ) : null}

      {showAccountsSheet ? (
        <ChoiceSheet
          title="Accounts"
          multiple
          allLabel={
            reportId === "cash-flow" ? "All cash accounts" : "All accounts"
          }
          items={eligibleAccounts.map((a) => ({
            value: String(a.id),
            label: a.name,
            subtitle: formatMoney(a.balance, a.currency),
          }))}
          selected={selectedIds.map(String)}
          onSelect={(vals) =>
            updateSearch({
              ...search,
              accounts: vals.length > 0 ? vals.map(Number) : undefined,
            })
          }
          onClose={() => setShowAccountsSheet(false)}
        />
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  wideSplit: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 20,
  },
  cardHead: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 10,
    gap: 4,
  },
  headTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  kicker: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.4,
    color: C.secondary,
  },
  heroNum: {
    fontSize: 32,
    fontWeight: "700",
    letterSpacing: -0.8,
    color: C.label,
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
  biStats: {
    flexDirection: "row",
  },
  biCell: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
  },
  biBorder: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: C.separator,
  },
  biLabel: {
    fontSize: 12,
    color: C.secondary,
  },
  biVal: {
    fontSize: 16,
    fontWeight: "600",
    color: C.label,
  },
  val: {
    fontSize: 16,
    color: C.secondary,
  },
  valBold: {
    fontSize: 16,
    fontWeight: "600",
    color: C.label,
  },
  nativeStrip: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 18,
    paddingBottom: 14,
  },
  nativeChip: {
    fontSize: 13,
    fontWeight: "600",
    color: C.label,
    backgroundColor: C.selected,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderCurve: "continuous",
    fontVariant: ["tabular-nums"],
  },
  backBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  backBannerTitle: {
    flex: 1,
    textAlign: "right",
    fontSize: 15,
    fontWeight: "600",
    color: C.label,
  },
});

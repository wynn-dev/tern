import { SymbolView } from "expo-symbols";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type ColorValue } from "react-native";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import { Figure, Item, List, MARGIN, SectionTitle, support, tone, type as typeScale } from "../design";
import { Page, useBar, useMoney, useRead } from "../native";
import {
  ComparisonBars,
  DivergingBarsChart,
  GroupedColumnsChart,
  NetWorthTrendChart,
  type ComparisonBarRow,
} from "./charts";
import {
  addMonths,
  currentMonth,
  firstDay,
  formatDate,
  formatMoney,
  formatMonth,
  formatPercent,
  formatQuantity,
  today,
} from "./format";
import {
  canCompareSpending,
  formatPeriodDates,
  monthPeriod,
  netWorthSummary,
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
  InlineLoad,
  Lede,
  NoticeRow,
  Overline,
  useMenu,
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
// Shared report lead: what the period is, one figure, one sentence.
// ---------------------------------------------------------------------------

function ReportLead({
  overline,
  figure,
  currency,
  figureColor,
  sentence,
  sentenceTone,
  onClear,
}: {
  overline: string;
  figure: string;
  currency: string;
  figureColor?: ColorValue;
  sentence?: ReactNode;
  sentenceTone?: "good" | "warn" | "bad";
  onClear?: () => void;
}) {
  return (
    <View style={styles.lead}>
      <View style={styles.overlineRow}>
        <Overline>{overline}</Overline>
        {onClear ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show the whole period"
            hitSlop={10}
            onPress={() => {
              haptic.select();
              onClear();
            }}
          >
            <Text style={styles.clear}>Whole Period</Text>
          </Pressable>
        ) : null}
      </View>
      <Figure text={figure} currency={currency} color={figureColor} />
      {sentence ? <Lede tone={sentenceTone}>{sentence}</Lede> : null}
    </View>
  );
}

const moneyTone = (amount: number): "positive" | "negative" =>
  amount >= 0 ? "positive" : "negative";

// ---------------------------------------------------------------------------
// Reports Index (/reports)
// ---------------------------------------------------------------------------

const REPORT_ICONS: Record<ReportId, "chart.line.uptrend.xyaxis" | "chart.bar.xaxis" | "arrow.up.arrow.down" | "water.waves"> = {
  "net-worth": "chart.line.uptrend.xyaxis",
  spending: "chart.bar.xaxis",
  "income-expenses": "arrow.up.arrow.down",
  "cash-flow": "water.waves",
};

const REPORT_SUBTITLES: Record<ReportId, string> = {
  "net-worth": "What you own and owe over time",
  spending: "Where the money went",
  "income-expenses": "What came in, what went out",
  "cash-flow": "Money through your cash accounts",
};

export function ReportsIndexScreen({ search }: { search: ReportSearch }) {
  const { go } = useMoney();
  useBar({ title: "Reports" });
  return (
    <Page>
      <List>
        {REPORTS.map((r) => (
          <Item
            key={r.id}
            icon={REPORT_ICONS[r.id]}
            title={r.label}
            subtitle={REPORT_SUBTITLES[r.id]}
            chevron
            onPress={() => go(reportUrl(r.id, search))}
          />
        ))}
      </List>
    </Page>
  );
}

// ---------------------------------------------------------------------------
// 1. Net Worth Report
// ---------------------------------------------------------------------------

function NetWorthView({
  report,
  currency,
}: {
  report: NetWorthReport;
  currency: string;
}) {
  const { go } = useMoney();
  const [scrubIdx, setScrubIdx] = useState<number | null>(null);

  const hasFxGap = report.missingRates || report.leftOut.length > 0;
  const points = useMemo(
    () => report.points.map((p) => ({ date: p.date, value: p.netWorth })),
    [report.points],
  );
  const lastPt = report.points[report.points.length - 1];
  const shownPt =
    scrubIdx !== null && report.points[scrubIdx] ? report.points[scrubIdx] : lastPt;
  const { latest, change: periodChange } = netWorthSummary(report);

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

  const allMissingFx = hasFxGap && latest === null;
  const scrubbing = scrubIdx !== null && Boolean(shownPt);

  const openAccount = (id: number) =>
    go(accountUrl(id, { from: report.from, to: report.to }));

  return (
    <View>
      {allMissingFx ? (
        <View style={styles.lead}>
          <Overline>{formatPeriodDates(report)}</Overline>
          <Text style={[typeScale.title, { color: C.label }]}>Missing FX rates</Text>
        </View>
      ) : (
        <ReportLead
          overline={
            scrubbing && shownPt
              ? formatDate(shownPt.date)
              : hasFxGap
                ? `Converted, ${formatPeriodDates(report)}`
                : formatPeriodDates(report)
          }
          figure={shownPt ? formatMoney(shownPt.netWorth, currency) : "—"}
          currency={currency}
          sentence={
            scrubbing && shownPt && lastPt
              ? `${formatMoney(lastPt.netWorth - shownPt.netWorth, currency, { signed: true })} since then`
              : periodChange !== null
                ? `${formatMoney(periodChange, currency, { signed: true })} over the period`
                : undefined
          }
          sentenceTone={
            scrubbing && shownPt && lastPt
              ? lastPt.netWorth >= shownPt.netWorth
                ? "good"
                : "bad"
              : periodChange === null
                ? undefined
                : periodChange >= 0
                  ? "good"
                  : "bad"
          }
          onClear={scrubbing ? () => setScrubIdx(null) : undefined}
        />
      )}

      {hasFxGap ? (
        <NoticeRow
          tone="warning"
          text={
            report.leftOut.length > 0
              ? `Missing exchange rates for ${report.leftOut.join(", ")}. Those balances are left out of converted totals.`
              : "Some historical exchange rates are missing. The closing total includes all accounts."
          }
        />
      ) : null}

      {!hasFxGap && points.length > 1 ? (
        <View style={styles.chart}>
          <NetWorthTrendChart
            points={points}
            currency={currency}
            activeIndex={scrubIdx}
            onActiveIndexChange={setScrubIdx}
          />
        </View>
      ) : null}

      {shownPt && !allMissingFx ? (
        <List style={styles.afterChart}>
          <Item title="Assets" value={formatMoney(shownPt.assets, currency)} />
          <Item title="Liabilities" value={formatMoney(shownPt.liabilities, currency)} />
        </List>
      ) : null}

      {movers.length > 0 ? (
        <>
          <SectionTitle title="Largest Movements" />
          <List>
            {movers.map((acc) => (
              <Item
                key={acc.id}
                title={acc.name}
                subtitle={
                  acc.end !== null
                    ? `Closing balance ${formatMoney(acc.end, currency)}`
                    : "Missing rate"
                }
                value={formatMoney(acc.change, currency, { signed: true })}
                valueTone={moneyTone(acc.change)}
                chevron
                onPress={() => openAccount(acc.id)}
              />
            ))}
          </List>
        </>
      ) : null}

      {byGroup.map((section) => (
        <View key={section.group}>
          <SectionTitle title={section.label} />
          <List>
            {section.items.map((acc) => {
              const fxNote = acc.endConversion
                ? `${formatMoney(acc.endConversion.amount, acc.currency)} at ${formatQuantity(acc.endConversion.rate, 4)}`
                : acc.end === null
                  ? "No closing exchange rate"
                  : acc.change !== null
                    ? `${formatMoney(acc.change, currency, { signed: true })} in period`
                    : undefined;
              return (
                <Item
                  key={acc.id}
                  title={acc.name}
                  subtitle={fxNote}
                  value={acc.end !== null ? formatMoney(acc.end, currency) : "—"}
                  chevron
                  onPress={() => openAccount(acc.id)}
                />
              );
            })}
          </List>
        </View>
      ))}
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
  sortBy,
}: {
  report: SpendingReport;
  accountIds?: number[];
  currency: string;
  sortBy: "amount" | "change";
}) {
  const { go } = useMoney();
  const [openGroupId, setOpenGroupId] = useState<number | "uncat" | null>(null);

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
    const change = (amount: number, previous: number) =>
      comparable ? amount - previous : null;
    const describe = (delta: number | null, fallback?: string) =>
      delta === null
        ? fallback
        : delta === 0
          ? "Same as before"
          : `${formatMoney(Math.abs(delta), currency)} ${delta > 0 ? "more" : "less"} than before`;

    if (activeGroup) {
      const sorted = [...activeGroup.categories].sort((a, b) =>
        sortBy === "change" && comparable
          ? Math.abs(b.amount - b.previous) - Math.abs(a.amount - a.previous)
          : Math.abs(b.amount) - Math.abs(a.amount),
      );
      return sorted.map((cat) => ({
        id: String(cat.categoryId ?? "uncat"),
        label: cat.name,
        amount: cat.amount,
        prior: comparable ? cat.previous : null,
        subtitle: describe(change(cat.amount, cat.previous)),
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
      }));
    }

    const sorted = [...report.groups].sort((a, b) =>
      sortBy === "change" && comparable
        ? Math.abs(b.amount - b.previous) - Math.abs(a.amount - a.previous)
        : Math.abs(b.amount) - Math.abs(a.amount),
    );

    return sorted.map((group) => ({
      id: String(group.groupId ?? "uncat"),
      label: group.name,
      amount: group.amount,
      prior: comparable ? group.previous : null,
      subtitle: describe(
        change(group.amount, group.previous),
        `${group.categories.length} ${group.categories.length === 1 ? "category" : "categories"}`,
      ),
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
    }));
  }, [activeGroup, report, comparable, sortBy, currency, accountIds, go]);

  const diff = report.total - report.previousTotal;
  const ratio = report.previousTotal > 0 ? diff / report.previousTotal : null;
  const share = (amount: number) =>
    report.total > 0 ? formatPercent(amount / report.total) : "0%";

  return (
    <View>
      {activeGroup ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to all groups"
          onPress={() => {
            haptic.select();
            setOpenGroupId(null);
          }}
          style={({ pressed }) => [styles.back, pressed && styles.dim]}
        >
          <SymbolView name="chevron.left" size={15} weight="semibold" tintColor={C.tint} />
          <Text style={styles.backText}>All Groups</Text>
        </Pressable>
      ) : null}

      <ReportLead
        overline={activeGroup ? activeGroup.name : formatPeriodDates(report)}
        figure={formatMoney(activeGroup ? activeGroup.amount : report.total, currency)}
        currency={currency}
        sentence={
          activeGroup
            ? `${share(activeGroup.amount)} of spending, ${formatPeriodDates(report)}`
            : cmp
              ? `${formatMoney(Math.abs(diff), currency)} ${diff <= 0 ? "less" : "more"} than the period before${
                  ratio !== null ? ` (${formatPercent(ratio, { signed: true })})` : ""
                }`
              : `${formatMoney(avgPerMonth, currency)} a month on average`
        }
        sentenceTone={!activeGroup && cmp ? (diff <= 0 ? "good" : "warn") : undefined}
      />

      {!activeGroup && cmp ? (
        <View style={styles.leadMore}>
          <Lede>{`${formatMoney(avgPerMonth, currency)} a month on average`}</Lede>
        </View>
      ) : null}

      <SectionTitle
        title={activeGroup ? "Categories" : "Groups"}
        detail={comparable ? (sortBy === "change" ? "By change" : undefined) : undefined}
      />
      {rows.length > 0 ? (
        <ComparisonBars rows={rows} currency={currency} />
      ) : (
        <EmptyState
          icon="chart.bar"
          title="No spending in this period"
          message="Try widening the date range or account filter."
        />
      )}

      {activeGroup ? null : (
      <List style={styles.afterChart}>
        <Item
          icon="list.bullet"
          title="All Transactions"
          subtitle={formatPeriodDates(report)}
          chevron
          onPress={() =>
            go(transactionsUrl(reportEntryDrill("spending", report, accountIds)))
          }
        />
      </List>
      )}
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
            go(transactionsUrl(reportEntryDrill("income", period, accountIds))),
        },
        {
          label: "View Expenses",
          onPress: () =>
            go(transactionsUrl(reportEntryDrill("spending", period, accountIds))),
        },
      ],
    });
  };

  return (
    <View>
      <ReportLead
        overline={
          activeMonth
            ? `Net in ${formatMonth(activeMonth.month)}`
            : `Net, ${formatPeriodDates(report)}`
        }
        figure={formatMoney(shownNet, currency, { signed: true })}
        currency={currency}
        figureColor={shownNet < 0 ? tone.negative : undefined}
        sentence={
          shownRate === null
            ? "No income in this period"
            : shownRate >= 0
              ? `Kept ${formatPercent(shownRate)} of income`
              : `Spent ${formatPercent(-shownRate)} more than came in`
        }
        onClear={activeMonth ? () => setScrubIdx(null) : undefined}
      />

      {report.months.length > 0 ? (
        <>
          <View style={styles.chart}>
            <GroupedColumnsChart
              months={report.months}
              currency={currency}
              activeIndex={scrubIdx}
              onActiveIndexChange={setScrubIdx}
            />
          </View>
          <List style={styles.afterChart}>
            <Item
              leading={<View style={[styles.swatch, { backgroundColor: tone.positive }]} />}
              title="Income"
              value={formatMoney(shownInc, currency)}
            />
            <Item
              leading={<View style={[styles.swatch, { backgroundColor: C.label }]} />}
              title="Expenses"
              value={formatMoney(shownExp, currency)}
            />
          </List>

          <SectionTitle title="By Month" />
          <List>
            {[...report.months].reverse().map((m) => (
              <Item
                key={m.month}
                title={formatMonth(m.month)}
                subtitle={`${formatMoney(m.income, currency)} in, ${formatMoney(m.expenses, currency)} out`}
                value={formatMoney(m.net, currency, { signed: true })}
                valueTone={moneyTone(m.net)}
                chevron
                onPress={() => openMonthMenu(m.month)}
              />
            ))}
          </List>
        </>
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
    <View>
      <ReportLead
        overline={
          active ? `Net in ${formatMonth(active.month)}` : `Net, ${formatPeriodDates(report)}`
        }
        figure={formatMoney(shown.net, currency, { signed: true })}
        currency={currency}
        figureColor={shown.net < 0 ? tone.negative : undefined}
        sentence={`${formatMoney(shown.starting, currency)} to ${formatMoney(shown.ending, currency)} in cash`}
        onClear={active ? () => setScrubIdx(null) : undefined}
      />

      {report.months.length > 0 ? (
        <>
          <View style={styles.chart}>
            <DivergingBarsChart
              months={report.months}
              currency={currency}
              activeIndex={scrubIdx}
              onActiveIndexChange={setScrubIdx}
            />
          </View>
          <List style={styles.afterChart}>
            <Item title="Money In" value={formatMoney(shown.inflow, currency)} />
            <Item title="Money Out" value={formatMoney(shown.outflow, currency)} />
            <Item
              title="Transfers"
              value={formatMoney(shown.transfers, currency, { signed: true })}
            />
          </List>

          <SectionTitle title="By Month" />
          <List>
            {[...report.months].reverse().map((m) => (
              <Item
                key={m.month}
                title={formatMonth(m.month)}
                subtitle={`${formatMoney(m.inflow, currency)} in, ${formatMoney(m.outflow, currency)} out`}
                value={formatMoney(m.net, currency, { signed: true })}
                valueTone={moneyTone(m.net)}
                chevron
                onPress={() =>
                  go(
                    transactionsUrl(
                      reportEntryDrill("cash", monthPeriod(report, m.month), accountIds),
                    ),
                  )
                }
              />
            ))}
          </List>
        </>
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
  const [sortBy, setSortBy] = useState<"amount" | "change">("amount");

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

  const nwQ = useRead<NetWorthReport>(reportId === "net-worth" ? apiPath : null);
  const spendQ = useRead<SpendingReport>(reportId === "spending" ? apiPath : null);
  const ieQ = useRead<IncomeExpenseReport>(
    reportId === "income-expenses" ? apiPath : null,
  );
  const cfQ = useRead<CashFlowReport>(reportId === "cash-flow" ? apiPath : null);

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

  const comparable =
    reportId === "spending" && spendQ.data ? canCompareSpending(spendQ.data) : false;

  useBar({
    title: REPORT_TITLES[reportId],
    items: [
      "space",
      {
        key: "range",
        label: `Date range, ${rangeLabel(search)}`,
        icon: "calendar",
        on: Boolean(search.range && search.range !== "12m"),
        onPress: () => setShowDateSheet(true),
      },
      {
        key: "accounts",
        label: `Accounts, ${accountsLabel(search.accounts, eligibleAccounts)}`,
        icon: "building.columns",
        on: selectedIds.length > 0,
        onPress: () => setShowAccountsSheet(true),
      },
      {
        key: "sort",
        label: sortBy === "amount" ? "Sort by change" : "Sort by amount",
        icon: "arrow.up.arrow.down",
        on: sortBy === "change",
        hidden: !comparable,
        onPress: () => {
          haptic.select();
          setSortBy((s) => (s === "amount" ? "change" : "amount"));
        },
      },
    ],
  });

  const filtered =
    Boolean(search.range && search.range !== "12m") || selectedIds.length > 0;

  return (
    <Page>
      {filtered ? (
        <Text style={styles.scope} numberOfLines={1}>
          {[
            search.range && search.range !== "12m" ? rangeLabel(search) : null,
            selectedIds.length > 0 ? accountsLabel(search.accounts, eligibleAccounts) : null,
          ]
            .filter(Boolean)
            .join(", ")}
        </Text>
      ) : null}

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
        <NetWorthView report={nwQ.data} currency={currency} />
      ) : reportId === "spending" && spendQ.data ? (
        <SpendingView
          report={spendQ.data}
          accountIds={search.accounts}
          currency={currency}
          sortBy={sortBy}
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
          from={activeQ.data?.from ?? query.from ?? firstDay(addMonths(currentMonth(), -11))}
          to={activeQ.data?.to ?? query.to ?? today()}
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
  lead: {
    paddingHorizontal: MARGIN,
    paddingTop: 2,
    gap: 2,
  },
  leadMore: {
    paddingHorizontal: MARGIN,
  },
  overlineRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
  },
  clear: {
    fontSize: 15,
    color: C.tint,
  },
  scope: {
    fontSize: 15,
    color: support,
    paddingHorizontal: MARGIN,
    paddingBottom: 10,
  },
  chart: {
    paddingHorizontal: MARGIN,
    paddingTop: 18,
  },
  afterChart: {
    marginTop: 14,
  },
  swatch: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  back: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
    paddingHorizontal: MARGIN - 4,
    paddingVertical: 6,
    minHeight: 44,
  },
  backText: {
    fontSize: 17,
    color: C.tint,
  },
  dim: { opacity: 0.5 },
});

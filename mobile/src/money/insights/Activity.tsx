import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { DayHeader, List, MARGIN, support, TextAction, tone } from "../design";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import { Page, useBar, useMoney, useRead } from "../native";
import {
  addDays,
  formatDate,
  formatDayHeading,
  formatMoney,
  formatMonth,
  formatTime,
  localiseAmounts,
  today as todayIso,
} from "./format";
import {
  activityEntries,
  activityHasDetail,
  activityHeadline,
  budgetMonthsFromLines,
  changeParts,
  foldRuns,
  payeeLabel,
  rowEvidence,
  runSummary,
  sourceName,
  sourceOptions,
  sourceRole,
  toActivityFilter,
  type ActivityLogItem,
  type SourceRole,
} from "./logic";
import {
  activityUrl,
  budgetUrl,
  qs,
  transactionsUrl,
  type ActivitySearch,
} from "./routes";
import {
  ACTIVITY_KINDS,
  type Account,
  type ActivityEntry,
  type ActivityKind,
  type ActivityPage,
  type Actor,
  type HistoryLine,
  type Transaction,
  type TransactionPage,
} from "./types";
import {
  ChoiceSheet,
  Column,
  DateRangeSheet,
  EmptyState,
  InlineLoad,
  TabularText,
} from "./ui";

const KIND_LABELS: Record<ActivityKind, string> = {
  transactions: "Transactions",
  budget: "Budget",
  accounts: "Accounts",
  categories: "Categories",
  settings: "Settings",
};

const ROLE_ICONS: Record<SourceRole, SymbolViewProps["name"]> = {
  person: "person",
  agent: "sparkles",
  sync: "arrow.triangle.2.circlepath",
  import: "doc.badge.arrow.up",
  demo: "wand.and.stars",
};

type ActivityDatePreset = "all" | "today" | "7d" | "30d";
const DATE_PRESETS: { value: ActivityDatePreset; label: string }[] = [
  { value: "all", label: "Any time" },
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
];

function inferDatePreset(search: ActivitySearch, now: string): ActivityDatePreset | "custom" {
  if (!search.from && !search.to) return "all";
  if (search.from === now && (!search.to || search.to === now)) return "today";
  if (search.from === addDays(now, -6) && (!search.to || search.to === now)) return "7d";
  if (search.from === addDays(now, -29) && (!search.to || search.to === now)) return "30d";
  return "custom";
}

/** The log's own words carry ISO dates ("on 2026-12-19"); read them as the rest of the app writes dates. */
function localiseDates(text: string): string {
  return text.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (iso) => formatDate(iso));
}

// A row's text starts after its source icon; details and nested rows line up with it.
const INDENT = MARGIN + 22 + 12;

// ---------------------------------------------------------------------------
// Expanded Transaction Row with Live Evidence
// ---------------------------------------------------------------------------

function ActivityTransactionRow({
  tx,
  currency,
  batchId,
  refreshToken,
}: {
  tx: Transaction;
  currency: string;
  batchId: number;
  refreshToken: number;
}) {
  const { go } = useMoney();
  const histPath = `/activity/transactions/${tx.id}`;
  const histQ = useRead<HistoryLine[]>(histPath);
  const client = useQueryClient();

  useEffect(() => {
    if (refreshToken > 0) {
      void client.invalidateQueries({ queryKey: [histPath] });
    }
  }, [refreshToken, client, histPath]);

  const evidence = useMemo(
    () => (histQ.data ? rowEvidence(histQ.data, batchId) : null),
    [histQ.data, batchId],
  );

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        haptic.select();
        go(`/transactions/${tx.id}`);
      }}
      style={({ pressed }) => [styles.txRow, pressed && { backgroundColor: C.selected }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <View style={styles.txTop}>
          <Text numberOfLines={1} style={styles.txPayee}>
            {payeeLabel(tx)}
          </Text>
          <TabularText style={[styles.amount, tx.amount > 0 ? { color: tone.positive } : null]}>
            {formatMoney(tx.amount, currency, { signed: tx.amount > 0 })}
          </TabularText>
        </View>
        <Text numberOfLines={1} style={styles.meta}>
          {`${formatDate(tx.date)}, ${tx.categoryName ?? "Uncategorized"}`}
        </Text>
        {evidence?.did.length ? (
          <View style={styles.changes}>
            {evidence.did.map((p, idx) => (
              <Text key={idx} style={styles.change}>
                {p.was !== undefined
                  ? `${p.field ? `${p.field}: ` : ""}${p.was ?? "None"} → ${p.value ?? "None"}`
                  : localiseAmounts(p.text)}
              </Text>
            ))}
          </View>
        ) : null}
        {evidence?.later.length ? (
          <Text style={styles.since}>
            {`Since: ${localiseAmounts(evidence.later.map((l) => l.text).join("; "))}`}
          </Text>
        ) : null}
      </View>
      <SymbolView name="chevron.right" size={13} weight="semibold" tintColor={C.tertiary} />
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Expanded Activity Entry Detail
// ---------------------------------------------------------------------------

function EntryExpandedDetail({
  entry,
  accountCurrency,
  refreshToken,
}: {
  entry: ActivityEntry;
  accountCurrency: (accountId: number) => string;
  refreshToken: number;
}) {
  const { go } = useMoney();
  const client = useQueryClient();
  const txPath =
    entry.transactions > 0
      ? `/transactions?change=${entry.id}&limit=25`
      : null;
  const txQ = useRead<TransactionPage>(txPath);

  useEffect(() => {
    if (refreshToken > 0 && txPath) {
      void client.invalidateQueries({ queryKey: [txPath] });
    }
  }, [refreshToken, client, txPath]);

  const months = useMemo(
    () =>
      entry.kind === "budget" && entry.lines.length > 0
        ? budgetMonthsFromLines(entry.lines)
        : [],
    [entry.kind, entry.lines],
  );

  const lines = entry.lines;

  return (
    <View style={styles.detail}>
      {lines.length > 0 || months.length > 0 ? (
        <View style={styles.detailText}>
          {lines.map((line, i) => {
            const parts = changeParts(localiseAmounts(line));
            return (
              <Text key={i} style={styles.change}>
                {localiseDates(parts.length > 0 ? parts.map((p) => p.text).join(", ") : localiseAmounts(line))}
              </Text>
            );
          })}
          {months.map((m) => (
            <Pressable
              key={m}
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => {
                haptic.select();
                go(budgetUrl(m));
              }}
              style={({ pressed }) => pressed && styles.dim}
            >
              <Text style={styles.link}>{`Open ${formatMonth(m)}`}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {txPath ? (
        txQ.isLoading && !txQ.data ? (
          <View style={styles.txLoading}>
            <ActivityIndicator size="small" />
          </View>
        ) : txQ.data && txQ.data.items.length > 0 ? (
          <List inset={INDENT}>
            {txQ.data.items.map((tx) => (
              <ActivityTransactionRow
                key={tx.id}
                tx={tx}
                currency={accountCurrency(tx.accountId)}
                batchId={entry.id}
                refreshToken={refreshToken}
              />
            ))}
            {txQ.data.total > txQ.data.items.length ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => go(transactionsUrl({ change: entry.id }))}
                style={({ pressed }) => [styles.more, pressed && { backgroundColor: C.selected }]}
              >
                <Text style={styles.link}>{`Show All ${txQ.data.total} Transactions`}</Text>
              </Pressable>
            ) : null}
          </List>
        ) : null
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// One line of the log: who did it, what changed, when
// ---------------------------------------------------------------------------

function LogRow({
  role,
  title,
  meta,
  amount,
  expandable,
  expanded,
  highlighted,
  nested,
  onToggle,
}: {
  role: SourceRole;
  title: string;
  meta: string;
  amount?: string;
  expandable: boolean;
  expanded: boolean;
  highlighted?: boolean;
  nested?: boolean;
  onToggle: () => void;
}) {
  const body = (
    <>
      <SymbolView name={ROLE_ICONS[role]} size={18} weight="regular" tintColor={support} style={styles.role} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={4} style={styles.title}>{title}</Text>
        <Text numberOfLines={1} style={styles.meta}>{meta}</Text>
      </View>
      {amount ? <TabularText style={styles.amount}>{amount}</TabularText> : null}
      {expandable ? (
        <SymbolView
          name="chevron.down"
          size={13}
          weight="semibold"
          tintColor={C.tertiary}
          style={expanded ? styles.open : undefined}
        />
      ) : null}
    </>
  );
  const frame = [styles.row, nested && styles.nested, highlighted && { backgroundColor: C.selected }];
  return expandable ? (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      onPress={() => {
        haptic.select();
        onToggle();
      }}
      style={({ pressed }) => [frame, pressed && { backgroundColor: C.selected }]}
    >
      {body}
    </Pressable>
  ) : (
    <View accessible style={frame}>{body}</View>
  );
}

function EntryRow({
  entry,
  accountCurrency,
  expanded,
  highlighted,
  nested,
  onToggle,
  refreshToken,
}: {
  entry: ActivityEntry;
  accountCurrency: (accountId: number) => string;
  expanded: boolean;
  highlighted?: boolean;
  nested?: boolean;
  onToggle: () => void;
  refreshToken: number;
}) {
  const headline = activityHeadline(entry);
  const expandable = activityHasDetail(entry);
  return (
    <View>
      <LogRow
        role={sourceRole(entry.actor)}
        title={localiseDates(localiseAmounts(headline.text))}
        meta={`${sourceName(entry.actor)}, ${formatTime(entry.at)}`}
        amount={headline.amount ? localiseAmounts(headline.amount) : undefined}
        expandable={expandable}
        expanded={expanded}
        highlighted={highlighted}
        nested={nested}
        onToggle={onToggle}
      />
      {expandable && expanded ? (
        <EntryExpandedDetail entry={entry} accountCurrency={accountCurrency} refreshToken={refreshToken} />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Activity Screen
// ---------------------------------------------------------------------------

export function ActivityScreen({
  search,
  expandedEntries,
  onToggleEntry,
  expandedRuns,
  onToggleRun,
  refreshToken,
}: {
  search: ActivitySearch;
  expandedEntries: Set<number>;
  onToggleEntry: (id: number) => void;
  expandedRuns: Set<number>;
  onToggleRun: (id: number) => void;
  refreshToken: number;
}) {
  const { go, api, settings, suspended } = useMoney();
  const today = todayIso();
  const zone = settings.effectiveTimeZone || settings.timeZone;

  const [showSourceSheet, setShowSourceSheet] = useState(false);
  const [showKindSheet, setShowKindSheet] = useState(false);
  const [showDateSheet, setShowDateSheet] = useState(false);

  const accountsQ = useRead<Account[]>("/accounts");
  const accountCurrency = useMemo(() => {
    const map = new Map((accountsQ.data ?? []).map((a) => [a.id, a.currency]));
    const fallback = settings.currency || "GBP";
    return (accountId: number) => map.get(accountId) ?? fallback;
  }, [accountsQ.data, settings.currency]);

  const filter = useMemo(() => toActivityFilter(search), [search, zone]);
  const firstPath = `/activity${qs(filter)}`;
  const client = useQueryClient();
  const pageQ = useInfiniteQuery({
    queryKey: [firstPath, "pages"],
    enabled: !suspended,
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) => api<ActivityPage>(`/activity${qs({ ...filter, before: pageParam })}`, undefined, signal),
    getNextPageParam: last => last.next ?? undefined,
    refetchInterval: 30_000,
  });
  const sourcesQ = useRead<Actor[]>("/activity/sources");

  useEffect(() => {
    if (refreshToken > 0) {
      void client.invalidateQueries({ queryKey: [firstPath] });
    }
  }, [refreshToken, client, firstPath]);

  // If deep-linked to a specific entry that isn't in the loaded list, fetch it directly.
  const linkedEntryId = search.entry;
  const allLoaded = useMemo(() => activityEntries(pageQ.data?.pages ?? []), [pageQ.data]);

  const linkedMissing =
    linkedEntryId !== undefined &&
    !allLoaded.some((e) => e.id === linkedEntryId);
  const linkedQ = useRead<ActivityEntry>(
    linkedMissing ? `/activity/${linkedEntryId}` : null,
  );

  // Auto-expand linked entry when navigated to via ?entry=<id>.
  useEffect(() => {
    if (linkedEntryId !== undefined && !expandedEntries.has(linkedEntryId)) {
      onToggleEntry(linkedEntryId);
    }
  }, [linkedEntryId]);

  const entries = useMemo(() => {
    if (linkedQ.data && !allLoaded.some((e) => e.id === linkedQ.data!.id)) {
      return [linkedQ.data, ...allLoaded];
    }
    return allLoaded;
  }, [allLoaded, linkedQ.data]);

  // Group entries by calendar day, then fold consecutive runs inside each day.
  const daySections = useMemo(() => {
    const map = new Map<string, ActivityEntry[]>();
    for (const e of entries) {
      const day = todayIso(new Date(e.at));
      const list = map.get(day) ?? [];
      list.push(e);
      map.set(day, list);
    }
    return [...map.entries()].map(([day, list]) => ({
      day,
      heading: formatDayHeading(day),
      items: foldRuns(list, { keep: linkedEntryId }),
    }));
  }, [entries, linkedEntryId, zone, today]);

  const sourceList = useMemo(
    () => sourceOptions(sourcesQ.data ?? []),
    [sourcesQ.data],
  );
  const activeSourceLabel = search.source
    ? sourceList.find((s) => s.value === search.source)?.label ?? search.source
    : "All sources";
  const activeKindLabel = search.kind ? KIND_LABELS[search.kind] : "All changes";
  const datePreset = inferDatePreset(search, today);
  const activeDateLabel =
    datePreset === "custom"
      ? `${search.from ? formatDate(search.from) : "Start"} – ${search.to ? formatDate(search.to) : "Today"}`
      : DATE_PRESETS.find((p) => p.value === datePreset)?.label ?? "Any time";

  const hasFilters = Boolean(
    search.source || search.kind || search.from || search.to,
  );

  const updateSearch = (next: ActivitySearch) => {
    go(activityUrl(next), { replace: true });
  };

  const scope = [
    search.source ? activeSourceLabel : null,
    search.kind ? activeKindLabel : null,
    datePreset !== "all" ? activeDateLabel : null,
  ].filter(Boolean).join(", ");

  useBar({
    title: "Activity",
    items: [
      "space",
      {
        key: "filter",
        label: "Filter",
        icon: "line.3.horizontal.decrease",
        on: hasFilters,
        items: [
          { key: "source", label: "Source", icon: "person.2", onPress: () => setShowSourceSheet(true) },
          { key: "kind", label: "Change Type", icon: "square.stack", onPress: () => setShowKindSheet(true) },
          { key: "date", label: "Dates", icon: "calendar", onPress: () => setShowDateSheet(true) },
          { key: "reset", label: "Show Everything", icon: "arrow.counterclockwise", hidden: !hasFilters, onPress: () => updateSearch({}) },
        ],
      },
    ],
  });

  return (
    <Page>
      {hasFilters ? (
        <View style={styles.scope}>
          <Text numberOfLines={2} style={styles.scopeText}>{scope}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show everything"
            hitSlop={10}
            onPress={() => {
              haptic.select();
              updateSearch({});
            }}
          >
            <Text style={styles.link}>Reset</Text>
          </Pressable>
        </View>
      ) : null}

      {pageQ.isLoading && entries.length === 0 ? (
        <InlineLoad />
      ) : pageQ.error ? (
        <InlineLoad error={pageQ.error} retry={() => void pageQ.refetch()} />
      ) : daySections.length === 0 ? (
        <EmptyState
          icon="clock.arrow.circlepath"
          title="No activity yet"
          message={
            hasFilters
              ? "Try widening your filters to see earlier changes."
              : "Changes to transactions, budgets and settings appear here."
          }
          actionLabel={hasFilters ? "Clear Filters" : undefined}
          onAction={hasFilters ? () => updateSearch({}) : undefined}
        />
      ) : (
        <Column gap={0}>
          {daySections.map((section) => (
            <View key={section.day}>
              <DayHeader title={section.heading} />
              <List inset={INDENT}>
                {section.items.map((item: ActivityLogItem) => {
                  if (item.type === "entry") {
                    return (
                      <EntryRow
                        key={item.entry.id}
                        entry={item.entry}
                        accountCurrency={accountCurrency}
                        expanded={expandedEntries.has(item.entry.id)}
                        highlighted={linkedEntryId === item.entry.id}
                        onToggle={() => onToggleEntry(item.entry.id)}
                        refreshToken={refreshToken}
                      />
                    );
                  }
                  const runId = item.id;
                  const open = expandedRuns.has(runId);
                  const summary = runSummary(item.entries);
                  return (
                    <View key={`run-${runId}`}>
                      <LogRow
                        role={sourceRole(item.entries[0].actor)}
                        title={summary ? summary[0].toUpperCase() + summary.slice(1) : summary}
                        meta={`${sourceName(item.entries[0].actor)}, ${formatTime(item.entries[0].at)}`}
                        expandable
                        expanded={open}
                        onToggle={() => onToggleRun(runId)}
                      />
                      {open ? (
                        <List inset={INDENT + 34}>
                          {item.entries.map((entry) => (
                            <EntryRow
                              key={entry.id}
                              entry={entry}
                              accountCurrency={accountCurrency}
                              expanded={expandedEntries.has(entry.id)}
                              highlighted={linkedEntryId === entry.id}
                              nested
                              onToggle={() => onToggleEntry(entry.id)}
                              refreshToken={refreshToken}
                            />
                          ))}
                        </List>
                      ) : null}
                    </View>
                  );
                })}
              </List>
            </View>
          ))}

          {pageQ.hasNextPage ? (
            <View style={styles.loadMore}>
              <TextAction
                title={pageQ.isFetchingNextPage ? "Loading…" : "Show Earlier Activity"}
                align="center"
                disabled={pageQ.isFetching || suspended}
                onPress={() => void pageQ.fetchNextPage()}
              />
            </View>
          ) : null}
        </Column>
      )}

      {showSourceSheet ? (
        <ChoiceSheet
          title="Source"
          items={[
            { value: "", label: "All sources" },
            ...sourceList.map((s) => ({ value: s.value, label: s.label })),
          ]}
          selected={[search.source ?? ""]}
          onSelect={([v]) =>
            updateSearch({ ...search, source: v || undefined, entry: undefined })
          }
          onClose={() => setShowSourceSheet(false)}
        />
      ) : null}

      {showKindSheet ? (
        <ChoiceSheet
          title="Change Type"
          items={[
            { value: "", label: "All changes" },
            ...ACTIVITY_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] })),
          ]}
          selected={[search.kind ?? ""]}
          onSelect={([v]) =>
            updateSearch({
              ...search,
              kind: (v || undefined) as ActivityKind | undefined,
              entry: undefined,
            })
          }
          onClose={() => setShowKindSheet(false)}
        />
      ) : null}

      {showDateSheet ? (
        <DateRangeSheet<ActivityDatePreset>
          presets={DATE_PRESETS}
          activePreset={datePreset}
          from={search.from ?? addDays(today, -29)}
          to={search.to ?? today}
          onSelectPreset={(p) => {
            if (p === "all") {
              updateSearch({ ...search, from: undefined, to: undefined, entry: undefined });
            } else if (p === "today") {
              updateSearch({ ...search, from: today, to: today, entry: undefined });
            } else if (p === "7d") {
              updateSearch({ ...search, from: addDays(today, -6), to: today, entry: undefined });
            } else {
              updateSearch({ ...search, from: addDays(today, -29), to: today, entry: undefined });
            }
          }}
          onSelectCustom={(from, to) =>
            updateSearch({ ...search, from, to, entry: undefined })
          }
          onClose={() => setShowDateSheet(false)}
        />
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  scope: { flexDirection: "row", alignItems: "baseline", gap: 12, paddingHorizontal: MARGIN, paddingBottom: 6 },
  scopeText: { flex: 1, fontSize: 15, color: support },
  link: { fontSize: 15, color: C.tint },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 10, paddingHorizontal: MARGIN },
  nested: { paddingLeft: INDENT },
  role: { width: 22, height: 22, alignSelf: "flex-start", marginTop: 1 },
  title: { fontSize: 17, letterSpacing: -0.4, color: C.label },
  meta: { fontSize: 15, letterSpacing: -0.2, color: support },
  amount: { fontSize: 17, fontWeight: "500", letterSpacing: -0.4, color: C.label },
  open: { transform: [{ rotate: "180deg" }] },
  detail: { paddingBottom: 6 },
  detailText: { gap: 6, paddingLeft: INDENT, paddingRight: MARGIN, paddingBottom: 10 },
  change: { fontSize: 15, lineHeight: 20, color: C.label },
  since: { fontSize: 13, color: support },
  changes: { gap: 2, marginTop: 4 },
  txLoading: { paddingVertical: 14, paddingLeft: INDENT, alignItems: "flex-start" },
  txRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, paddingLeft: INDENT, paddingRight: MARGIN },
  txTop: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 },
  txPayee: { flex: 1, fontSize: 17, letterSpacing: -0.4, color: C.label },
  more: { paddingVertical: 12, paddingLeft: INDENT },
  loadMore: { paddingTop: 20 },
  dim: { opacity: 0.5 },
});

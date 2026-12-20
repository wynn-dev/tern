import { useQueryClient } from "@tanstack/react-query";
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
import { Group, Page, Row, useMoney, useRead } from "../native";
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
  DateRangeSheet,
  EmptyState,
  FilterButton,
  FilterStrip,
  Hairline,
  InlineLoad,
  Surface,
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
      style={({ pressed }) => [
        styles.txRow,
        pressed && { backgroundColor: C.selected },
      ]}
    >
      <View style={{ flex: 1, gap: 3 }}>
        <View style={styles.txTop}>
          <Text numberOfLines={1} style={styles.txPayee}>
            {payeeLabel(tx)}
          </Text>
          <TabularText
            style={[
              styles.txAmount,
              tx.amount > 0 ? { color: C.green } : null,
            ]}
          >
            {formatMoney(tx.amount, currency, { signed: tx.amount > 0 })}
          </TabularText>
        </View>
        <Text numberOfLines={1} style={styles.txMeta}>
          {`${formatDate(tx.date)}   ${tx.categoryName ?? "Uncategorized"}`}
        </Text>
        {evidence?.did.length ? (
          <View style={styles.changeWrap}>
            {evidence.did.map((p, idx) => (
              <Text key={idx} style={styles.changeLine}>
                {p.was !== undefined
                  ? `${p.field ? `${p.field}: ` : ""}${p.was ?? "None"} → ${p.value ?? "None"}`
                  : localiseAmounts(p.text)}
              </Text>
            ))}
          </View>
        ) : null}
        {evidence?.later.length ? (
          <Text style={styles.sinceLine}>
            {`Since: ${localiseAmounts(evidence.later.map((l) => l.text).join("; "))}`}
          </Text>
        ) : null}
      </View>
      <SymbolView
        name="chevron.right"
        size={12}
        weight="semibold"
        tintColor={C.tertiary}
      />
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
    <View style={styles.expandedBox}>
      {lines.length > 0 ? (
        <View style={styles.detailLines}>
          {lines.map((line, i) => {
            const parts = changeParts(localiseAmounts(line));
            return (
              <Text key={i} style={styles.detailText}>
                {parts.length > 0
                  ? parts.map((p) => p.text).join(", ")
                  : localiseAmounts(line)}
              </Text>
            );
          })}
        </View>
      ) : null}

      {months.length > 0 ? (
        <View style={styles.monthLinks}>
          {months.map((m) => (
            <Pressable
              key={m}
              accessibilityRole="button"
              onPress={() => {
                haptic.select();
                go(budgetUrl(m));
              }}
              style={({ pressed }) => [styles.monthBtn, pressed && styles.dim]}
            >
              <Text style={styles.monthBtnText}>Open {formatMonth(m)}</Text>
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
          <View style={styles.txList}>
            {txQ.data.items.map((tx, idx) => (
              <View key={tx.id}>
                {idx > 0 ? <Hairline inset={0} /> : null}
                <ActivityTransactionRow
                  tx={tx}
                  currency={accountCurrency(tx.accountId)}
                  batchId={entry.id}
                  refreshToken={refreshToken}
                />
              </View>
            ))}
            {txQ.data.total > txQ.data.items.length ? (
              <>
                <Hairline inset={0} />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => go(transactionsUrl({ change: entry.id }))}
                  style={({ pressed }) => [
                    styles.moreTxBtn,
                    pressed && { backgroundColor: C.selected },
                  ]}
                >
                  <Text style={styles.linkSm}>
                    View all {txQ.data.total} transactions
                  </Text>
                </Pressable>
              </>
            ) : null}
          </View>
        ) : null
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Single Entry Row
// ---------------------------------------------------------------------------

function EntryRow({
  entry,
  accountCurrency,
  expanded,
  highlighted,
  onToggle,
  refreshToken,
}: {
  entry: ActivityEntry;
  accountCurrency: (accountId: number) => string;
  expanded: boolean;
  highlighted?: boolean;
  onToggle: () => void;
  refreshToken: number;
}) {
  const headline = activityHeadline(entry);
  const expandable = activityHasDetail(entry);
  const role = sourceRole(entry.actor);
  const actorLabel = sourceName(entry.actor);

  const rowBody = (
    <View style={[styles.entryRow, highlighted && { backgroundColor: C.selected }]}>
      <SymbolView
        name={ROLE_ICONS[role]}
        size={17}
        weight="medium"
        tintColor={C.secondary}
        style={{ width: 22 }}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.entryTitle}>
          {localiseAmounts(headline.text)}
        </Text>
        <Text numberOfLines={1} style={styles.entryMeta}>
          {`${actorLabel}   ${formatTime(entry.at)}`}
        </Text>
      </View>
      {headline.amount ? (
        <TabularText style={styles.txAmount}>
          {localiseAmounts(headline.amount)}
        </TabularText>
      ) : null}
      {expandable ? (
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={12}
          weight="semibold"
          tintColor={C.tertiary}
        />
      ) : null}
    </View>
  );

  return (
    <View>
      {expandable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => {
            haptic.select();
            onToggle();
          }}
          style={({ pressed }) => pressed && { backgroundColor: C.selected }}
        >
          {rowBody}
        </Pressable>
      ) : (
        rowBody
      )}
      {expandable && expanded ? (
        <EntryExpandedDetail
          entry={entry}
          accountCurrency={accountCurrency}
          refreshToken={refreshToken}
        />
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
  const { go, api, settings } = useMoney();
  const today = todayIso();

  const [extraPages, setExtraPages] = useState<ActivityEntry[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [showSourceSheet, setShowSourceSheet] = useState(false);
  const [showKindSheet, setShowKindSheet] = useState(false);
  const [showDateSheet, setShowDateSheet] = useState(false);

  const accountsQ = useRead<Account[]>("/accounts");
  const accountCurrency = useMemo(() => {
    const map = new Map((accountsQ.data ?? []).map((a) => [a.id, a.currency]));
    const fallback = settings.currency || "GBP";
    return (accountId: number) => map.get(accountId) ?? fallback;
  }, [accountsQ.data, settings.currency]);

  const filter = useMemo(() => toActivityFilter(search), [search]);
  const filterKey = useMemo(
    () =>
      qs({
        source: filter.source,
        kind: filter.kind,
        from: filter.from,
        to: filter.to,
      }),
    [filter],
  );

  useEffect(() => {
    setExtraPages([]);
    setCursor(null);
  }, [filterKey]);

  const firstPath = `/activity${filterKey}`;
  const client = useQueryClient();
  const pageQ = useRead<ActivityPage>(firstPath, {
    refetchInterval: 30_000,
    keepPrevious: true,
  });
  const sourcesQ = useRead<Actor[]>("/activity/sources");

  useEffect(() => {
    if (refreshToken > 0) {
      void client.invalidateQueries({ queryKey: [firstPath] });
    }
  }, [refreshToken, client, firstPath]);

  // If deep-linked to a specific entry that isn't in the loaded list, fetch it directly.
  const linkedEntryId = search.entry;
  const allLoaded = useMemo(() => {
    const first = pageQ.data?.items ?? [];
    if (!extraPages.length) return first;
    const seen = new Set(first.map((e) => e.id));
    return [...first, ...extraPages.filter((e) => !seen.has(e.id))];
  }, [pageQ.data, extraPages]);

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

  const nextBefore = cursor ?? pageQ.data?.next ?? null;

  const loadMore = async () => {
    if (nextBefore === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const morePath = `/activity${qs({
        source: filter.source,
        kind: filter.kind,
        from: filter.from,
        to: filter.to,
        before: nextBefore,
      })}`;
      const page = await api<ActivityPage>(morePath);
      setExtraPages((prev) => [...prev, ...page.items]);
      setCursor(page.next);
    } finally {
      setLoadingMore(false);
    }
  };

  // Group entries by calendar day, then fold consecutive runs inside each day.
  const daySections = useMemo(() => {
    const map = new Map<string, ActivityEntry[]>();
    for (const e of entries) {
      const day = e.at.slice(0, 10);
      const list = map.get(day) ?? [];
      list.push(e);
      map.set(day, list);
    }
    return [...map.entries()].map(([day, list]) => ({
      day,
      heading: formatDayHeading(day),
      items: foldRuns(list, { keep: linkedEntryId }),
    }));
  }, [entries, linkedEntryId]);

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

  return (
    <Page title="Activity">
      <FilterStrip>
        <FilterButton
          label="Source"
          icon="person.2"
          value={activeSourceLabel}
          active={Boolean(search.source)}
          onPress={() => setShowSourceSheet(true)}
        />
        <FilterButton
          label="Type"
          icon="line.3.horizontal.decrease"
          value={activeKindLabel}
          active={Boolean(search.kind)}
          onPress={() => setShowKindSheet(true)}
        />
        <FilterButton
          label="Date"
          icon="calendar"
          value={activeDateLabel}
          active={datePreset !== "all"}
          onPress={() => setShowDateSheet(true)}
        />
        {hasFilters ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptic.select();
              updateSearch({});
            }}
            style={({ pressed }) => [
              styles.clearBtn,
              pressed && styles.dim,
            ]}
          >
            <Text style={styles.linkSm}>Reset</Text>
          </Pressable>
        ) : null}
      </FilterStrip>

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
        <View style={{ gap: 20 }}>
          {daySections.map((section) => (
            <Group key={section.day} title={section.heading}>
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
                const role = sourceRole(item.entries[0].actor);
                const actorLabel = sourceName(item.entries[0].actor);
                return (
                  <View key={`run-${runId}`}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: open }}
                      onPress={() => {
                        haptic.select();
                        onToggleRun(runId);
                      }}
                      style={({ pressed }) => [
                        styles.entryRow,
                        pressed && { backgroundColor: C.selected },
                      ]}
                    >
                      <SymbolView
                        name={ROLE_ICONS[role]}
                        size={17}
                        weight="medium"
                        tintColor={C.secondary}
                        style={{ width: 22 }}
                      />
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.entryTitle}>
                          {(() => {
                            const s = runSummary(item.entries);
                            return s ? s[0].toUpperCase() + s.slice(1) : s;
                          })()}
                        </Text>
                        <Text numberOfLines={1} style={styles.entryMeta}>
                          {`${actorLabel}   ${formatTime(item.entries[0].at)}`}
                        </Text>
                      </View>
                      <SymbolView
                        name={open ? "chevron.up" : "chevron.down"}
                        size={12}
                        weight="semibold"
                        tintColor={C.tertiary}
                      />
                    </Pressable>
                    {open ? (
                      <View style={styles.runChildren}>
                        {item.entries.map((child, idx) => (
                          <View key={child.id}>
                            {idx > 0 ? <Hairline inset={34} /> : <Hairline inset={18} />}
                            <EntryRow
                              entry={child}
                              accountCurrency={accountCurrency}
                              expanded={expandedEntries.has(child.id)}
                              highlighted={linkedEntryId === child.id}
                              onToggle={() => onToggleEntry(child.id)}
                              refreshToken={refreshToken}
                            />
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </Group>
          ))}

          {nextBefore ? (
            <Surface>
              <Row
                title={loadingMore ? "Loading…" : "Load earlier activity"}
                color={C.tint}
                disabled={loadingMore}
                onPress={() => void loadMore()}
              />
            </Surface>
          ) : null}
        </View>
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
  clearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    justifyContent: "center",
  },
  linkSm: {
    fontSize: 15,
    fontWeight: "500",
    color: C.tint,
  },
  entryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 11,
    minHeight: 54,
  },
  entryTitle: {
    fontSize: 16,
    color: C.label,
    lineHeight: 21,
  },
  entryMeta: {
    fontSize: 13,
    color: C.secondary,
  },
  expandedBox: {
    paddingLeft: 50,
    paddingRight: 18,
    paddingBottom: 14,
    gap: 10,
  },
  detailLines: {
    gap: 4,
  },
  detailText: {
    fontSize: 14,
    lineHeight: 19,
    color: C.secondary,
  },
  monthLinks: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  monthBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9,
    borderCurve: "continuous",
    backgroundColor: C.selected,
  },
  monthBtnText: {
    fontSize: 14,
    fontWeight: "600",
    color: C.tint,
  },
  txLoading: {
    paddingVertical: 10,
    alignItems: "flex-start",
  },
  txList: {
    borderRadius: 12,
    borderCurve: "continuous",
    backgroundColor: C.groupedBg,
    overflow: "hidden",
  },
  txRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  txTop: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
  },
  txPayee: {
    flex: 1,
    fontSize: 15,
    fontWeight: "500",
    color: C.label,
  },
  txAmount: {
    fontSize: 15,
    fontWeight: "600",
    color: C.label,
  },
  txMeta: {
    fontSize: 13,
    color: C.secondary,
  },
  changeWrap: {
    gap: 2,
    marginTop: 2,
  },
  changeLine: {
    fontSize: 13,
    color: C.label,
  },
  sinceLine: {
    fontSize: 12,
    color: C.tint,
    marginTop: 1,
  },
  moreTxBtn: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: "center",
  },
  runChildren: {
    paddingLeft: 12,
  },
  dim: { opacity: 0.5 },
});

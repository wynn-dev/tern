import { useQueryClient } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { C, GROUP_RADIUS } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import {
  Button,
  discard,
  Field,
  Group,
  IconButton,
  Page,
  Row,
  Sheet,
  useDirty,
  useMoney,
  useRead,
} from "../native";
import { HistoryBarsChart } from "./charts";
import {
  addMonths,
  currentMonth,
  formatDateTime,
  formatLeft,
  formatMoney,
  formatMonth,
  formatMonthShort,
  parseAmount,
  planText,
  readPlan,
} from "./format";
import {
  assignDelta,
  budgetCarry,
  budgetEntries,
  budgetShortfalls,
  describeBudgetChange,
  isPlanDraftDirty,
  previewMove,
  type BudgetMove,
} from "./logic";
import { activityUrl, budgetUrl, transactionsUrl, type BudgetSearch } from "./routes";
import type {
  BudgetCategory,
  BudgetCategoryDetail,
  BudgetGroup,
  BudgetMonth,
} from "./types";
import {
  ChoiceSheet,
  EmptyState,
  Hairline,
  InlineLoad,
  Meter,
  NoticeRow,
  SectionHeader,
  Surface,
  TabularText,
  useMenu,
  useWideLayout,
} from "./ui";

type CoveredAnswer = {
  month: BudgetMonth;
  covered: { categoryId: number; name: string; amount: number }[];
};

// ---------------------------------------------------------------------------
// Sub-sheets
// ---------------------------------------------------------------------------

function BreakdownSheet({
  data,
  currency,
  onClose,
}: {
  data: BudgetMonth;
  currency: string;
  onClose: () => void;
}) {
  const previousMonth = addMonths(data.month, -1);
  return (
    <Sheet title="How It Adds Up" onClose={onClose}>
      <Group>
        <Row
          title="Not planned yet"
          value={
            <TabularText
              style={[
                styles.valBold,
                data.toBudget < 0
                  ? { color: C.red }
                  : data.toBudget > 0
                    ? { color: C.green }
                    : null,
              ]}
            >
              {formatMoney(data.toBudget, currency)}
            </TabularText>
          }
        />
      </Group>
      <Group
        title={formatMonth(data.month)}
        footer="Unplanned money carries into the next month. Overspending in a category is deducted from what is available next month."
      >
        <Row
          title="Income this month"
          value={
            <TabularText style={styles.val}>
              {formatMoney(data.income, currency)}
            </TabularText>
          }
        />
        <Row
          title="Planned in categories"
          value={
            <TabularText style={styles.val}>
              {formatMoney(-data.budgeted, currency, { signed: true })}
            </TabularText>
          }
        />
        <Row
          title="Spent across categories"
          value={
            <TabularText style={styles.val}>
              {formatMoney(-data.activity, currency)}
            </TabularText>
          }
        />
        <Row
          title="Left in categories"
          value={
            <TabularText style={styles.val}>
              {formatMoney(data.available, currency)}
            </TabularText>
          }
        />
        {data.overspent > 0 ? (
          <Row
            title={`Over plan (affects ${formatMonthShort(addMonths(data.month, 1))})`}
            value={
              <TabularText style={[styles.val, { color: C.red }]}>
                {formatMoney(data.overspent, currency)}
              </TabularText>
            }
          />
        ) : null}
        <Row
          title={`Prior month (${formatMonthShort(previousMonth)})`}
          subtitle="Carryover is included automatically in Not planned yet"
        />
      </Group>
    </Sheet>
  );
}

function GoalSheet({
  currentGoal,
  currency,
  onSave,
  onRemove,
  onClose,
}: {
  currentGoal: number | null;
  currency: string;
  onSave: (amount: number) => Promise<void>;
  onRemove: () => Promise<void>;
  onClose: () => void;
}) {
  const initial = currentGoal !== null ? planText(currentGoal, currency) : "";
  const [text, setText] = useState(initial);
  const [removing, setRemoving] = useState(false);
  const parsed = readPlan(text, currency);
  const dirty = text !== initial;

  return (
    <Sheet
      title={currentGoal !== null ? "Monthly Goal" : "Set Monthly Goal"}
      onClose={onClose}
      dirty={dirty}
      disabled={parsed === null || parsed <= 0 || removing}
      onSave={async () => {
        if (parsed === null || parsed <= 0) throw new Error("Enter a positive amount.");
        await onSave(parsed);
        onClose();
      }}
    >
      <Group footer="Track total monthly spending against one headline target. Categories marked outside the goal are excluded.">
        <Field
          label={`Goal (${currency})`}
          value={text}
          onChangeText={setText}
          keyboardType="decimal-pad"
          placeholder="0.00"
          autoFocus
        />
      </Group>
      {currentGoal !== null ? (
        <Group>
          <Button
            title={removing ? "Removing…" : "Remove Monthly Goal"}
            destructive
            disabled={removing}
            onPress={() => {
              setRemoving(true);
              void onRemove()
                .then(onClose)
                .catch((err) => {
                  Alert.alert(
                    "Couldn’t Remove Goal",
                    err instanceof Error ? err.message : "Try again.",
                  );
                })
                .finally(() => setRemoving(false));
            }}
          />
        </Group>
      ) : null}
    </Sheet>
  );
}

function MoveBudgetSheet({
  data,
  currency,
  initialFrom,
  initialTo,
  initialAmount,
  onMove,
  onClose,
}: {
  data: BudgetMonth;
  currency: string;
  initialFrom: number | null;
  initialTo: number | null;
  initialAmount?: number;
  onMove: (move: BudgetMove, summary: string) => Promise<void>;
  onClose: () => void;
}) {
  const categories = useMemo(
    () =>
      data.groups.flatMap((g) =>
        g.categories
          .filter((c) => !c.hidden)
          .map((c) => ({ ...c, groupName: g.name })),
      ),
    [data.groups],
  );
  const byId = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );

  const [fromId, setFromId] = useState<number | null>(initialFrom);
  const [toId, setToId] = useState<number | null>(initialTo);
  const [amountText, setAmountText] = useState(
    initialAmount && initialAmount > 0 ? planText(initialAmount, currency) : "",
  );
  const [picking, setPicking] = useState<"from" | "to" | null>(null);

  const amount = readPlan(amountText, currency);
  const valid =
    amount !== null && amount > 0 && fromId !== toId;

  const preview = useMemo(() => {
    if (!valid || !amount) return null;
    return previewMove(data, {
      fromCategoryId: fromId,
      toCategoryId: toId,
      amount,
    });
  }, [data, fromId, toId, amount, valid]);

  const labelOf = (id: number | null) =>
    id === null ? "Not planned yet" : byId.get(id)?.name ?? "Category";

  const availableIn = (month: BudgetMonth, id: number | null) => {
    if (id === null) return month.toBudget;
    for (const g of month.groups) {
      const found = g.categories.find((c) => c.id === id);
      if (found) return found.available;
    }
    return 0;
  };

  const fromBefore = availableIn(data, fromId);
  const fromAfter = preview ? availableIn(preview, fromId) : fromBefore;
  const toBefore = availableIn(data, toId);
  const toAfter = preview ? availableIn(preview, toId) : toBefore;
  const createsShortfall = preview !== null && fromAfter < 0 && fromBefore >= 0;

  const choices = useMemo(
    () => [
      {
        value: "unplanned",
        label: "Not planned yet",
        subtitle: formatLeft(data.toBudget, currency),
      },
      ...categories.map((c) => ({
        value: String(c.id),
        label: c.name,
        subtitle: formatLeft(c.available, currency),
        section: c.groupName,
      })),
    ],
    [categories, data.toBudget, currency],
  );

  const commit = async () => {
    if (!valid || !amount) throw new Error("Choose two different targets and a positive amount.");
    const summary = `Moved ${formatMoney(amount, currency)} from ${labelOf(fromId)} to ${labelOf(toId)}`;
    await onMove({ fromCategoryId: fromId, toCategoryId: toId, amount }, summary);
    onClose();
  };

  return (
    <>
      <Sheet
        title="Move Budget"
        onClose={onClose}
        saveLabel="Move"
        dirty={amountText.length > 0}
        disabled={!valid}
        onSave={async () => {
          if (createsShortfall) {
            await new Promise<void>((resolve, reject) => {
              Alert.alert(
                "Leaves a Shortfall",
                `${labelOf(fromId)} will be ${formatMoney(-fromAfter, currency)} over plan.`,
                [
                  { text: "Cancel", style: "cancel", onPress: () => resolve() },
                  {
                    text: "Move Anyway",
                    style: "destructive",
                    onPress: () => {
                      void commit().then(resolve, reject);
                    },
                  },
                ],
              );
            });
            return;
          }
          await commit();
        }}
      >
        <Group>
          <Row
            title="From"
            value={labelOf(fromId)}
            onPress={() => setPicking("from")}
          />
          <Row
            title="To"
            value={labelOf(toId)}
            onPress={() => setPicking("to")}
          />
          <Field
            label={`Amount (${currency})`}
            value={amountText}
            onChangeText={setAmountText}
            keyboardType="decimal-pad"
            placeholder="0.00"
            autoFocus={!initialAmount}
          />
        </Group>

        {preview ? (
          <Group title="After Move">
            <Row
              title={labelOf(fromId)}
              subtitle={`${formatLeft(fromBefore, currency)} → ${formatLeft(fromAfter, currency)}`}
              value={
                <TabularText
                  style={[styles.valBold, fromAfter < 0 && { color: C.red }]}
                >
                  {formatLeft(fromAfter, currency)}
                </TabularText>
              }
            />
            <Row
              title={labelOf(toId)}
              subtitle={`${formatLeft(toBefore, currency)} → ${formatLeft(toAfter, currency)}`}
              value={
                <TabularText
                  style={[
                    styles.valBold,
                    toAfter < 0 ? { color: C.red } : { color: C.green },
                  ]}
                >
                  {formatLeft(toAfter, currency)}
                </TabularText>
              }
            />
          </Group>
        ) : null}

        {createsShortfall ? (
          <Surface>
            <NoticeRow
              tone="warning"
              text={`This will leave ${labelOf(fromId)} ${formatMoney(-fromAfter, currency)} over plan.`}
            />
          </Surface>
        ) : null}
        {picking ? (
          <ChoiceSheet
            title={picking === "from" ? "Move From" : "Move To"}
            items={choices}
            selected={[
              picking === "from"
                ? fromId === null
                  ? "unplanned"
                  : String(fromId)
                : toId === null
                  ? "unplanned"
                  : String(toId),
            ]}
            onSelect={([picked]) => {
              const next = picked === "unplanned" ? null : Number(picked);
              if (picking === "from") setFromId(next);
              else setToId(next);
            }}
            onClose={() => setPicking(null)}
          />
        ) : null}
      </Sheet>
    </>
  );
}

function GroupEditorSheet({
  existing,
  onSave,
  onClose,
}: {
  existing?: BudgetGroup;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const trimmed = name.trim();
  const dirty = trimmed !== (existing?.name ?? "");

  return (
    <Sheet
      title={existing ? "Rename Group" : "New Group"}
      onClose={onClose}
      dirty={dirty}
      disabled={!trimmed}
      onSave={async () => {
        if (!trimmed) throw new Error("Enter a group name.");
        await onSave(trimmed);
        onClose();
      }}
    >
      <Group>
        <Field
          label="Name"
          value={name}
          onChangeText={setName}
          placeholder="Essentials"
          autoFocus
        />
      </Group>
    </Sheet>
  );
}

function CategoryEditorSheet({
  groups,
  initialGroupId,
  existing,
  onSave,
  onClose,
}: {
  groups: BudgetGroup[];
  initialGroupId: number;
  existing?: BudgetCategory;
  onSave: (input: {
    name: string;
    groupId: number;
    outsideGoal: boolean;
  }) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const [groupId, setGroupId] = useState(initialGroupId);
  const [outsideGoal, setOutsideGoal] = useState(existing?.outsideGoal ?? false);
  const [pickGroup, setPickGroup] = useState(false);

  const trimmed = name.trim();
  const dirty =
    trimmed !== (existing?.name ?? "") ||
    groupId !== initialGroupId ||
    outsideGoal !== (existing?.outsideGoal ?? false);
  const groupName = groups.find((g) => g.id === groupId)?.name ?? "Group";

  return (
    <>
      <Sheet
        title={existing ? "Edit Category" : "New Category"}
        onClose={onClose}
        dirty={dirty}
        disabled={!trimmed}
        onSave={async () => {
          if (!trimmed) throw new Error("Enter a category name.");
          await onSave({ name: trimmed, groupId, outsideGoal });
          onClose();
        }}
      >
        <Group>
          <Field
            label="Name"
            value={name}
            onChangeText={setName}
            placeholder="Groceries"
            autoFocus
          />
          {groups.length > 1 ? (
            <Row
              title="Group"
              value={groupName}
              onPress={() => setPickGroup(true)}
            />
          ) : null}
          <Row
            title="Outside monthly goal"
            subtitle="Exclude from headline goal total"
          >
            <Switch value={outsideGoal} onValueChange={setOutsideGoal} />
          </Row>
        </Group>
        {pickGroup ? (
          <ChoiceSheet
            title="Choose Group"
            items={groups.map((g) => ({ value: String(g.id), label: g.name }))}
            selected={[String(groupId)]}
            onSelect={([v]) => setGroupId(Number(v))}
            onClose={() => setPickGroup(false)}
          />
        ) : null}
      </Sheet>
    </>
  );
}

function DeleteCategorySheet({
  kind,
  targetName,
  categoryIds,
  replacementChoices,
  onDelete,
  onClose,
}: {
  kind: "category" | "group";
  targetName: string;
  categoryIds: number[];
  replacementChoices: { id: number; name: string; groupName: string }[];
  onDelete: (transferTo?: number) => Promise<void>;
  onClose: () => void;
}) {
  const { api } = useMoney();
  const [txCount, setTxCount] = useState<number | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const [transferTo, setTransferTo] = useState<number | null>(
    replacementChoices[0]?.id ?? null,
  );
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      let total = 0;
      for (const id of categoryIds) {
        try {
          const page = await api<{ total: number }>(
            `/transactions?categoryId=${id}&limit=1`,
          );
          total += page.total;
        } catch {
          if (alive) setCheckFailed(true);
          return;
        }
      }
      if (alive) setTxCount(total);
    })();
    return () => {
      alive = false;
    };
  }, [api, categoryIds]);

  const needsTransfer = (txCount ?? 0) > 0;
  const chosen = replacementChoices.find((c) => c.id === transferTo);

  return (
    <>
      <Sheet
        title={`Delete ${kind === "group" ? "Group" : "Category"}`}
        onClose={onClose}
        saveLabel="Delete"
        disabled={txCount === null || (needsTransfer && !chosen)}
        onSave={async () => {
          await onDelete(needsTransfer && transferTo ? transferTo : undefined);
          onClose();
        }}
      >
        <Group>
          <Row
            title={targetName}
            subtitle={
              checkFailed
                ? "Couldn’t check transactions. Close and try again."
                : txCount === null
                  ? "Checking transactions…"
                  : txCount === 0
                    ? "No transactions assigned"
                    : `${txCount} ${txCount === 1 ? "transaction" : "transactions"} will be moved`
            }
          />
          {needsTransfer ? (
            <Row
              title="Move transactions to"
              value={chosen?.name ?? "Select category"}
              onPress={() => setPicking(true)}
            />
          ) : null}
        </Group>
        {picking ? (
          <ChoiceSheet
            title="Move Transactions To"
            items={replacementChoices.map((c) => ({
              value: String(c.id),
              label: c.name,
              section: c.groupName,
            }))}
            selected={transferTo ? [String(transferTo)] : []}
            onSelect={([v]) => setTransferTo(Number(v))}
            onClose={() => setPicking(false)}
          />
        ) : null}
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------------------
// Category Inspector Content (shared by Sheet folded & right pane unfolded)
// ---------------------------------------------------------------------------

function CategoryInspectorBody({
  month,
  group,
  category,
  currency,
  planInput,
  onPlanInputChange,
  planDirty,
  selectedHistoryMonth,
  onSelectHistoryMonth,
  onAssign,
  onMove,
  onEdit,
  onToggleHidden,
  onDelete,
  onNavigate,
}: {
  month: string;
  group: BudgetGroup;
  category: BudgetCategory;
  currency: string;
  planInput: string;
  onPlanInputChange: (text: string) => void;
  planDirty: boolean;
  selectedHistoryMonth: string;
  onSelectHistoryMonth: (month: string) => void;
  onAssign: (amount: number) => Promise<void>;
  onMove: () => void;
  onEdit: () => void;
  onToggleHidden: () => void;
  onDelete: () => void;
  onNavigate: (url: string) => void;
}) {
  const detailQ = useRead<BudgetCategoryDetail>(
    `/budget/${month}/${category.id}`,
  );
  const [savingPlan, setSavingPlan] = useState(false);

  const parsedPlan = readPlan(planInput, currency);
  const spent = -category.activity;
  const carry = budgetCarry(category);

  const commitPlan = async (next: number) => {
    setSavingPlan(true);
    try {
      await onAssign(next);
    } finally {
      setSavingPlan(false);
    }
  };

  const history = detailQ.data?.history ?? [];
  const pickedHist =
    history.find((h) => h.month === selectedHistoryMonth) ??
    history[history.length - 1];
  const lastChange = detailQ.data?.lastChange ?? null;

  return (
    <View style={{ gap: 20 }}>
      <Group title="Plan This Month">
        <Field
          label={`Planned (${currency})`}
          value={planInput}
          onChangeText={onPlanInputChange}
          keyboardType="decimal-pad"
          returnKeyType="done"
          onSubmitEditing={() => {
            if (parsedPlan !== null && planDirty) void commitPlan(parsedPlan);
          }}
        />
        {planDirty && parsedPlan !== null ? (
          <Button
            title={savingPlan ? "Saving…" : `Save ${formatMoney(parsedPlan, currency)}`}
            disabled={savingPlan}
            onPress={() => void commitPlan(parsedPlan)}
          />
        ) : null}
        <View style={styles.quickRow}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptic.select();
              void commitPlan(Math.max(0, spent));
            }}
            style={({ pressed }) => [styles.quickBtn, pressed && styles.dim]}
          >
            <Text style={styles.quickBtnText}>Match spent</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptic.select();
              onMove();
            }}
            style={({ pressed }) => [styles.quickBtn, pressed && styles.dim]}
          >
            <Text style={styles.quickBtnText}>Move budget</Text>
          </Pressable>
          {category.budgeted !== 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                haptic.select();
                void commitPlan(0);
              }}
              style={({ pressed }) => [styles.quickBtn, pressed && styles.dim]}
            >
              <Text style={styles.quickBtnText}>Zero</Text>
            </Pressable>
          ) : null}
        </View>
      </Group>

      <Group title={formatMonth(month)}>
        <Row
          title="Carried over"
          value={
            <TabularText style={styles.val}>
              {formatMoney(carry, currency)}
            </TabularText>
          }
        />
        <Row
          title="Planned"
          value={
            <TabularText style={styles.val}>
              {formatMoney(category.budgeted, currency)}
            </TabularText>
          }
        />
        <Row
          title="Spent"
          value={
            <TabularText style={styles.val}>
              {formatMoney(spent, currency)}
            </TabularText>
          }
        />
        <Row
          title="Left"
          value={
            <TabularText
              style={[
                styles.valBold,
                category.available < 0
                  ? { color: C.red }
                  : category.available > 0
                    ? { color: C.green }
                    : null,
              ]}
            >
              {formatLeft(category.available, currency)}
            </TabularText>
          }
        />
        <Row
          title="View transactions"
          icon="list.bullet"
          color={C.tint}
          onPress={() =>
            onNavigate(transactionsUrl(budgetEntries(month, category.id)))
          }
        />
      </Group>

      <Group
        title="12-Month Spending"
        footer={
          pickedHist
            ? `${formatMonth(pickedHist.month)}: ${formatMoney(pickedHist.spent, currency)}`
            : undefined
        }
      >
        {detailQ.isLoading ? (
          <View style={styles.centerPad}>
            <ActivityIndicator />
          </View>
        ) : history.length > 0 ? (
          <View style={styles.chartPad}>
            <HistoryBarsChart
              history={history}
              currency={currency}
              selectedMonth={selectedHistoryMonth}
              onSelectMonth={onSelectHistoryMonth}
            />
          </View>
        ) : (
          <Row title="No spending history yet" />
        )}
      </Group>

      {lastChange ? (
        <Group title="Last Change">
          <Row
            title={describeBudgetChange(lastChange, month)}
            subtitle={formatDateTime(lastChange.at)}
            onPress={() =>
              onNavigate(activityUrl({ entry: lastChange.entry }))
            }
          />
        </Group>
      ) : null}

      <Group title={group.name}>
        <Row title="Edit category" onPress={onEdit} />
        <Row
          title={category.hidden ? "Show category" : "Hide category"}
          onPress={onToggleHidden}
        />
        <Button title="Delete Category" destructive onPress={onDelete} />
      </Group>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Budget Screen
// ---------------------------------------------------------------------------

export function BudgetScreen({
  month,
  search,
}: {
  month: string;
  search: BudgetSearch;
}) {
  const { go, settings, api, notify } = useMoney();
  const openMenu = useMenu();
  const client = useQueryClient();
  const wide = useWideLayout();
  const currency = settings.currency || "GBP";
  const thisMonth = currentMonth();

  const [showHidden, setShowHidden] = useState(false);
  const [afterInspector, setAfterInspector] = useState<(() => void) | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(
    search.categoryId ?? null,
  );
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [showGoal, setShowGoal] = useState(false);
  const [moveState, setMoveState] = useState<{
    from: number | null;
    to: number | null;
    amount?: number;
  } | null>(null);
  const [groupEditor, setGroupEditor] = useState<{
    existing?: BudgetGroup;
  } | null>(null);
  const [catEditor, setCatEditor] = useState<{
    groupId: number;
    existing?: BudgetCategory;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: "category" | "group";
    id: number;
    name: string;
    categoryIds: number[];
  } | null>(null);
  const [covering, setCovering] = useState(false);
  // Lifted above the wide / !wide split so unsaved planned-amount drafts and
  // history selection survive folding/unfolding iPhone Duo with keyboard open.
  const [draftPlans, setDraftPlans] = useState<Record<string, string>>({});
  const [historySelection, setHistorySelection] = useState<Record<string, string>>({});

  useEffect(() => {
    if (search.categoryId !== undefined) setSelectedId(search.categoryId);
  }, [search.categoryId]);

  const budgetPath = `/budget/${month}`;
  const budgetQ = useRead<BudgetMonth>(budgetPath);
  const data = budgetQ.data;

  const visibleGroups = useMemo(() => {
    if (!data) return [];
    return data.groups
      .map((g) => ({
        ...g,
        categoryIds: g.categories.map(category => category.id),
        categories: showHidden
          ? g.categories
          : g.categories.filter((c) => !c.hidden),
      }))
      .filter((g) => showHidden || g.categories.length > 0);
  }, [data, showHidden]);

  const autoCategoryId = useMemo(() => {
    if (!data) return null;
    const firstOver = budgetShortfalls(data)[0];
    if (firstOver) return firstOver.id;
    return visibleGroups[0]?.categories[0]?.id ?? null;
  }, [data, visibleGroups]);

  const effectiveSelectedId = selectedId ?? (wide ? autoCategoryId : null);

  const selectedPair = useMemo(() => {
    if (!data || effectiveSelectedId === null) return null;
    for (const g of data.groups) {
      const c = g.categories.find((item) => item.id === effectiveSelectedId);
      if (c) return { group: g, category: c };
    }
    return null;
  }, [data, effectiveSelectedId]);

  const activeDraftKey = selectedPair
    ? `${month}:${selectedPair.category.id}`
    : null;
  const activePlanInput =
    selectedPair && activeDraftKey
      ? (draftPlans[activeDraftKey] ??
          planText(selectedPair.category.budgeted, currency))
      : "";
  const inspectorDirty = Boolean(
    selectedPair &&
      activeDraftKey &&
      isPlanDraftDirty(
        draftPlans[activeDraftKey],
        selectedPair.category.budgeted,
        currency,
      ),
  );
  const activeHistoryMonth = activeDraftKey
    ? (historySelection[activeDraftKey] ?? month)
    : month;

  const setDraftPlan = (key: string, text: string) => {
    setDraftPlans((prev) => ({ ...prev, [key]: text }));
  };

  const clearDraftPlan = (key: string | null) => {
    if (!key) return;
    setDraftPlans((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  // Unconditionally keep dirty protection active while the inspector has
  // unsaved edits so folding/unfolding never drops the dirty lock for a frame.
  useDirty(inspectorDirty);

  const leaveInspector = (action: () => void) => {
    if (inspectorDirty) {
      discard(() => {
        clearDraftPlan(activeDraftKey);
        action();
      });
      return;
    }
    clearDraftPlan(activeDraftKey);
    action();
  };

  const selectCategory = (id: number | null) => {
    if (id === effectiveSelectedId) return;
    leaveInspector(() => setSelectedId(id));
  };

  const replaceInspector = (action: () => void) => {
    leaveInspector(() => setAfterInspector(() => action));
  };

  const toggleHidden = () => {
    if (!selectedPair) return;
    const { id, hidden } = selectedPair.category;
    leaveInspector(async () => {
      try {
        await api(`/categories/${id}`, { method: "PATCH", body: { hidden: !hidden } });
        if (!wide) setSelectedId(null);
      } catch (error) {
        Alert.alert("Couldn’t Update Category", error instanceof Error ? error.message : "Try again.");
      }
    });
  };

  const switchMonth = (nextMonth: string) => {
    if (nextMonth === month) return;
    leaveInspector(() => go(budgetUrl(nextMonth), { replace: true }));
  };

  const patchLocal = (fn: (m: BudgetMonth) => BudgetMonth) => {
    const prev = client.getQueryData<BudgetMonth>([budgetPath]);
    if (prev) client.setQueryData([budgetPath], fn(prev));
    return () => {
      if (prev) client.setQueryData([budgetPath], prev);
    };
  };

  const assignCategory = async (categoryId: number, amount: number, previous: number) => {
    const rollback = patchLocal((m) => assignDelta(m, categoryId, amount - previous));
    try {
      await api<BudgetMonth>(`/budget/${month}/${categoryId}`, {
        method: "PUT",
        body: { amount },
      });
      clearDraftPlan(`${month}:${categoryId}`);
    } catch (err) {
      rollback();
      notify(err instanceof Error ? err.message : "Couldn’t update plan");
    }
  };

  const executeMove = async (move: BudgetMove, summary: string) => {
    const rollback = patchLocal((m) => previewMove(m, move));
    try {
      await api<BudgetMonth>(`/budget/${month}/move`, {
        method: "POST",
        body: { moves: [move] },
      });
      notify(summary, async () => {
        await api(`/budget/${month}/move`, {
          method: "POST",
          body: {
            moves: [
              {
                fromCategoryId: move.toCategoryId,
                toCategoryId: move.fromCategoryId,
                amount: move.amount,
              },
            ],
          },
        });
      });
    } catch (err) {
      rollback();
      throw err;
    }
  };

  const coverAll = async () => {
    setCovering(true);
    try {
      const answer = await api<CoveredAnswer>(`/budget/${month}/cover`, {
        method: "POST",
      });
      const names = answer.covered.map((c) => c.name);
      const label =
        names.length < 3
          ? `Covered ${names.join(" and ")}`
          : `Covered ${names.length} categories`;
      notify(label, async () => {
        await api(`/budget/${month}/move`, {
          method: "POST",
          body: {
            moves: answer.covered.map((c) => ({
              fromCategoryId: c.categoryId,
              toCategoryId: null,
              amount: c.amount,
            })),
          },
        });
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Couldn’t cover shortfalls");
    } finally {
      setCovering(false);
    }
  };

  const saveGoal = async (amount: number | null) => {
    const prev = data?.goal?.amount ?? null;
    await api("/budget/goal", { method: "PUT", body: { amount } });
    if (amount === null && prev !== null) {
      notify("Removed monthly goal", async () => {
        await api("/budget/goal", { method: "PUT", body: { amount: prev } });
      });
    }
  };

  const shortfalls = useMemo(
    () => (data ? budgetShortfalls(data) : []),
    [data],
  );
  const shortfallTotal = useMemo(
    () => shortfalls.reduce((s, c) => s + Math.abs(c.available), 0),
    [shortfalls],
  );

  const hasHidden = useMemo(
    () =>
      data?.groups.some((g) => g.categories.some((c) => c.hidden)) ?? false,
    [data],
  );

  const openOptionsMenu = () => {
    if (!data) return;
    openMenu({
      title: formatMonth(month),
      options: [
        {
          label: "Move Budget",
          onPress: () => setMoveState({ from: null, to: null }),
        },
        {
          label: data.goal ? "Edit Monthly Goal" : "Set Monthly Goal",
          onPress: () => setShowGoal(true),
        },
        {
          label: "Add Category Group",
          onPress: () => setGroupEditor({}),
        },
        ...(hasHidden
          ? [
              {
                label: showHidden ? "Hide Hidden Categories" : "Show Hidden Categories",
                onPress: () => setShowHidden((v) => !v),
              },
            ]
          : []),
      ],
    });
  };

  const beforeStart = Boolean(data?.firstMonth && month < data.firstMonth);

  const summaryCard = data && !beforeStart ? (
    <Surface>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          haptic.select();
          setShowBreakdown(true);
        }}
        style={({ pressed }) => [
          styles.summaryHead,
          pressed && { backgroundColor: C.selected },
        ]}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={styles.kicker}>NOT PLANNED YET</Text>
          <TabularText
            style={[
              styles.heroNum,
              data.toBudget < 0
                ? { color: C.red }
                : data.toBudget > 0
                  ? { color: C.green }
                  : null,
            ]}
          >
            {formatMoney(data.toBudget, currency)}
          </TabularText>
        </View>
        <View style={{ alignItems: "flex-end", gap: 4 }}>
          <Text style={styles.linkSm}>Breakdown</Text>
        </View>
      </Pressable>

      <Hairline />

      <View style={styles.triStats}>
        <View style={styles.triCell}>
          <Text style={styles.triLabel}>Planned</Text>
          <TabularText style={styles.triVal}>
            {formatMoney(data.budgeted, currency)}
          </TabularText>
        </View>
        <View style={[styles.triCell, styles.triBorder]}>
          <Text style={styles.triLabel}>Spent</Text>
          <TabularText style={styles.triVal}>
            {formatMoney(-data.activity, currency)}
          </TabularText>
        </View>
        <View style={[styles.triCell, styles.triBorder]}>
          <Text style={styles.triLabel}>Left</Text>
          <TabularText
            style={[
              styles.triVal,
              data.available < 0 ? { color: C.red } : null,
            ]}
          >
            {formatMoney(data.available, currency)}
          </TabularText>
        </View>
      </View>

      {data.goal ? (
        <>
          <Hairline />
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptic.select();
              setShowGoal(true);
            }}
            style={({ pressed }) => [
              styles.goalStrip,
              pressed && { backgroundColor: C.selected },
            ]}
          >
            <View style={styles.goalTop}>
              <Text style={styles.goalTitle}>Monthly Goal</Text>
              <TabularText style={styles.goalAmounts}>
                {formatMoney(data.goal.spent, currency)} of{" "}
                {formatMoney(data.goal.amount, currency)}
              </TabularText>
            </View>
            <Meter
              ratio={
                data.goal.amount > 0 ? data.goal.spent / data.goal.amount : 0
              }
              tone={
                data.goal.spent > data.goal.amount ? "negative" : "neutral"
              }
              height={6}
            />
          </Pressable>
        </>
      ) : null}
    </Surface>
  ) : null;

  const mainColumn = !data ? (
    <InlineLoad error={budgetQ.error} retry={() => void budgetQ.refetch()} />
  ) : beforeStart ? (
    <EmptyState
      icon="calendar"
      title={`Budget starts in ${formatMonth(data.firstMonth!)}`}
      message="Earlier months have no budget entries."
      actionLabel={`Go to ${formatMonth(data.firstMonth!)}`}
      onAction={() => go(budgetUrl(data.firstMonth!), { replace: true })}
    />
  ) : (
    <View style={{ gap: 20 }}>
      {!wide ? summaryCard : null}

      {/* Compact Shortfalls Bar */}
      {shortfalls.length > 0 ? (
        <Surface>
          <View style={styles.shortfallBar}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text numberOfLines={1} style={styles.shortfallTitle}>
                {`${shortfalls.length} ${shortfalls.length === 1 ? "category" : "categories"} over plan`}
              </Text>
              <TabularText style={[styles.shortfallAmt, { color: C.red }]}>
                {formatMoney(shortfallTotal, currency)}
              </TabularText>
            </View>
            <View style={styles.shortfallBtns}>
              {data.toBudget >= shortfallTotal ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={covering}
                  onPress={() => void coverAll()}
                  style={({ pressed }) => [
                    styles.quickBtn,
                    (pressed || covering) && styles.dim,
                  ]}
                >
                  <Text style={[styles.quickBtnText, { color: C.tint }]}>
                    {covering ? "Covering…" : "Cover all"}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  setMoveState({
                    from: null,
                    to: shortfalls[0].id,
                    amount: Math.abs(shortfalls[0].available),
                  })
                }
                style={({ pressed }) => [styles.quickBtn, pressed && styles.dim]}
              >
                <Text style={styles.quickBtnText}>Cover</Text>
              </Pressable>
            </View>
          </View>
        </Surface>
      ) : null}

      {/* Category Groups */}
      {visibleGroups.map((group) => (
        <View key={group.id} style={{ gap: 7 }}>
          <View style={styles.groupHead}>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                openMenu({
                  title: group.name,
                  options: [
                    {
                      label: "Add Category",
                      onPress: () => setCatEditor({ groupId: group.id }),
                    },
                    {
                      label: "Rename Group",
                      onPress: () => setGroupEditor({ existing: group }),
                    },
                    {
                      label: "Delete Group",
                      destructive: true,
                      onPress: () =>
                        setDeleteTarget({
                          kind: "group",
                          id: group.id,
                          name: group.name,
                          categoryIds: group.categoryIds,
                        }),
                    },
                  ],
                })
              }
              style={({ pressed }) => [
                styles.groupHeadLeft,
                pressed && styles.dim,
              ]}
            >
              <Text accessibilityRole="header" style={styles.groupTitle}>
                {group.name}
              </Text>
              <SymbolView
                name="ellipsis"
                size={14}
                tintColor={C.tertiary}
              />
            </Pressable>
            <TabularText style={styles.groupLeftTotal}>
              {formatLeft(group.available, currency)}
            </TabularText>
          </View>

          <Surface>
            {group.categories.map((cat, idx) => {
              const spent = -cat.activity;
              const isSelected = wide && effectiveSelectedId === cat.id;
              const ratio =
                cat.budgeted > 0
                  ? Math.max(0, spent) / cat.budgeted
                  : spent > 0
                    ? 1
                    : 0;
              return (
                <View key={cat.id}>
                  {idx > 0 ? <Hairline /> : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => {
                      haptic.select();
                      selectCategory(cat.id);
                    }}
                    style={({ pressed }) => [
                      styles.catRow,
                      (pressed || isSelected) && {
                        backgroundColor: C.selected,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 4 }}>
                      <View style={styles.catTopLine}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.catName,
                            cat.hidden && { color: C.secondary },
                          ]}
                        >
                          {cat.name}
                        </Text>
                        <TabularText
                          style={[
                            styles.catAvailable,
                            cat.available < 0
                              ? { color: C.red }
                              : cat.available > 0
                                ? { color: C.green }
                                : { color: C.secondary },
                          ]}
                        >
                          {formatLeft(cat.available, currency)}
                        </TabularText>
                      </View>
                      <View style={styles.catSubLine}>
                        <Text numberOfLines={1} style={styles.catMeta}>
                          {`Planned ${formatMoney(cat.budgeted, currency)}`}
                        </Text>
                        <Text numberOfLines={1} style={styles.catMeta}>
                          {`Spent ${formatMoney(spent, currency)}`}
                        </Text>
                      </View>
                      {cat.budgeted > 0 || spent > 0 ? (
                        <Meter
                          ratio={ratio}
                          tone={cat.available < 0 ? "negative" : "neutral"}
                          height={4}
                        />
                      ) : null}
                    </View>
                    {!wide ? (
                      <SymbolView
                        name="chevron.right"
                        size={13}
                        weight="semibold"
                        tintColor={C.tertiary}
                      />
                    ) : null}
                  </Pressable>
                </View>
              );
            })}
          </Surface>
        </View>
      ))}
    </View>
  );

  return (
    <Page
      title="Budget"
      action={
        <View style={styles.headerActions}>
          <IconButton
            title="Move budget"
            icon="arrow.left.arrow.right"
            onPress={() => setMoveState({ from: null, to: null })}
          />
          <IconButton
            title="Budget options"
            icon="ellipsis.circle"
            onPress={openOptionsMenu}
          />
        </View>
      }
    >
      {/* Month Navigator */}
      <View style={styles.monthBar}>
        <IconButton
          title="Previous month"
          icon="chevron.left"
          onPress={() => {
            haptic.select();
            switchMonth(addMonths(month, -1));
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Viewing ${formatMonth(month)}. Tap to jump to ${formatMonth(thisMonth)}`}
          onPress={() => {
            if (month !== thisMonth) {
              haptic.select();
              switchMonth(thisMonth);
            }
          }}
          style={styles.monthCenter}
        >
          <Text style={styles.monthLabel}>{formatMonth(month)}</Text>
          {month !== thisMonth ? (
            <Text style={styles.todayHint}>Tap for {formatMonthShort(thisMonth)}</Text>
          ) : null}
        </Pressable>
        <IconButton
          title="Next month"
          icon="chevron.right"
          onPress={() => {
            haptic.select();
            switchMonth(addMonths(month, 1));
          }}
        />
      </View>

      {wide ? (
        <View style={{ gap: 20 }}>
          {summaryCard}
          <View style={styles.wideSplit}>
            <View style={{ flex: 1.05, flexBasis: 0, minWidth: 0 }}>{mainColumn}</View>
            <View style={{ flex: 0.95, flexBasis: 0, minWidth: 0 }}>
              {selectedPair ? (
                <View style={{ gap: 12 }}>
                  <SectionHeader title={selectedPair.category.name} />
                  <CategoryInspectorBody
                    month={month}
                    group={selectedPair.group}
                    category={selectedPair.category}
                    currency={currency}
                    planInput={activePlanInput}
                    onPlanInputChange={(text) => {
                      if (selectedId !== selectedPair.category.id) {
                        setSelectedId(selectedPair.category.id);
                      }
                      if (activeDraftKey) setDraftPlan(activeDraftKey, text);
                    }}
                    planDirty={inspectorDirty}
                    selectedHistoryMonth={activeHistoryMonth}
                    onSelectHistoryMonth={(m) => {
                      if (selectedId !== selectedPair.category.id) {
                        setSelectedId(selectedPair.category.id);
                      }
                      if (activeDraftKey) {
                        setHistorySelection((prev) => ({ ...prev, [activeDraftKey]: m }));
                      }
                    }}
                    onAssign={(amt) =>
                      assignCategory(
                        selectedPair.category.id,
                        amt,
                        selectedPair.category.budgeted,
                      )
                    }
                    onMove={() =>
                      setMoveState({
                        from: null,
                        to: selectedPair.category.id,
                        amount:
                          selectedPair.category.available < 0
                            ? -selectedPair.category.available
                            : undefined,
                      })
                    }
                    onEdit={() =>
                      setCatEditor({
                        groupId: selectedPair.group.id,
                        existing: selectedPair.category,
                      })
                    }
                    onToggleHidden={toggleHidden}
                    onDelete={() =>
                      setDeleteTarget({
                        kind: "category",
                        id: selectedPair.category.id,
                        name: selectedPair.category.name,
                        categoryIds: [selectedPair.category.id],
                      })
                    }
                    onNavigate={(url) => leaveInspector(() => go(url))}
                  />
                </View>
              ) : (
                <EmptyState
                  icon="slider.horizontal.3"
                  title="Select a category"
                  message="Tap any category to adjust its plan, view 12-month history or move budget."
                />
              )}
            </View>
          </View>
        </View>
      ) : (
        mainColumn
      )}

      {/* Folded Category Inspector Sheet */}
      {(!wide || afterInspector) && selectedId !== null && selectedPair && !moveState && !catEditor && !deleteTarget ? (
        <Sheet
          title={selectedPair.category.name}
          visible={!afterInspector}
          onDismiss={() => {
            if (!afterInspector) return;
            setSelectedId(null);
            setAfterInspector(null);
            afterInspector();
          }}
          dirty={inspectorDirty}
          onClose={() => {
            clearDraftPlan(activeDraftKey);
            setSelectedId(null);
          }}
        >
          <CategoryInspectorBody
            month={month}
            group={selectedPair.group}
            category={selectedPair.category}
            currency={currency}
            planInput={activePlanInput}
            onPlanInputChange={(text) => {
              if (activeDraftKey) setDraftPlan(activeDraftKey, text);
            }}
            planDirty={inspectorDirty}
            selectedHistoryMonth={activeHistoryMonth}
            onSelectHistoryMonth={(m) => {
              if (activeDraftKey) {
                setHistorySelection((prev) => ({ ...prev, [activeDraftKey]: m }));
              }
            }}
            onAssign={(amt) =>
              assignCategory(
                selectedPair.category.id,
                amt,
                selectedPair.category.budgeted,
              )
            }
            onMove={() => {
              const id = selectedPair.category.id;
              const need =
                selectedPair.category.available < 0
                  ? -selectedPair.category.available
                  : undefined;
              replaceInspector(() => {
                setMoveState({ from: null, to: id, amount: need });
              });
            }}
            onEdit={() => {
              const gId = selectedPair.group.id;
              const cat = selectedPair.category;
              replaceInspector(() => {
                setCatEditor({ groupId: gId, existing: cat });
              });
            }}
            onToggleHidden={toggleHidden}
            onDelete={() => {
              const cat = selectedPair.category;
              replaceInspector(() => {
                setDeleteTarget({
                  kind: "category",
                  id: cat.id,
                  name: cat.name,
                  categoryIds: [cat.id],
                });
              });
            }}
            onNavigate={(url) => {
              leaveInspector(() => {
                setSelectedId(null);
                go(url);
              });
            }}
          />
        </Sheet>
      ) : null}

      {showBreakdown && data ? (
        <BreakdownSheet
          data={data}
          currency={currency}
          onClose={() => setShowBreakdown(false)}
        />
      ) : null}

      {showGoal && data ? (
        <GoalSheet
          currentGoal={data.goal?.amount ?? null}
          currency={currency}
          onSave={(amount) => saveGoal(amount)}
          onRemove={() => saveGoal(null)}
          onClose={() => setShowGoal(false)}
        />
      ) : null}

      {moveState && data ? (
        <MoveBudgetSheet
          data={data}
          currency={currency}
          initialFrom={moveState.from}
          initialTo={moveState.to}
          initialAmount={moveState.amount}
          onMove={executeMove}
          onClose={() => setMoveState(null)}
        />
      ) : null}

      {groupEditor ? (
        <GroupEditorSheet
          existing={groupEditor.existing}
          onSave={async (name) => {
            if (groupEditor.existing) {
              await api(`/category-groups/${groupEditor.existing.id}`, {
                method: "PATCH",
                body: { name },
              });
            } else {
              await api("/category-groups", {
                method: "POST",
                body: { name },
              });
            }
          }}
          onClose={() => setGroupEditor(null)}
        />
      ) : null}

      {catEditor && data ? (
        <CategoryEditorSheet
          groups={data.groups}
          initialGroupId={catEditor.groupId}
          existing={catEditor.existing}
          onSave={async ({ name, groupId, outsideGoal }) => {
            if (catEditor.existing) {
              await api(`/categories/${catEditor.existing.id}`, {
                method: "PATCH",
                body: { name, groupId, outsideGoal },
              });
            } else {
              await api("/categories", {
                method: "POST",
                body: { name, groupId, outsideGoal },
              });
            }
          }}
          onClose={() => setCatEditor(null)}
        />
      ) : null}

      {deleteTarget && data ? (
        <DeleteCategorySheet
          kind={deleteTarget.kind}
          targetName={deleteTarget.name}
          categoryIds={deleteTarget.categoryIds}
          replacementChoices={data.groups.flatMap((g) =>
            g.categories
              .filter((c) => !deleteTarget.categoryIds.includes(c.id))
              .map((c) => ({ id: c.id, name: c.name, groupName: g.name })),
          )}
          onDelete={async (transferTo) => {
            const base =
              deleteTarget.kind === "group"
                ? `/category-groups/${deleteTarget.id}`
                : `/categories/${deleteTarget.id}`;
            const url = transferTo ? `${base}?transferTo=${transferTo}` : base;
            await api(url, { method: "DELETE" });
            if (deleteTarget.categoryIds.includes(selectedId ?? -1)) {
              setSelectedId(null);
            }
            notify(`Deleted ${deleteTarget.name}`);
          }}
          onClose={() => setDeleteTarget(null)}
        />
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
  },
  monthBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: C.cell,
    borderRadius: GROUP_RADIUS,
    borderCurve: "continuous",
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  monthCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 4,
  },
  monthLabel: {
    fontSize: 17,
    fontWeight: "600",
    color: C.label,
  },
  todayHint: {
    fontSize: 12,
    color: C.tint,
    marginTop: 1,
  },
  wideSplit: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 20,
  },
  summaryHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 12,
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
  linkSm: {
    fontSize: 14,
    fontWeight: "500",
    color: C.tint,
  },
  triStats: {
    flexDirection: "row",
  },
  triCell: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
  },
  triBorder: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: C.separator,
  },
  triLabel: {
    fontSize: 12,
    color: C.secondary,
  },
  triVal: {
    fontSize: 16,
    fontWeight: "600",
    color: C.label,
  },
  goalStrip: {
    paddingHorizontal: 18,
    paddingVertical: 14,
    gap: 8,
  },
  goalTop: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
  },
  goalTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: C.label,
  },
  goalAmounts: {
    fontSize: 14,
    color: C.secondary,
  },
  shortfallBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingVertical: 13,
    gap: 12,
  },
  shortfallTitle: {
    fontSize: 15,
    fontWeight: "500",
    color: C.label,
  },
  shortfallAmt: {
    fontSize: 15,
    fontWeight: "600",
  },
  shortfallBtns: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  groupHead: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    gap: 8,
  },
  groupHeadLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  groupTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: C.secondary,
  },
  groupLeftTotal: {
    fontSize: 14,
    fontWeight: "600",
    color: C.secondary,
  },
  catRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 12,
    gap: 10,
  },
  catTopLine: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 10,
  },
  catName: {
    flex: 1,
    fontSize: 17,
    color: C.label,
  },
  catAvailable: {
    fontSize: 16,
    fontWeight: "600",
  },
  catSubLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
  },
  catMeta: {
    fontSize: 13,
    color: C.secondary,
    fontVariant: ["tabular-nums"],
  },
  val: {
    fontSize: 17,
    color: C.secondary,
  },
  valBold: {
    fontSize: 17,
    fontWeight: "600",
    color: C.label,
  },
  quickRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  quickBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderCurve: "continuous",
    backgroundColor: C.selected,
  },
  quickBtnText: {
    fontSize: 14,
    fontWeight: "600",
    color: C.label,
  },
  chartPad: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  centerPad: {
    padding: 24,
    alignItems: "center",
  },
  dim: { opacity: 0.5 },
});

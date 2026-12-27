import { useQueryClient } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import {
  Button,
  discard,
  Field,
  Group,
  Page,
  Row,
  Sheet,
  useDirty,
  useMoney,
  useBar,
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
  formatMonthName,
  formatMonthShort,
  planText,
  readPlan,
} from "./format";
import {
  assignDelta,
  budgetCarry,
  budgetEntries,
  budgetLine,
  budgetShare,
  budgetShortfalls,
  budgetSums,
  describeBudgetChange,
  isPlanDraftDirty,
  previewMove,
  type BudgetMove,
} from "./logic";
import {
  activityUrl,
  budgetUrl,
  transactionsUrl,
  type BudgetSearch,
} from "./routes";
import type {
  BudgetCategory,
  BudgetCategoryDetail,
  BudgetGroup,
  BudgetMonth,
} from "./types";
import {
  Figure,
  InlineAction,
  Item,
  List,
  MARGIN,
  Note,
  SectionTitle,
  Share,
  support,
  TextAction,
  tone,
  type Tone,
} from "../design";
import {
  AmountLead,
  ChoiceSheet,
  EmptyState,
  InlineLoad,
  Lede,
  NoticeRow,
  Overline,
  SheetBody,
  TabularText,
  useMenu,
  useWideLayout,
} from "./ui";

type CoveredAnswer = {
  month: BudgetMonth;
  covered: { categoryId: number; name: string; amount: number }[];
};

/**
 * A name and what it has left, and under both, the full width of the row, the sum that makes it: spent of what was
 * planned and carried in. The bar is that same share.
 */
function BudgetRow({ title, left, leftTone = "neutral", line, share, quiet, selected, chevron, label, hint, onPress }: {
  title: string;
  left: string;
  leftTone?: Tone;
  line: string;
  share?: number;
  quiet?: boolean;
  selected?: boolean;
  chevron?: boolean;
  label?: string;
  hint?: string;
  onPress: () => void;
}) {
  // at accessibility text sizes what no longer fits beside the name goes under it
  const big = useWindowDimensions().fontScale >= 1.35;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.row, (pressed || selected) && { backgroundColor: C.selected }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <View style={[styles.rowTop, big && { flexWrap: "wrap" }]}>
          <Text numberOfLines={big ? 2 : 1} style={[styles.rowTitle, !big && { flex: 1 }, quiet && { color: C.secondary }]}>{title}</Text>
          <Text numberOfLines={1} style={[styles.rowLeft, { color: tone[leftTone] }]}>{left}</Text>
        </View>
        <Text numberOfLines={big ? 5 : 2} style={styles.catMeta}>{line}</Text>
        {share !== undefined ? <Share ratio={share} color={leftTone === "negative" ? tone.negative : support} style={{ marginTop: 5 }} /> : null}
      </View>
      {chevron ? <SymbolView name="chevron.right" size={13} weight="semibold" tintColor={C.tertiary} /> : null}
    </Pressable>
  );
}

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
  const nextMonth = formatMonthName(addMonths(data.month, 1));
  const lastMonth = formatMonthName(addMonths(data.month, -1));
  const thisMonth = formatMonthName(data.month);
  const short = data.toBudget < 0;
  const { before, carried } = budgetSums(data);
  return (
    <Sheet title="How It Adds Up" onClose={onClose} list plain>
      <SheetBody>
        <View style={styles.lead}>
          <Overline>
            {short ? "Planned more than you have" : "Not planned yet"}
          </Overline>
          <Figure
            text={formatMoney(data.toBudget, currency)}
            currency={currency}
            color={short ? tone.negative : C.label}
          />
        </View>
        <List style={{ marginTop: 12 }}>
          <Item
            title={before < 0 ? `Overplanned before ${thisMonth}` : `Not planned before ${thisMonth}`}
            lines={2}
            value={formatMoney(before, currency)}
          />
          {data.lastMonthOverspent > 0 ? (
            <Item
              title={`Over plan in ${lastMonth}`}
              lines={2}
              value={formatMoney(-data.lastMonthOverspent, currency, { signed: true })}
            />
          ) : null}
          <Item
            title={`Income in ${thisMonth}`}
            value={formatMoney(data.income, currency, { signed: true })}
          />
          <Item
            title={`Planned in ${thisMonth}`}
            value={formatMoney(-data.budgeted, currency, { signed: true })}
          />
        </List>

        <SectionTitle title="Left in Categories" />
        <List>
          <Item
            title={`Carried in from ${lastMonth}`}
            lines={2}
            value={formatMoney(carried, currency)}
          />
          <Item
            title={`Planned in ${thisMonth}`}
            value={formatMoney(data.budgeted, currency, { signed: true })}
          />
          <Item
            title={`Spent in ${thisMonth}`}
            value={formatMoney(data.activity, currency, { signed: true })}
          />
          <Item
            title="Left"
            titleStyle={{ fontWeight: "600" }}
            value={formatMoney(data.available, currency)}
            valueTone={data.available < 0 ? "negative" : "neutral"}
          />
        </List>
        <Note>
          {`What a category has left stays in it for ${nextMonth}. Hidden categories count too.`}
        </Note>
        {data.overspent > 0 ? (
          <List style={{ marginTop: 12 }}>
            <Item
              title="Over plan"
              lines={2}
              subtitle={`Already in what’s left, and comes out of money to plan in ${nextMonth}`}
              value={formatMoney(data.overspent, currency)}
              valueTone="negative"
            />
          </List>
        ) : null}
      </SheetBody>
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
        if (parsed === null || parsed <= 0)
          throw new Error("Enter a positive amount.");
        await onSave(parsed);
        onClose();
      }}
    >
      <AmountLead
        top="Spend at Most, Each Month"
        value={text}
        onChangeText={setText}
        currency={currency}
        line="Categories outside the goal don’t count"
        autoFocus
      />
      {currentGoal !== null ? (
        <View style={styles.sheetActions}>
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
        </View>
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
  const [initialText] = useState(
    initialAmount && initialAmount > 0 ? planText(initialAmount, currency) : "",
  );
  const [amountText, setAmountText] = useState(initialText);
  const [picking, setPicking] = useState<"from" | "to" | null>(null);

  const amount = readPlan(amountText, currency);
  const valid = amount !== null && amount > 0 && fromId !== toId;
  const sameCategory = fromId !== null && fromId === toId;

  const preview = useMemo(() => {
    if (!valid || !amount) return null;
    return previewMove(data, {
      fromCategoryId: fromId,
      toCategoryId: toId,
      amount,
    });
  }, [data, fromId, toId, amount, valid]);

  const labelOf = (id: number | null) =>
    id === null ? "Not planned yet" : (byId.get(id)?.name ?? "Category");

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
    if (!valid || !amount)
      throw new Error("Choose two different targets and a positive amount.");
    const summary = `Moved ${formatMoney(amount, currency)} from ${labelOf(fromId)} to ${labelOf(toId)}`;
    await onMove(
      { fromCategoryId: fromId, toCategoryId: toId, amount },
      summary,
    );
    onClose();
  };

  return (
    <>
      <Sheet
        title="Move Budget"
        onClose={onClose}
        saveLabel="Move"
        // a sheet opened with its amount already filled in (Cover, Move from a category) isn't an edit until changed
        dirty={amountText !== initialText || fromId !== initialFrom || toId !== initialTo}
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
        <AmountLead
          value={amountText}
          onChangeText={setAmountText}
          currency={currency}
          line={
            // fresh from the menu both ends are the unplanned money: no warning until someone picks the same place twice
            sameCategory
              ? "Choose two different places"
              : fromId === null
                ? fromBefore < 0
                  ? `Planned ${formatMoney(-fromBefore, currency)} more than you have`
                  : `${formatMoney(fromBefore, currency)} not planned yet`
                : fromBefore < 0
                  ? `${labelOf(fromId)} is ${formatMoney(-fromBefore, currency)} over`
                  : `${formatMoney(fromBefore, currency)} left in ${labelOf(fromId)}`
          }
          lineTone={sameCategory ? "warn" : undefined}
          autoFocus={!initialAmount}
        />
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
        </Group>

        {preview ? (
          <Group title="After Move">
            <Row
              title={labelOf(fromId)}
              subtitle={`Now ${formatLeft(fromBefore, currency)}`}
              value={
                <TabularText
                  style={[styles.valBold, fromAfter < 0 && { color: tone.negative }]}
                >
                  {formatLeft(fromAfter, currency)}
                </TabularText>
              }
            />
            <Row
              title={labelOf(toId)}
              subtitle={`Now ${formatLeft(toBefore, currency)}`}
              value={
                <TabularText
                  style={[
                    styles.valBold,
                    toAfter < 0 ? { color: tone.negative } : { color: tone.positive },
                  ]}
                >
                  {formatLeft(toAfter, currency)}
                </TabularText>
              }
            />
          </Group>
        ) : null}

        {createsShortfall ? (
          <NoticeRow
            tone="warning"
            text={`This will leave ${labelOf(fromId)} ${formatMoney(-fromAfter, currency)} over plan.`}
          />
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
  const [outsideGoal, setOutsideGoal] = useState(
    existing?.outsideGoal ?? false,
  );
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
  // the plan is typed as a bare number: its currency stands where the figures around it have theirs
  // the field starts over once a plan is saved, so it shows "5.00" and not the "5" that was typed
  const [saves, setSaves] = useState(0);
  const planField = useRef<TextInputInstance>(null);
  const zero = formatMoney(0, currency);
  const symbol = zero.replace(/[\d.,\s]/g, "");
  const symbolFirst = zero.startsWith(symbol);
  const planSymbol = <Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.planSymbol, planDirty && { color: C.tint }]}>{symbol}</Text>;

  const commitPlan = async (next: number) => {
    setSavingPlan(true);
    try {
      await onAssign(next);
    } finally {
      setSavingPlan(false);
      setSaves((n) => n + 1);
    }
  };

  const history = detailQ.data?.history ?? [];
  const pickedHist =
    history.find((h) => h.month === selectedHistoryMonth) ??
    history[history.length - 1];
  const lastChange = detailQ.data?.lastChange ?? null;

  const over = category.available < 0;

  return (
    <View>
      <View style={styles.lead}>
        <Overline>
          {over
            ? `${group.name}, over plan in ${formatMonthName(month)}`
            : `${group.name}, left in ${formatMonthName(month)}`}
        </Overline>
        <Figure
          text={formatMoney(
            over ? -category.available : category.available,
            currency,
          )}
          currency={currency}
          color={over ? tone.negative : C.label}
        />
      </View>

      {/* what the figure is made of, in the order it adds up */}
      <List style={{ marginTop: 8 }}>
        {carry !== 0 ? (
          <Item
            title={`Carried in from ${formatMonthName(addMonths(month, -1))}`}
            lines={2}
            value={formatMoney(carry, currency)}
          />
        ) : null}
        <Pressable accessible={false} style={styles.planRow} onPress={() => planField.current?.focus()}>
          <Text style={styles.planLabel}>Planned</Text>
          {symbolFirst ? planSymbol : null}
          <TextInput
            key={saves}
            ref={planField}
            accessibilityLabel={`Planned for ${category.name}, ${currency}`}
            value={planInput}
            onChangeText={onPlanInputChange}
            keyboardType="decimal-pad"
            returnKeyType="done"
            selectTextOnFocus
            placeholder="0.00"
            placeholderTextColor={C.tertiary}
            onSubmitEditing={() => {
              if (parsedPlan !== null && planDirty) void commitPlan(parsedPlan);
            }}
            style={[styles.planInput, planDirty && { color: C.tint }]}
          />
          {!symbolFirst ? planSymbol : null}
        </Pressable>
        {planDirty && parsedPlan !== null ? (
          <TextAction
            icon="checkmark.circle.fill"
            title={
              savingPlan
                ? "Saving…"
                : `Save ${formatMoney(parsedPlan, currency)}`
            }
            disabled={savingPlan}
            onPress={() => void commitPlan(parsedPlan)}
          />
        ) : null}
        <Item
          title="Spent"
          value={formatMoney(spent, currency)}
          hint="Shows its transactions"
          onPress={() =>
            onNavigate(transactionsUrl(budgetEntries(month, category.id)))
          }
        />
      </List>
      <View style={styles.actions}>
        <InlineAction
          icon="arrow.left.arrow.right"
          title="Move Budget"
          onPress={() => {
            haptic.select();
            onMove();
          }}
        />
        {spent > 0 && category.budgeted !== spent ? (
          <InlineAction
            icon="equal"
            title={`Plan ${formatMoney(spent, currency)}, as Spent`}
            disabled={savingPlan}
            onPress={() => {
              haptic.select();
              void commitPlan(spent);
            }}
          />
        ) : null}
        {category.budgeted !== 0 ? (
          <InlineAction
            icon="xmark"
            title="Clear Plan"
            disabled={savingPlan}
            onPress={() => {
              haptic.select();
              void commitPlan(0);
            }}
          />
        ) : null}
      </View>

      <SectionTitle title="Last 12 Months" />
      {pickedHist ? (
        <Text style={styles.histPick}>
          {`${formatMoney(pickedHist.spent, currency)} spent in ${formatMonthName(pickedHist.month)}`}
        </Text>
      ) : null}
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
        <Note>No spending history yet.</Note>
      )}

      <List style={{ marginTop: 12 }}>
        {lastChange ? (
          <Item
            icon="clock.arrow.circlepath"
            title={describeBudgetChange(lastChange, month)}
            subtitle={formatDateTime(lastChange.at)}
            lines={2}
            onPress={() => onNavigate(activityUrl({ entry: lastChange.entry }))}
          />
        ) : null}
      </List>

      <View style={[styles.actions, { paddingTop: 16 }]}>
        <InlineAction icon="pencil" title="Edit" onPress={onEdit} />
        <InlineAction
          icon={category.hidden ? "eye" : "eye.slash"}
          title={category.hidden ? "Show" : "Hide"}
          onPress={onToggleHidden}
        />
        <InlineAction icon="trash" title="Delete" destructive onPress={onDelete} />
      </View>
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
  const [afterInspector, setAfterInspector] = useState<(() => void) | null>(
    null,
  );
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
  const [historySelection, setHistorySelection] = useState<
    Record<string, string>
  >({});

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
        categoryIds: g.categories.map((category) => category.id),
        categories: showHidden
          ? g.categories
          : g.categories.filter((c) => !c.hidden),
      }))
      // A group with nothing hidden in it stays, even empty: a new group is
      // where its first category gets added.
      .filter((g) => showHidden || g.categories.length > 0 || g.categoryIds.length === 0);
  }, [data, showHidden]);

  const autoCategoryId = useMemo(() => {
    if (!data) return null;
    const firstOver = budgetShortfalls(data)[0];
    if (firstOver) return firstOver.id;
    return visibleGroups.find((g) => g.categories.length > 0)?.categories[0]?.id ?? null;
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
        await api(`/categories/${id}`, {
          method: "PATCH",
          body: { hidden: !hidden },
        });
        if (!wide) setSelectedId(null);
      } catch (error) {
        Alert.alert(
          "Couldn’t Update Category",
          error instanceof Error ? error.message : "Try again.",
        );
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

  const assignCategory = async (
    categoryId: number,
    amount: number,
    previous: number,
  ) => {
    const rollback = patchLocal((m) =>
      assignDelta(m, categoryId, amount - previous),
    );
    try {
      await api<BudgetMonth>(`/budget/${month}/${categoryId}`, {
        method: "PUT",
        body: { amount },
      });
      clearDraftPlan(`${month}:${categoryId}`);
      const name = data?.groups.flatMap((group) => group.categories).find((category) => category.id === categoryId)?.name;
      notify(`Planned ${formatMoney(amount, currency)}${name ? ` for ${name}` : ""}`, async () => {
        await api(`/budget/${month}/${categoryId}`, { method: "PUT", body: { amount: previous } });
      });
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
    () => data?.groups.some((g) => g.categories.some((c) => c.hidden)) ?? false,
    [data],
  );

  const beforeStart = Boolean(data?.firstMonth && month < data.firstMonth);

  const sums = data ? budgetSums(data) : { carried: 0, before: 0 };
  const summaryCard =
    data && !beforeStart ? (
      <View style={styles.lead}>
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Shows how it adds up"
          onPress={() => {
            haptic.select();
            setShowBreakdown(true);
          }}
          style={({ pressed }) => [{ gap: 2 }, pressed && styles.dim]}
        >
          <Overline>
            {data.toBudget < 0 ? "Planned more than you have" : "Ready to plan"}
          </Overline>
          <Figure
            text={formatMoney(data.toBudget, currency)}
            currency={currency}
            color={data.toBudget < 0 ? tone.negative : C.label}
          />
          <Lede>All income so far, less every plan and past shortfall</Lede>
        </Pressable>
        {/* a different sum: what this month's categories hold, most of it often from the months before */}
        <View style={styles.held}>
          <BudgetRow
            title="Left in categories"
            left={formatMoney(data.available, currency)}
            leftTone={data.available < 0 ? "negative" : "neutral"}
            line={[
              sums.carried !== 0 && `${formatMoney(sums.carried, currency)} carried\u00a0in`,
              `${formatMoney(data.budgeted, currency)} planned`,
              `${formatMoney(-data.activity, currency)} spent`,
            ].filter(Boolean).join(", ")}
            chevron
            hint="Shows how it adds up"
            onPress={() => {
              haptic.select();
              setShowBreakdown(true);
            }}
          />
        </View>

        {data.goal ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Monthly goal: ${formatMoney(data.goal.spent, currency)} of ${formatMoney(data.goal.amount, currency)}`}
            onPress={() => {
              haptic.select();
              setShowGoal(true);
            }}
            style={({ pressed }) => [styles.goal, pressed && styles.dim]}
          >
            <View style={styles.goalTop}>
              <Text style={styles.goalTitle}>Monthly goal</Text>
              <Text numberOfLines={1} style={styles.goalAmounts}>
                <Text
                  style={{
                    color:
                      data.goal.spent > data.goal.amount
                        ? tone.negative
                        : C.label,
                  }}
                >
                  {formatMoney(data.goal.spent, currency)}
                </Text>
                {` of ${formatMoney(data.goal.amount, currency)}`}
              </Text>
            </View>
            <Share
              ratio={
                data.goal.amount > 0 ? data.goal.spent / data.goal.amount : 0
              }
              color={
                data.goal.spent > data.goal.amount ? tone.negative : C.label
              }
            />
          </Pressable>
        ) : null}
      </View>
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
    <View>
      {summaryCard}

      {shortfalls.length > 0 ? (
        <List style={styles.shortfalls}>
          <Item
            icon="exclamationmark.triangle.fill"
            iconTint={tone.negative}
            title={`${shortfalls.length}\u00a0${shortfalls.length === 1 ? "category" : "categories"} over plan`}
            lines={3}
            subtitle={`${formatMoney(shortfallTotal, currency)} to cover`}
            hint="Moves budget to the first one"
            chevron={false}
            onPress={() =>
              setMoveState({
                from: null,
                to: shortfalls[0].id,
                amount: Math.abs(shortfalls[0].available),
              })
            }
            trailing={
              data.toBudget >= shortfallTotal ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityHint="Covers every shortfall from money not planned yet"
                  disabled={covering}
                  hitSlop={10}
                  onPress={() => {
                    haptic.select();
                    void coverAll();
                  }}
                  style={({ pressed }) => [(pressed || covering) && styles.dim]}
                >
                  <Text maxFontSizeMultiplier={1.4} style={styles.cover}>
                    {covering ? "Covering…" : "Cover All"}
                  </Text>
                </Pressable>
              ) : (
                <Text maxFontSizeMultiplier={1.4} style={styles.cover}>Cover</Text>
              )
            }
          />
        </List>
      ) : null}

      {visibleGroups.map((group) => (
        <View key={group.id}>
          <View style={styles.groupHead}>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              style={styles.groupTitle}
            >
              {group.name}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${group.name} options`}
              hitSlop={10}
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
              style={({ pressed }) => [styles.groupMenu, pressed && styles.dim]}
            >
              <SymbolView
                name="ellipsis"
                size={17}
                weight="semibold"
                tintColor={C.secondary}
              />
            </Pressable>
            <View style={{ flex: 1 }} />
            <Text
              numberOfLines={1}
              style={[
                styles.groupLeft,
                group.available < 0 && { color: tone.negative },
              ]}
            >
              {group.available < 0
                ? `${formatMoney(-group.available, currency)} over`
                : `${formatMoney(group.available, currency)} left`}
            </Text>
          </View>

          {group.categoryIds.length === 0 ? (
            <TextAction
              title="Add Category"
              icon="plus"
              onPress={() => setCatEditor({ groupId: group.id })}
            />
          ) : null}
          <List>
            {group.categories.map((cat) => {
              const spent = -cat.activity;
              const isSelected = wide && effectiveSelectedId === cat.id;
              const over = cat.available < 0;
              const carry = budgetCarry(cat);
              return (
                <BudgetRow
                  key={cat.id}
                  title={cat.name}
                  quiet={cat.hidden}
                  selected={isSelected}
                  chevron={!wide}
                  label={`${cat.name}, ${formatLeft(cat.available, currency)}, ${formatMoney(spent, currency)} spent of ${formatMoney(cat.budgeted, currency)} planned${carry !== 0 ? ` and ${formatMoney(carry, currency)} carried in` : ""}`}
                  onPress={() => {
                    haptic.select();
                    selectCategory(cat.id);
                  }}
                  left={
                    over
                      ? `${formatMoney(-cat.available, currency)} over`
                      : `${formatMoney(cat.available, currency)} left`
                  }
                  leftTone={
                    over
                      ? "negative"
                      : cat.available === 0
                        ? "quiet"
                        : "neutral"
                  }
                  line={budgetLine(cat, currency)}
                  share={cat.available !== cat.activity || spent > 0 ? budgetShare(cat) : undefined}
                />
              );
            })}
          </List>
        </View>
      ))}
    </View>
  );

  const monthLabel = (m: string) =>
    m.slice(0, 4) === thisMonth.slice(0, 4) ? formatMonthName(m) : formatMonth(m);
  const stepMonths = [
    {
      key: "previous",
      label: "Previous Month",
      title: monthLabel(addMonths(month, -1)),
      icon: "chevron.left" as const,
      onPress: () => {
        haptic.select();
        switchMonth(addMonths(month, -1));
      },
    },
    {
      key: "next",
      label: "Next Month",
      title: monthLabel(addMonths(month, 1)),
      icon: "chevron.right" as const,
      onPress: () => {
        haptic.select();
        switchMonth(addMonths(month, 1));
      },
    },
  ];

  useBar({
    title: monthLabel(month),
    // unfolded, ‹ › sit on the rail; folded, where the rail also holds Back, they lead the one menu instead, so iOS
    // never folds the menu into an overflow of its own
    items: [
      ...(wide ? stepMonths.map(({ title: _title, ...item }) => item) : []),
      "space",
      {
        key: "more",
        label: "Budget Options",
        icon: "ellipsis",
        disabled: !data,
        items: [
          ...(wide ? [] : [{ key: "months", label: "Months", items: stepMonths }]),
          {
            key: "move",
            label: "Move Budget",
            icon: "arrow.left.arrow.right",
            onPress: () => setMoveState({ from: null, to: null }),
          },
          {
            key: "today",
            label: `Go to ${formatMonthName(thisMonth)}`,
            icon: "calendar",
            hidden: month === thisMonth,
            onPress: () => {
              haptic.select();
              switchMonth(thisMonth);
            },
          },
          {
            key: "goal",
            label: data?.goal ? "Edit Monthly Goal" : "Set Monthly Goal",
            icon: "target",
            onPress: () => setShowGoal(true),
          },
          {
            key: "group",
            label: "Add Category Group",
            icon: "folder.badge.plus",
            onPress: () => setGroupEditor({}),
          },
          {
            key: "hidden",
            label: showHidden
              ? "Hide Hidden Categories"
              : "Show Hidden Categories",
            icon: showHidden ? "eye.slash" : "eye",
            hidden: !hasHidden,
            onPress: () => setShowHidden((v) => !v),
          },
        ],
      },
    ],
  });

  return (
    <View style={styles.split}>
    <View style={{ flex: 1.05, flexBasis: 0, minWidth: 0 }}>
    <Page>
      {mainColumn}

      {/* Folded Category Inspector Sheet */}
      {(!wide || afterInspector) &&
      selectedId !== null &&
      selectedPair &&
      !moveState &&
      !catEditor &&
      !deleteTarget ? (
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
          list
            plain
          onClose={() => {
            clearDraftPlan(activeDraftKey);
            setSelectedId(null);
          }}
        >
          <SheetBody>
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
                  setHistorySelection((prev) => ({
                    ...prev,
                    [activeDraftKey]: m,
                  }));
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
          </SheetBody>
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
    </View>
      {wide ? (
        <>
          <View style={styles.paneDivider} />
          <View style={{ flex: 0.95, flexBasis: 0, minWidth: 0 }}>
            <Page key={selectedPair?.category.id ?? "none"}>
            {selectedPair ? (
              <View>
                <Text
                  accessibilityRole="header"
                  numberOfLines={2}
                  style={styles.paneTitle}
                >
                  {selectedPair.category.name}
                </Text>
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
                      setHistorySelection((prev) => ({
                        ...prev,
                        [activeDraftKey]: m,
                      }));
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
            ) : !data ? null : (
              <EmptyState
                icon="slider.horizontal.3"
                title="Select a category"
                message="Tap any category to adjust its plan, view 12-month history or move budget."
              />
            )}
            </Page>
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sheetActions: { paddingTop: 24 },
  lead: {
    paddingHorizontal: MARGIN,
    paddingTop: 2,
    paddingBottom: 6,
    gap: 2,
  },
  goal: {
    marginTop: 18,
    gap: 8,
  },
  goalTop: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
  },
  goalTitle: {
    fontSize: 15,
    fontWeight: "500",
    color: support,
  },
  goalAmounts: {
    fontSize: 15,
    color: support,
    fontVariant: ["tabular-nums"],
  },
  shortfalls: {
    marginTop: 14,
  },
  cover: {
    fontSize: 17,
    fontWeight: "600",
    color: C.tint,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 24,
    paddingHorizontal: MARGIN,
  },
  // list and detail scroll on their own, as Mail's list and message do
  split: {
    flex: 1,
    flexDirection: "row",
  },
  paneDivider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: C.separator,
  },
  // as Mail's subject line heads what's open beside the list
  paneTitle: {
    fontSize: 26,
    lineHeight: 31,
    fontWeight: "700",
    letterSpacing: -0.5,
    color: C.label,
    paddingHorizontal: MARGIN,
    paddingTop: 10,
    paddingBottom: 6,
  },
  groupHead: {
    flexDirection: "row",
    // a long name (or a large text size) keeps its words and puts what's left on the next line
    flexWrap: "wrap",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: MARGIN,
    paddingTop: 20,
    paddingBottom: 4,
    minHeight: 44,
  },
  groupTitle: {
    fontSize: 17,
    fontWeight: "700",
    letterSpacing: -0.3,
    color: C.label,
    flexShrink: 1,
  },
  groupMenu: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  groupLeft: {
    fontSize: 15,
    color: support,
    fontVariant: ["tabular-nums"],
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 56,
    paddingHorizontal: MARGIN,
    paddingVertical: 10,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    columnGap: 12,
  },
  rowTitle: {
    fontSize: 17,
    letterSpacing: -0.4,
    color: C.label,
  },
  rowLeft: {
    fontSize: 17,
    fontWeight: "500",
    letterSpacing: -0.4,
    fontVariant: ["tabular-nums"],
  },
  // the row sits on the page's own margin, which the summary already keeps
  held: {
    marginHorizontal: -MARGIN,
    marginTop: 6,
  },
  catMeta: {
    fontSize: 15,
    color: support,
    fontVariant: ["tabular-nums"],
  },
  planRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
    paddingHorizontal: MARGIN,
  },
  planLabel: {
    flex: 1,
    marginRight: 12,
    fontSize: 17,
    color: C.label,
  },
  planSymbol: {
    fontSize: 17,
    fontWeight: "600",
    color: C.label,
  },
  planInput: {
    fontSize: 17,
    fontWeight: "600",
    textAlign: "right",
    color: C.label,
    fontVariant: ["tabular-nums"],
    paddingVertical: 8,
  },
  val: {
    fontSize: 17,
    color: C.label,
    fontVariant: ["tabular-nums"],
  },
  valBold: {
    fontSize: 17,
    fontWeight: "600",
    color: C.label,
    fontVariant: ["tabular-nums"],
  },
  histPick: {
    fontSize: 15,
    letterSpacing: -0.2,
    color: support,
    fontVariant: ["tabular-nums"],
    paddingHorizontal: MARGIN,
    marginTop: -4,
  },
  chartPad: {
    paddingHorizontal: MARGIN,
    paddingTop: 4,
  },
  centerPad: {
    padding: 24,
    alignItems: "center",
  },
  dim: { opacity: 0.5 },
});

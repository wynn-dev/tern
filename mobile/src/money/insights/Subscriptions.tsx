import DateTimePicker from "@react-native-community/datetimepicker";
import { ContextMenu, DayHeader, Item, List, Note, SectionTitle, support, TextAction } from "../design";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import {
  Button,
  discard,
  Group,
  Page,
  Row,
  Sheet,
  useBar,
  useMoney,
  useRead,
} from "../native";
import { RenewalStripChart } from "./charts";
import {
  addDays,
  formatAmountInput,
  formatDate,
  formatMoney,
  fromPickerDate,
  inDaysLabel,
  parseAmount,
  pickerDate,
  renewalDates,
} from "./format";
import {
  CADENCE_META,
  combinedSubscriptionTotal,
  currencyChoices,
  renewalDayTotal,
  perMonth,
  renewalsBetween,
  type Renewal,
} from "./logic";
import {
  CADENCES,
  type Account,
  type Cadence,
  type NewSubscription,
  type Subscription,
  type SubscriptionPatch,
  type SubscriptionSuggestion,
  type Subscriptions,
} from "./types";
import {
  AmountLead,
  ChoiceSheet,
  EmptyState,
  InlineLoad,
  Lead,
  SegmentedControl,
  TabularText,
  Column,
} from "./ui";

type SheetTarget =
  | { kind: "new" }
  | { kind: "edit"; subscription: Subscription }
  | { kind: "suggestion"; suggestion: SubscriptionSuggestion };

function SubscriptionEditorSheet({
  target,
  today,
  defaultCurrency,
  currencies,
  onCreate,
  onUpdate,
  onToggleActive,
  onDismissSuggestion,
  onClose,
}: {
  target: SheetTarget;
  today: string;
  defaultCurrency: string;
  currencies: string[];
  onCreate: (input: NewSubscription) => Promise<void>;
  onUpdate: (id: number, patch: SubscriptionPatch) => Promise<void>;
  onToggleActive: (sub: Subscription, active: boolean) => Promise<void>;
  onDismissSuggestion: (suggestion: SubscriptionSuggestion) => Promise<void>;
  onClose: () => void;
}) {
  const initialName =
    target.kind === "edit"
      ? target.subscription.name
      : target.kind === "suggestion"
        ? target.suggestion.name
        : "";
  const initialCurrency =
    target.kind === "edit"
      ? target.subscription.currency
      : target.kind === "suggestion"
        ? target.suggestion.currency
        : defaultCurrency;
  const initialAmount =
    target.kind === "edit"
      ? formatAmountInput(target.subscription.amount, initialCurrency)
      : target.kind === "suggestion"
        ? formatAmountInput(target.suggestion.amount, initialCurrency)
        : "";
  const initialCadence: Cadence =
    target.kind === "edit"
      ? target.subscription.cadence
      : target.kind === "suggestion"
        ? target.suggestion.cadence
        : "monthly";
  const initialDate =
    target.kind === "edit"
      ? target.subscription.nextRenewal
      : target.kind === "suggestion"
        ? target.suggestion.nextRenewal
        : today;

  const [name, setName] = useState(initialName);
  const [amountText, setAmountText] = useState(initialAmount);
  const [currency, setCurrency] = useState(initialCurrency);
  const [cadence, setCadence] = useState<Cadence>(initialCadence);
  const [nextDate, setNextDate] = useState(initialDate);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showCurrencyPicker, setShowCurrencyPicker] = useState(false);

  const trimmed = name.trim();
  const amount = parseAmount(amountText, currency);
  const valid = trimmed.length > 0 && amount !== null && amount > 0;

  const dirty =
    trimmed !== initialName ||
    amountText !== initialAmount ||
    currency !== initialCurrency ||
    cadence !== initialCadence ||
    nextDate !== initialDate;

  const upcomingPreview = useMemo(
    () =>
      renewalDates(
        target.kind === "edit" && nextDate === initialDate && cadence === initialCadence
          ? target.subscription.anchor
          : nextDate,
        cadence,
        today,
        addDays(today, 365),
      ).slice(0, 3),
    [target, nextDate, initialDate, cadence, initialCadence, today],
  );

  const costLine =
    amount !== null && amount > 0
      ? cadence === "monthly"
        ? `${formatMoney(amount * 12, currency)} a year`
        : cadence === "yearly"
          ? `${formatMoney(perMonth({ amount, cadence }), currency)} a month`
          : `${formatMoney(perMonth({ amount, cadence }), currency)} a month, ${formatMoney(
              amount * CADENCE_META[cadence].perYear,
              currency,
            )} a year`
      : null;
  const amountRef = useRef<TextInputInstance>(null);

  const charges =
    target.kind === "edit"
      ? target.subscription.charges
      : target.kind === "suggestion"
        ? target.suggestion.charges
        : [];

  return (
    <>
      <Sheet
        title={
          target.kind === "edit"
            ? "Edit Subscription"
            : target.kind === "suggestion"
              ? "Track Subscription"
              : "New Subscription"
        }
        saveLabel={target.kind === "suggestion" ? "Track" : "Save"}
        onClose={onClose}
        dirty={dirty}
        disabled={!valid}
        onSave={async () => {
          if (!valid || amount === null) {
            throw new Error("Enter a name and a positive amount.");
          }
          if (target.kind === "edit") {
            const patch: SubscriptionPatch = {
              name: trimmed,
              amount,
              currency,
              cadence,
            };
            // Preserve the original anchor unless the user explicitly changed date or cadence.
            if (nextDate !== initialDate || cadence !== initialCadence) {
              patch.anchor = nextDate;
            }
            await onUpdate(target.subscription.id, patch);
          } else {
            await onCreate({
              name: trimmed,
              amount,
              currency,
              cadence,
              anchor: nextDate,
              suggestionKey:
                target.kind === "suggestion" ? target.suggestion.key : undefined,
            });
          }
          onClose();
        }}
      >
        <AmountLead
          top={
            <TextInput
              accessibilityLabel="Name"
              value={name}
              onChangeText={setName}
              placeholder="Name"
              placeholderTextColor={C.tertiary}
              autoFocus={target.kind === "new"}
              returnKeyType="next"
              onSubmitEditing={() => amountRef.current?.focus()}
              submitBehavior="submit"
              selectionColor={C.tint}
              maxFontSizeMultiplier={1.4}
              style={styles.name}
            />
          }
          inputRef={amountRef}
          value={amountText}
          onChangeText={setAmountText}
          currency={currency}
          onCurrencyPress={() => setShowCurrencyPicker(true)}
          line={costLine}
        />
        <View style={styles.cycle}>
          <SegmentedControl
            accessibilityLabel="Billing cycle"
            values={CADENCES.map((c) => CADENCE_META[c].label)}
            selectedIndex={CADENCES.indexOf(cadence)}
            onChange={(e) => {
              haptic.select();
              setCadence(CADENCES[e.nativeEvent.selectedSegmentIndex]);
            }}
          />
        </View>

        <Group
          footer={upcomingPreview.length > 0 ? `Renews ${upcomingPreview.map((d) => formatDate(d)).join(", ")}` : undefined}
        >
          <Row
            title="Next Renewal"
            value={formatDate(nextDate)}
            onPress={() => setShowDatePicker((v) => !v)}
          />
          {showDatePicker ? (
            <View style={styles.pickerWrap}>
              <DateTimePicker
                value={pickerDate(nextDate)}
                mode="date"
                display="inline"
                onValueChange={(_, d) => {
                  setNextDate(fromPickerDate(d));
                }}
              />
            </View>
          ) : null}
        </Group>

        {charges.length > 0 ? (
          <Group title="Recent Matching Charges">
            {charges.slice(0, 5).map((ch, idx) => (
              <Row
                key={`${ch.date}-${idx}`}
                title={formatDate(ch.date)}
                value={
                  <TabularText style={styles.val}>
                    {formatMoney(ch.amount, currency)}
                  </TabularText>
                }
              />
            ))}
          </Group>
        ) : null}

        {target.kind === "edit" ? (
          <View style={styles.actions}>
          <Group footer="Stops tracking in Money only. It doesn’t cancel the subscription with the provider.">
            <Button
              title={
                target.subscription.active ? "Stop Tracking" : "Track Again"
              }
              destructive={target.subscription.active}
              onPress={() => {
                const toggle = async () => {
                  try {
                    await onToggleActive(target.subscription, !target.subscription.active);
                    onClose();
                  } catch (error) {
                    Alert.alert("Couldn’t Update Subscription", error instanceof Error ? error.message : "Try again.");
                  }
                };
                if (dirty) discard(toggle);
                else void toggle();
              }}
            />
          </Group>
          </View>
        ) : null}
        {target.kind === "suggestion" ? (
          <View style={styles.actions}>
          <Group footer="Hides this suggestion. Its charges stay as they are.">
            <Button
              title="Dismiss Suggestion"
              destructive
              onPress={() => {
                const dismiss = async () => {
                  try {
                    await onDismissSuggestion(target.suggestion);
                    onClose();
                  } catch (error) {
                    Alert.alert("Couldn’t Dismiss", error instanceof Error ? error.message : "Try again.");
                  }
                };
                if (dirty) discard(dismiss);
                else void dismiss();
              }}
            />
          </Group>
          </View>
        ) : null}
        {showCurrencyPicker ? (
          <ChoiceSheet
            title="Currency"
            items={currencies.map((code) => ({ value: code, label: code }))}
            selected={[currency]}
            onSelect={([picked]) => setCurrency(picked)}
            onClose={() => setShowCurrencyPicker(false)}
          />
        ) : null}
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------------------
// Subscriptions Screen
// ---------------------------------------------------------------------------

export function SubscriptionsScreen({
  initialOpen,
}: {
  initialOpen?: number | "new";
}) {
  const { settings, api, notify, active: live } = useMoney();
  // The quick actions (long press, Track) close before they finish, so a failure shows as an alert. Each row's action
  // waits only on itself: Track on one row and then another both go through.
  const pending = useRef(new Set<string>());
  const run = (key: string, action: () => Promise<void>) => {
    if (pending.current.has(key)) return;
    pending.current.add(key);
    action()
      .catch((error) => { if (live()) Alert.alert("Couldn’t Finish", error instanceof Error ? error.message : "Try again."); })
      .finally(() => pending.current.delete(key));
  };

  const subsQ = useRead<Subscriptions>("/subscriptions");
  const accountsQ = useRead<Account[]>("/accounts");
  const data = subsQ.data;

  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetTarget | null>(null);
  const [handledInitial, setHandledInitial] = useState(false);

  useEffect(() => {
    if (handledInitial || !initialOpen) return;
    if (initialOpen === "new") {
      setSheet({ kind: "new" });
      setHandledInitial(true);
    } else if (data) {
      const found = data.subscriptions.find((s) => s.id === initialOpen);
      if (found) setSheet({ kind: "edit", subscription: found });
      setHandledInitial(true);
    }
  }, [initialOpen, data, handledInitial]);

  const active = useMemo(
    () =>
      (data?.subscriptions ?? [])
        .filter((s) => s.active)
        .sort((a, b) => a.nextRenewal.localeCompare(b.nextRenewal)),
    [data],
  );
  const stopped = useMemo(
    () =>
      (data?.subscriptions ?? [])
        .filter((s) => !s.active)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [data],
  );
  const suggestions = data?.suggestions ?? [];

  const stripDays = useMemo(() => {
    if (!data) return [];
    const from = data.today;
    const to = addDays(from, 34);
    const all = renewalsBetween(active, from, to);
    const byDate = new Map<string, Renewal[]>();
    for (const r of all) {
      const list = byDate.get(r.date) ?? [];
      list.push(r);
      byDate.set(r.date, list);
    }
    const result: { date: string; isToday: boolean; items: Renewal[] }[] = [];
    for (let i = 0; i < 35; i++) {
      const date = addDays(from, i);
      result.push({
        date,
        isToday: i === 0,
        items: byDate.get(date) ?? [],
      });
    }
    return result;
  }, [data, active]);

  const firstRenewalDay = useMemo(
    () => stripDays.find((d) => d.items.length > 0)?.date ?? null,
    [stripDays],
  );
  const selectedDayObj = useMemo(
    () => stripDays.find((d) => d.date === selectedDay) ?? null,
    [stripDays, selectedDay],
  );

  const combined = useMemo(
    () => (data ? combinedSubscriptionTotal(data) : null),
    [data],
  );
  const missingCurrencies = useMemo(
    () =>
      data
        ? data.totals.filter((t) => t.converted === null).map((t) => t.currency)
        : [],
    [data],
  );

  const currencies = useMemo(
    () =>
      currencyChoices(
        data?.currency ?? settings.currency ?? "GBP",
        settings.currency ?? "GBP",
        (accountsQ.data ?? []).map((a) => a.currency),
      ),
    [data?.currency, settings.currency, accountsQ.data],
  );

  const createSub = async (input: NewSubscription) => {
    await api<Subscription>("/subscriptions", { method: "POST", body: input });
    notify(`Tracking ${input.name}`);
  };

  const updateSub = async (id: number, patch: SubscriptionPatch) => {
    await api<Subscription>(`/subscriptions/${id}`, {
      method: "PATCH",
      body: patch,
    });
  };

  const toggleActive = async (sub: Subscription, nextActive: boolean) => {
    await api<Subscription>(`/subscriptions/${sub.id}`, {
      method: "PATCH",
      body: { active: nextActive },
    });
    notify(
      nextActive ? `Tracking ${sub.name} again` : `Stopped tracking ${sub.name}`,
      async () => {
        await api<Subscription>(`/subscriptions/${sub.id}`, {
          method: "PATCH",
          body: { active: !nextActive },
        });
      },
    );
  };

  const dismissSuggestion = async (s: SubscriptionSuggestion) => {
    await api("/subscriptions/dismiss", {
      method: "POST",
      body: { key: s.key, dismissed: true },
    });
    notify(`Dismissed ${s.name}`, async () => {
      await api("/subscriptions/dismiss", {
        method: "POST",
        body: { key: s.key, dismissed: false },
      });
    });
  };

  const startNew = () => {
    haptic.select();
    setSheet({ kind: "new" });
  };
  useBar({
    title: "Subscriptions",
    items: ["space", { key: "add", label: "Add Subscription", icon: "plus", disabled: !data, onPress: startNew }],
  });

  const trackSuggestion = (s: SubscriptionSuggestion) => {
    haptic.select();
    run(`suggestion-${s.key}`, () => createSub({
      name: s.name,
      amount: s.amount,
      currency: s.currency,
      cadence: s.cadence,
      anchor: s.anchor,
      suggestionKey: s.key,
    }));
  };

  const day = data && selectedDayObj ? daySum(data, selectedDayObj.items) : null;
  const lead = !data ? null : selectedDayObj && day ? (
    <Lead
      overline={`Renewing ${formatDate(selectedDayObj.date)}${day.converted ? ", Converted" : ""}`}
      figure={day.figure}
      currency={day.currency}
      sentence={selectedDayObj.items.length === 0
        ? "Nothing renews this day"
        : day.others.length > 0
          ? `Plus ${day.others.join(", ")}`
          : joinNames(selectedDayObj.items.map((item) => item.subscription.name))}
      clearLabel="Each Month"
      clearHint="Show the monthly total"
      onClear={() => setSelectedDay(null)}
    />
  ) : combined ? (
    <Lead
      overline={combined.approximate ? "Each Month, Converted" : "Each Month"}
      figure={formatMoney(combined.monthly, combined.currency)}
      currency={combined.currency}
      sentence={`${formatMoney(combined.yearly, combined.currency)} a year for ${active.length} ${active.length === 1 ? "subscription" : "subscriptions"}`}
    />
  ) : data.totals.length > 0 ? (
    <Lead
      overline="Each Month"
      figure={formatMoney(data.totals[0].monthly, data.totals[0].currency)}
      currency={data.totals[0].currency}
      sentence={data.totals.length > 1
        ? `Plus ${data.totals.slice(1).map((t) => formatMoney(t.monthly, t.currency)).join(", ")} a month`
        : `${formatMoney(data.totals[0].yearly, data.totals[0].currency)} a year`}
    />
  ) : (
    <Lead
      overline="Each Month"
      figure={formatMoney(0, data.currency)}
      currency={data.currency}
      sentence="Nothing tracked yet"
    />
  );

  const strip = data && active.length > 0 ? (
    <RenewalStripChart
      data={data}
      days={stripDays}
      selectedDate={selectedDay}
      onSelectDate={setSelectedDay}
    />
  ) : null;

  const subscriptionItem = (sub: Subscription, date = sub.nextRenewal) => {
    const monthly = sub.cadence === "monthly";
    return (
      <ContextMenu
        key={`${sub.id}-${date}`}
        id={`subscription-${sub.id}`}
        actions={() => [
          [{ id: "edit", title: "Edit", icon: "pencil", onSelected: () => setSheet({ kind: "edit", subscription: sub }) }],
          [{ id: "stop", title: "Stop Tracking", icon: "minus.circle", destructive: true, onSelected: () => run(`subscription-${sub.id}`, () => toggleActive(sub, false)) }],
        ]}
      >
        <Item
          title={sub.name}
          subtitle={monthly ? undefined : CADENCE_META[sub.cadence].label}
          value={formatMoney(sub.amount, sub.currency)}
          detail={monthly ? undefined : `${formatMoney(perMonth(sub), sub.currency)} a month`}
          onPress={() => setSheet({ kind: "edit", subscription: sub })}
        />
      </ContextMenu>
    );
  };

  const trackingList = !data ? null : selectedDayObj ? (
    selectedDayObj.items.length > 0 ? (
      <View>
        <SectionTitle title={`On ${formatDate(selectedDayObj.date)}`} />
        <List>{selectedDayObj.items.map((item) => subscriptionItem(item.subscription, item.date))}</List>
      </View>
    ) : null
  ) : active.length > 0 ? (
    <View>
      <SectionTitle title="Coming Up" />
      {byRenewal(active).map(([date, subs]) => (
        <View key={date}>
          <DayHeader title={renewalDay(date, data.today)} detail={headerSum(data, date, subs)} />
          <List>{subs.map((sub) => subscriptionItem(sub))}</List>
        </View>
      ))}
    </View>
  ) : suggestions.length === 0 ? (
    <View style={styles.empty}>
      <TextAction title="Add Subscription" icon="plus" onPress={startNew} />
    </View>
  ) : null;

  const suggestionsList =
    suggestions.length > 0 ? (
      <View>
        <SectionTitle title="Possible Subscriptions" />
        <List>
          {suggestions.map((s) => (
            <ContextMenu
              key={s.key}
              id={`suggestion-${s.key}`}
              actions={() => [
                [{ id: "track", title: "Track", icon: "plus.circle", onSelected: () => trackSuggestion(s) }],
                [{ id: "dismiss", title: "Dismiss", icon: "xmark.circle", onSelected: () => run(`suggestion-${s.key}`, () => dismissSuggestion(s)) }],
              ]}
            >
              <Item
                title={s.name}
                subtitle={`${CADENCE_META[s.cadence].label}, next ${formatDate(s.nextRenewal)}`}
                value={formatMoney(s.amount, s.currency)}
                onPress={() => setSheet({ kind: "suggestion", suggestion: s })}
                chevron={false}
                trailing={<QuickAction title="Track" label={`Track ${s.name}`} onPress={() => trackSuggestion(s)} />}
              />
            </ContextMenu>
          ))}
        </List>
        <Note>Found in repeating charges. Nothing is tracked until you choose Track.</Note>
      </View>
    ) : null;

  const stoppedList =
    stopped.length > 0 ? (
      <View>
        <SectionTitle title="Not Tracking" />
        <List>
          {stopped.map((sub) => (
            <Item
              key={sub.id}
              title={sub.name}
              subtitle={`${formatMoney(sub.amount, sub.currency)} every ${CADENCE_META[sub.cadence].every.toLowerCase()}`}
              onPress={() => setSheet({ kind: "edit", subscription: sub })}
              chevron={false}
              trailing={<QuickAction title="Track" label={`Track ${sub.name} again`} onPress={() => {
                haptic.select();
                run(`subscription-${sub.id}`, () => toggleActive(sub, true));
              }} />}
            />
          ))}
        </List>
      </View>
    ) : null;

  const missingNote = data && !combined && missingCurrencies.length > 0 ? (
    <Note>{`No exchange rate for ${missingCurrencies.join(", ")}, so each currency is totalled on its own.`}</Note>
  ) : null;

  return (
    <Page>
      {subsQ.isLoading && !data ? (
        <InlineLoad />
      ) : subsQ.error ? (
        <InlineLoad error={subsQ.error} retry={() => void subsQ.refetch()} />
      ) : !data ? (
        <EmptyState
          icon="repeat"
          title="No subscriptions yet"
          actionLabel="Add Subscription"
          onAction={startNew}
        />
      ) : (
        <Column gap={0}>
          {lead}
          {missingNote}
          {strip}
          {trackingList}
          {suggestionsList}
          {stoppedList}
        </Column>
      )}

      {sheet && data ? (
        <SubscriptionEditorSheet
          target={sheet}
          today={data.today}
          defaultCurrency={data.currency || settings.currency || "GBP"}
          currencies={currencies}
          onCreate={createSub}
          onUpdate={updateSub}
          onToggleActive={toggleActive}
          onDismissSuggestion={dismissSuggestion}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </Page>
  );
}

function byRenewal(subs: Subscription[]): [string, Subscription[]][] {
  const days = new Map<string, Subscription[]>();
  for (const sub of subs) days.set(sub.nextRenewal, [...(days.get(sub.nextRenewal) ?? []), sub]);
  return [...days];
}

function renewalDay(date: string, today: string): string {
  const label = inDaysLabel(date, today);
  return label.startsWith("In ") ? `${formatDate(date)}, ${label.toLowerCase()}` : label;
}

function daySum(data: Subscriptions, items: Renewal[]) {
  const total = renewalDayTotal(data, items);
  return {
    figure: formatMoney(total.amount, total.currency),
    currency: total.currency,
    converted: total.converted,
    others: total.others.map((other) => formatMoney(other.amount, other.currency)),
  };
}

function headerSum(data: Subscriptions, date: string, subs: Subscription[]): string | undefined {
  if (subs.length < 2) return undefined;
  const sum = daySum(data, subs.map((subscription) => ({ date, subscription })));
  if (sum.others.length > 0) return undefined;
  return sum.converted ? `About ${sum.figure}` : sum.figure;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** A row's own small action in the tint ("Track"), apart from opening the row. */
function QuickAction({ title, label, onPress }: { title: string; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={10} onPress={onPress}
      style={({ pressed }) => [styles.quick, pressed && styles.dim]}>
      <Text style={styles.quickText}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  empty: { paddingHorizontal: 20, paddingTop: 20 },
  quick: { paddingHorizontal: 4, paddingVertical: 6 },
  quickText: { fontSize: 17, color: C.tint },
  dim: { opacity: 0.5 },
  val: {
    fontSize: 16,
    color: support,
  },
  name: { alignSelf: "stretch", textAlign: "center", color: C.label, fontSize: 20, fontWeight: "600", paddingVertical: 4 },
  cycle: { paddingHorizontal: 20, paddingTop: 2, paddingBottom: 18 },
  actions: { paddingTop: 24 },
  pickerWrap: {
    paddingHorizontal: 8,
    paddingBottom: 8,
  },
});

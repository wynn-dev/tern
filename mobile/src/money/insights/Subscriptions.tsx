import DateTimePicker from "@react-native-community/datetimepicker";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { C } from "@/components/theme";
import { haptic } from "@/lib/haptics";
import {
  Button,
  Field,
  Group,
  IconButton,
  Page,
  Row,
  Sheet,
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
  ChoiceSheet,
  EmptyState,
  Hairline,
  InlineLoad,
  NoticeRow,
  SegmentedControl,
  Surface,
  TabularText,
  useWideLayout,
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
  onClose,
}: {
  target: SheetTarget;
  today: string;
  defaultCurrency: string;
  currencies: string[];
  onCreate: (input: NewSubscription) => Promise<void>;
  onUpdate: (id: number, patch: SubscriptionPatch) => Promise<void>;
  onToggleActive: (sub: Subscription, active: boolean) => Promise<void>;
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
    target.kind === "new"
      ? trimmed.length > 0 || amountText.length > 0
      : trimmed !== initialName ||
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
            ? target.subscription.name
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
        <Group>
          <Field
            label="Name"
            value={name}
            onChangeText={setName}
            placeholder="iCloud+"
            autoFocus={target.kind === "new"}
          />
          <Field
            label={`Amount (${currency})`}
            value={amountText}
            onChangeText={setAmountText}
            keyboardType="decimal-pad"
            placeholder="9.99"
          />
          <Row
            title="Currency"
            value={currency}
            onPress={() => setShowCurrencyPicker(true)}
          />
        </Group>

        <View style={{ gap: 8 }}>
          <Text style={styles.caption}>Billing Cycle</Text>
          <SegmentedControl
            values={CADENCES.map((c) => CADENCE_META[c].label)}
            selectedIndex={CADENCES.indexOf(cadence)}
            onChange={(e) => {
              haptic.select();
              setCadence(CADENCES[e.nativeEvent.selectedSegmentIndex]);
            }}
          />
        </View>

        <Group title="Schedule">
          <Row
            title="Next renewal"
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
          {upcomingPreview.length > 0 ? (
            <Row
              title="Upcoming"
              subtitle={upcomingPreview.map((d) => formatDate(d)).join(", ")}
            />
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
          <Group footer="Stopping only removes this renewal from tracking in Money. It does not cancel your billing with the provider.">
            <Button
              title={
                target.subscription.active ? "Stop Tracking" : "Track Again"
              }
              destructive={target.subscription.active}
              onPress={() => {
                void onToggleActive(
                  target.subscription,
                  !target.subscription.active,
                ).then(onClose);
              }}
            />
          </Group>
        ) : null}
      </Sheet>

      {showCurrencyPicker ? (
        <ChoiceSheet
          title="Currency"
          items={currencies.map((code) => ({ value: code, label: code }))}
          selected={[currency]}
          onSelect={([picked]) => setCurrency(picked)}
          onClose={() => setShowCurrencyPicker(false)}
        />
      ) : null}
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
  const { settings, api, notify } = useMoney();
  const client = useQueryClient();
  const wide = useWideLayout();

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

  const invalidate = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["/subscriptions"] }),
      client.invalidateQueries(),
    ]);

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
    await invalidate();
    notify(`Tracking ${input.name}`);
  };

  const updateSub = async (id: number, patch: SubscriptionPatch) => {
    await api<Subscription>(`/subscriptions/${id}`, {
      method: "PATCH",
      body: patch,
    });
    await invalidate();
  };

  const toggleActive = async (sub: Subscription, nextActive: boolean) => {
    await api<Subscription>(`/subscriptions/${sub.id}`, {
      method: "PATCH",
      body: { active: nextActive },
    });
    await invalidate();
    notify(
      nextActive ? `Tracking ${sub.name} again` : `Stopped tracking ${sub.name}`,
      async () => {
        await api<Subscription>(`/subscriptions/${sub.id}`, {
          method: "PATCH",
          body: { active: !nextActive },
        });
        await invalidate();
      },
    );
  };

  const dismissSuggestion = async (s: SubscriptionSuggestion) => {
    await api("/subscriptions/dismiss", {
      method: "POST",
      body: { key: s.key, dismissed: true },
    });
    await invalidate();
    notify(`Dismissed ${s.name}`, async () => {
      await api("/subscriptions/dismiss", {
        method: "POST",
        body: { key: s.key, dismissed: false },
      });
      await invalidate();
    });
  };

  const summaryBlock = data ? (
    <Surface>
      <View style={styles.summaryHead}>
        <Text style={styles.kicker}>TRACKED COST</Text>
        {combined ? (
          <>
            <TabularText style={styles.heroNum}>
              {combined.approximate ? "~" : ""}
              {formatMoney(combined.monthly, combined.currency)}
              <Text style={styles.perMonthTag}> / month</Text>
            </TabularText>
            <Text style={styles.subLine}>
              {`${formatMoney(combined.yearly, combined.currency)} a year across ${active.length} tracked`}
            </Text>
          </>
        ) : data.totals.length > 0 ? (
          <View style={{ gap: 6, marginTop: 2 }}>
            {data.totals.map((t) => (
              <View key={t.currency} style={styles.nativeRow}>
                <TabularText style={styles.mediumNum}>
                  {formatMoney(t.monthly, t.currency)}
                  <Text style={styles.perMonthTag}> / mo</Text>
                </TabularText>
                <TabularText style={styles.subLine}>
                  {`${formatMoney(t.yearly, t.currency)} / yr`}
                </TabularText>
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.subLine}>No tracked subscriptions yet</Text>
        )}
      </View>

      {!combined && missingCurrencies.length > 0 ? (
        <>
          <Hairline />
          <NoticeRow
            tone="warning"
            text={`Missing exchange rates for ${missingCurrencies.join(", ")}. Totals are kept in their native currencies.`}
          />
        </>
      ) : null}

      {active.length > 0 ? (
        <>
          <Hairline />
          <View style={styles.stripHead}>
            <Text style={styles.stripTitle}>Next 5 Weeks</Text>
            {selectedDay ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelectedDay(null)}
                hitSlop={8}
              >
                <Text style={styles.linkSm}>Clear</Text>
              </Pressable>
            ) : firstRenewalDay ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  haptic.select();
                  setSelectedDay(firstRenewalDay);
                }}
                hitSlop={8}
              >
                <Text style={styles.linkSm}>
                  Next on {formatDate(firstRenewalDay)}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <RenewalStripChart
            data={data}
            days={stripDays}
            selectedDate={selectedDay}
            onSelectDate={setSelectedDay}
          />
          {selectedDayObj ? (
            <>
              <Hairline />
              {selectedDayObj.items.length > 0 ? (
                selectedDayObj.items.map((item, idx) => (
                  <View key={`${item.subscription.id}-${idx}`}>
                    {idx > 0 ? <Hairline /> : null}
                    <Row
                      title={item.subscription.name}
                      subtitle={formatDate(selectedDayObj.date)}
                      value={
                        <TabularText style={styles.valBold}>
                          {formatMoney(
                            item.subscription.amount,
                            item.subscription.currency,
                          )}
                        </TabularText>
                      }
                      onPress={() =>
                        setSheet({
                          kind: "edit",
                          subscription: item.subscription,
                        })
                      }
                    />
                  </View>
                ))
              ) : (
                <Row
                  title={`No renewals on ${formatDate(selectedDayObj.date)}`}
                />
              )}
            </>
          ) : null}
        </>
      ) : null}
    </Surface>
  ) : null;

  const trackingList = (
    <Group title="Tracking">
      {active.length > 0 ? (
        active.map((sub) => {
          const monthly = perMonth(sub);
          const subtitle =
            sub.cadence === "monthly"
              ? `${inDaysLabel(sub.nextRenewal, data!.today)} (${formatDate(sub.nextRenewal)})`
              : `${CADENCE_META[sub.cadence].every} (${formatMoney(monthly, sub.currency)}/mo)  ${inDaysLabel(sub.nextRenewal, data!.today)}`;
          return (
            <Row
              key={sub.id}
              title={sub.name}
              subtitle={subtitle}
              value={
                <TabularText style={styles.valBold}>
                  {formatMoney(sub.amount, sub.currency)}
                </TabularText>
              }
              onPress={() => setSheet({ kind: "edit", subscription: sub })}
            />
          );
        })
      ) : (
        <Row
          title="No tracked subscriptions"
          subtitle="Tap + to add one, or opt into a suggestion below"
        />
      )}
    </Group>
  );

  const suggestionsList =
    suggestions.length > 0 ? (
      <Group
        title="Possible Subscriptions"
        footer="Detected from repeating charges. Nothing is tracked until you opt in."
      >
        {suggestions.map((s) => (
          <View key={s.key} style={styles.suggestionRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setSheet({ kind: "suggestion", suggestion: s })}
              style={({ pressed }) => [
                styles.suggestionBody,
                pressed && { backgroundColor: C.selected },
              ]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={1} style={styles.sugTitle}>
                  {s.name}
                </Text>
                <Text numberOfLines={1} style={styles.sugSub}>
                  {`${CADENCE_META[s.cadence].every}  Next ${formatDate(s.nextRenewal)}`}
                </Text>
              </View>
              <TabularText style={styles.valBold}>
                {formatMoney(s.amount, s.currency)}
              </TabularText>
            </Pressable>
            <View style={styles.sugActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  haptic.select();
                  void createSub({
                    name: s.name,
                    amount: s.amount,
                    currency: s.currency,
                    cadence: s.cadence,
                    anchor: s.anchor,
                    suggestionKey: s.key,
                  });
                }}
                style={({ pressed }) => [styles.actionBtn, pressed && styles.dim]}
              >
                <Text style={[styles.actionBtnText, { color: C.tint }]}>
                  Track
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  haptic.select();
                  void dismissSuggestion(s);
                }}
                style={({ pressed }) => [styles.actionBtn, pressed && styles.dim]}
              >
                <Text style={styles.actionBtnText}>Dismiss</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </Group>
    ) : null;

  const stoppedList =
    stopped.length > 0 ? (
      <Group title="Not Tracking">
        {stopped.map((sub) => (
          <Row
            key={sub.id}
            title={sub.name}
            subtitle={`${formatMoney(sub.amount, sub.currency)} ${CADENCE_META[sub.cadence].every.toLowerCase()}`}
            value="Track again"
            onPress={() => void toggleActive(sub, true)}
          />
        ))}
      </Group>
    ) : null;

  return (
    <Page
      title="Subscriptions"
      action={
        <IconButton
          title="Add subscription"
          icon="plus"
          onPress={() => {
            haptic.select();
            setSheet({ kind: "new" });
          }}
        />
      }
    >
      {subsQ.isLoading && !data ? (
        <InlineLoad />
      ) : subsQ.error ? (
        <InlineLoad error={subsQ.error} retry={() => void subsQ.refetch()} />
      ) : !data ? (
        <EmptyState
          icon="repeat"
          title="No subscriptions yet"
          actionLabel="Add Subscription"
          onAction={() => setSheet({ kind: "new" })}
        />
      ) : wide ? (
        <View style={styles.wideSplit}>
          <View style={{ flex: 1.05, gap: 20 }}>
            {summaryBlock}
            {suggestionsList}
          </View>
          <View style={{ flex: 1, gap: 20 }}>
            {trackingList}
            {stoppedList}
          </View>
        </View>
      ) : (
        <View style={{ gap: 20 }}>
          {summaryBlock}
          {trackingList}
          {suggestionsList}
          {stoppedList}
        </View>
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
          onClose={() => setSheet(null)}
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
  summaryHead: {
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 4,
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
  mediumNum: {
    fontSize: 22,
    fontWeight: "700",
    letterSpacing: -0.4,
    color: C.label,
  },
  perMonthTag: {
    fontSize: 16,
    fontWeight: "500",
    color: C.secondary,
  },
  subLine: {
    fontSize: 14,
    color: C.secondary,
  },
  nativeRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
  },
  stripHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  stripTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: C.secondary,
  },
  linkSm: {
    fontSize: 14,
    fontWeight: "500",
    color: C.tint,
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
  caption: {
    fontSize: 15,
    fontWeight: "600",
    color: C.secondary,
    marginHorizontal: 16,
  },
  pickerWrap: {
    paddingHorizontal: 8,
    paddingBottom: 8,
  },
  suggestionRow: {
    paddingBottom: 10,
  },
  suggestionBody: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 8,
  },
  sugTitle: {
    fontSize: 17,
    color: C.label,
  },
  sugSub: {
    fontSize: 14,
    color: C.secondary,
  },
  sugActions: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 18,
  },
  actionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderCurve: "continuous",
    backgroundColor: C.selected,
  },
  actionBtnText: {
    fontSize: 14,
    fontWeight: "600",
    color: C.secondary,
  },
  dim: { opacity: 0.5 },
});

import DateTimePicker from "@react-native-community/datetimepicker";
import { haptic } from "@/lib/haptics";
import { router, Stack } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useMemo, useRef, useState } from "react";
import { ActionSheetIOS, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { Toggle } from "@/components/Toggle";
import { C } from "@/components/theme";
import { calendarKey, calName, dayOf, defaultCalendar, nextSlot, startOfDay, useCal, whenText, type Draft } from "@/lib/calendar";
import { createEvent } from "@/lib/calendar-data";
import { api, queryClient, useAccounts, useToast } from "@/lib/client";
import { useCalendars } from "@/lib/useCalendar";

/** The calendar quick add used last, while the app runs: the next one starts there. */
let lastKey: string | null = null;

/** Quick add: a title, when, and which calendar. Anything more is for Google Calendar. */
export default function NewEvent() {
  const accounts = useAccounts().data?.accounts ?? [];
  const cals = useCalendars().data?.calendars ?? [];
  const writable = useMemo(() => cals.filter((c) => c.writable), [cals]);
  const [draft, setDraft] = useState<Draft>(() => {
    const { draft: from, anchor } = useCal.getState();
    const slot = from ?? nextSlot(anchor);
    return { summary: "", allDay: !!from?.allDay, start: slot.start, end: slot.end, lastDay: startOfDay(slot.start), accountId: "", calendarId: "" };
  });
  const [saving, setSaving] = useState(false);
  const where = useRef<TextInputInstance>(null);
  const picked = writable.find((c) => c.account_id === draft.accountId && c.id === draft.calendarId) ?? defaultCalendar(cals, lastKey);
  const account = (id: string) => accounts.find((a) => a.id === id);
  const canAdd = !!draft.summary.trim() && !!picked && !saving;
  // something typed isn't thrown away by a stray tap or swipe: Cancel asks, and the sheet won't swipe away
  const dirty = !!draft.summary.trim() || !!draft.location?.trim();
  const cancel = () => {
    if (!dirty) return router.back();
    ActionSheetIOS.showActionSheetWithOptions({ options: ["Discard Event", "Keep Editing"], destructiveButtonIndex: 0, cancelButtonIndex: 1 }, (i) => i === 0 && router.back());
  };

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setStart = (start: number) =>
    setDraft((d) => {
      // moving the start moves the end with it, keeping how long it is
      const length = d.end - d.start;
      const lastDay = Math.max(startOfDay(start), d.lastDay + (startOfDay(start) - startOfDay(d.start)));
      return { ...d, start, end: start + length, lastDay };
    });

  const pickCalendar = () => {
    const options = writable.map((c) => `${calName(c, account(c.account_id))}${accounts.length > 1 ? ` · ${account(c.account_id)?.email ?? ""}` : ""}`);
    ActionSheetIOS.showActionSheetWithOptions({ title: "Add to", options: [...options, "Cancel"], cancelButtonIndex: options.length }, (i) => {
      const c = writable[i];
      if (c) set({ accountId: c.account_id, calendarId: c.id });
    });
  };

  const add = async () => {
    if (!picked || !canAdd) return;
    setSaving(true);
    try {
      const event = await createEvent(queryClient, api, { ...draft, accountId: picked.account_id, calendarId: picked.id }, Intl.DateTimeFormat().resolvedOptions().timeZone);
      lastKey = calendarKey(picked);
      haptic.success();
      useToast.getState().show(`Added to ${calName(picked, account(picked.account_id))} · ${whenText(event, true)}`);
      // an all-day event's start is UTC midnight: its day is its date, not that instant's local day
      // the grid goes to it, scrolled to its time
      if (event.all_day) useCal.getState().setAnchor(dayOf(event));
      else useCal.getState().revealAt(event.start);
      router.back();
    } catch (e) {
      setSaving(false);
      haptic.error();
      // an alert: the toast would sit behind this sheet
      Alert.alert("Couldn't add it", e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: "New Event", headerLargeTitle: false, gestureEnabled: !dirty }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" onPress={cancel} accessibilityLabel="Cancel" />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="checkmark" variant="prominent" disabled={!canAdd} onPress={() => void add()} accessibilityLabel="Add" />
      </Stack.Toolbar>
      <ScrollView style={{ backgroundColor: C.groupedBg }} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">
        <View style={styles.group}>
          <TextInput
            style={styles.titleInput}
            placeholder="Title"
            placeholderTextColor={C.tertiary}
            value={draft.summary}
            onChangeText={(summary) => set({ summary })}
            autoFocus
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => where.current?.focus()}
            accessibilityLabel="Title"
          />
          <TextInput
            ref={where}
            style={[styles.whereInput, styles.sepTop]}
            placeholder="Location"
            placeholderTextColor={C.tertiary}
            value={draft.location ?? ""}
            onChangeText={(location) => set({ location })}
            returnKeyType="done"
            submitBehavior="blurAndSubmit"
            onSubmitEditing={() => void add()}
            textContentType="fullStreetAddress"
            accessibilityLabel="Location"
          />
        </View>

        <View style={styles.group}>
          <View style={[styles.row, styles.sep]}>
            <Text style={styles.rowLabel}>All-day</Text>
            <Toggle value={draft.allDay} onValueChange={(allDay) => set({ allDay })} />
          </View>
          <View style={[styles.row, styles.sep]}>
            <Text style={styles.rowLabel}>Starts</Text>
            <DateTimePicker
              value={new Date(draft.start)}
              mode={draft.allDay ? "date" : "datetime"}
              display="compact"
              minuteInterval={5}
              onValueChange={(_, d) => setStart(d.getTime())}
              accessibilityLabel="Starts"
            />
          </View>
          <View style={styles.row}>
            <Text style={styles.rowLabel}>Ends</Text>
            {draft.allDay ? (
              <DateTimePicker value={new Date(Math.max(draft.lastDay, startOfDay(draft.start)))} minimumDate={new Date(startOfDay(draft.start))} mode="date" display="compact" onValueChange={(_, d) => set({ lastDay: startOfDay(d.getTime()) })} accessibilityLabel="Ends" />
            ) : (
              <DateTimePicker value={new Date(draft.end)} minimumDate={new Date(draft.start)} mode="datetime" display="compact" minuteInterval={5} onValueChange={(_, d) => set({ end: d.getTime() })} accessibilityLabel="Ends" />
            )}
          </View>
        </View>

        {writable.length ? (
          <View style={styles.group}>
            <Pressable onPress={pickCalendar} disabled={writable.length < 2} style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]} accessibilityRole="button" accessibilityLabel={`Calendar, ${picked ? calName(picked, account(picked.account_id)) : ""}`}
              accessibilityHint={writable.length > 1 ? "Picks another calendar" : undefined}>
              <Text style={styles.rowLabel}>Calendar</Text>
              <View style={styles.value}>
                <View style={[styles.dot, { backgroundColor: picked?.color }]} />
                <Text style={styles.valueText} numberOfLines={1}>
                  {picked ? calName(picked, account(picked.account_id)) : ""}
                </Text>
                {writable.length > 1 ? <SymbolView name="chevron.up.chevron.down" size={13} tintColor={C.secondary} /> : null}
              </View>
            </Pressable>
          </View>
        ) : (
          <Text style={styles.footer}>None of your calendars takes new events: the ones here are shared with you to see, subscribed, or kept by Google. Allow calendar access for an account in Tern on your computer to add events to its calendar.</Text>
        )}
        {picked && accounts.length > 1 ? <Text style={styles.footer}>{account(picked.account_id)?.email}</Text> : null}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 20 },
  group: { backgroundColor: C.cell, borderRadius: 12, overflow: "hidden", borderCurve: "continuous" },
  titleInput: { fontSize: 20, fontWeight: "600", color: C.label, paddingHorizontal: 16, paddingVertical: 14 },
  whereInput: { fontSize: 17, color: C.label, paddingVertical: 14, marginLeft: 16, paddingRight: 16 },
  sepTop: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.separator },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 52, paddingHorizontal: 16, gap: 12 },
  sep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  rowLabel: { fontSize: 17, color: C.label },
  value: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  valueText: { fontSize: 17, color: C.secondary, flexShrink: 1 },
  dot: { width: 11, height: 11, borderRadius: 6 },
  footer: { fontSize: 13, color: C.secondary, marginHorizontal: 16, marginTop: -12, lineHeight: 18 },
});

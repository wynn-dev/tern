import DateTimePicker from "@react-native-community/datetimepicker";
import { haptic } from "@/lib/haptics";
import { router, Stack } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ActionSheetIOS, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance, type TextInputInstance } from "react-native";
import { askScope } from "@/components/Calendar/askScope";
import { Toggle } from "@/components/Toggle";
import { useSheetInsets } from "@/lib/useSheetInsets";
import { C, GROUP_RADIUS } from "@/components/theme";
import { ALL_DAY_ALERTS, alertLabel, alertsShown, alertText, calendarKey, calName, dayOf, defaultCalendar, draftOf, eventEdit, MAX_ALERTS, nextSlot, RESPONSE_WORD, startOfDay, TIMED_ALERTS, typedGuests, useCal, whenText, type Draft, type DraftGuest } from "@/lib/calendar";
import { suggest } from "@/lib/compose";
import { createEvent } from "@/lib/calendar-data";
import { defaultEnd, endNotBefore, REPEATS, repeatChoice, repeatEnd, repeatText, withChoice, withEnd } from "@/lib/repeat";
import { api, queryClient, useAccounts, useToast } from "@/lib/client";
import { changeEvent, useCalendars } from "@/lib/useCalendar";

/** The calendar quick add used last, while the app runs: the next one starts there. */
let lastKey: string | null = null;

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Quick add: a title, when and how often, which calendar, guests, alerts and notes, in Calendar's order; the rest is for
 * Google Calendar. The same sheet edits an event (from its sheet's Edit): filled in, on its own calendar, saving only
 * what changed.
 */
export default function NewEvent() {
  // folded, the Duo's rail runs down the right edge, over the sheet: the groups stop short of it, as Settings' do
  const { left, right } = useSheetInsets();
  const accounts = useAccounts().data?.accounts ?? [];
  const cals = useCalendars().data?.calendars ?? [];
  const writable = useMemo(() => cals.filter((c) => c.writable), [cals]);
  const [editing] = useState(() => useCal.getState().editing);
  // the next quick add starts empty
  useEffect(() => () => useCal.getState().setEditing(null), []);
  const [draft, setDraft] = useState<Draft>(() => {
    if (editing) return draftOf(editing);
    const { draft: from, anchor } = useCal.getState();
    const slot = from ?? nextSlot(anchor);
    // an all-day draft pressed out over several days ends on the last of them (its end is the day after)
    const lastDay = startOfDay(from?.allDay ? Math.max(slot.start, slot.end - 1) : slot.start);
    return { summary: "", allDay: !!from?.allDay, start: slot.start, end: slot.end, lastDay, accountId: "", calendarId: "", guests: [], alerts: null, repeat: "" };
  });
  // an address half typed in Invitees goes with the event, as Mail sends one left in To
  const [typing, setTyping] = useState("");
  const [saving, setSaving] = useState(false);
  const where = useRef<TextInputInstance>(null);
  const invitees = useRef<TextInputInstance>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const inviteesAt = useRef(0);
  const picked = writable.find((c) => c.account_id === draft.accountId && c.id === draft.calendarId) ?? (editing ? undefined : defaultCalendar(cals, lastKey));
  const account = (id: string) => accounts.find((a) => a.id === id);
  const mine = accounts.map((a) => a.email.toLowerCase());
  const typed = typedGuests(typing, (draft.guests ?? []).map((g) => g.email), mine);
  // what's saved: the draft, with any address still in Invitees
  const final: Draft = typed.add.length ? { ...draft, guests: [...(draft.guests ?? []), ...typed.add] } : draft;
  const changes = editing ? eventEdit(editing, final, zone()) : null;
  const canAdd = !!draft.summary.trim() && !!picked && !saving && (!changes || Object.keys(changes.edit).length > 0);
  // something typed isn't thrown away by a stray tap or swipe: Cancel asks, and the sheet won't swipe away
  const dirty = changes
    ? Object.keys(changes.edit).length > 0 || !!typing.trim()
    : !!draft.summary.trim() || !!draft.location?.trim() || !!draft.description?.trim() || !!final.guests?.length || draft.alerts != null || !!draft.repeat || !!typing.trim();
  const cancel = () => {
    if (!dirty) return router.back();
    ActionSheetIOS.showActionSheetWithOptions({ options: [editing ? "Discard Changes" : "Discard Event", "Keep Editing"], destructiveButtonIndex: 0, cancelButtonIndex: 1 }, (i) => i === 0 && router.back());
  };

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setStart = (start: number) =>
    setDraft((d) => {
      // moving the start moves the end with it, keeping how long it is
      const length = d.end - d.start;
      const lastDay = Math.max(startOfDay(start), d.lastDay + (startOfDay(start) - startOfDay(d.start)));
      // a repeat can't end before it starts: its end comes along
      return { ...d, start, end: start + length, lastDay, repeat: d.repeat && endNotBefore(d.repeat, start, d.allDay) };
    });

  // alerts for times don't fit a day (and the other way round): switching starts again from the calendar's own, or
  // (editing) the event's own for the kind it was
  const setAllDay = (allDay: boolean) =>
    setDraft((d) => {
      // a repeat's end day stays; Google writes it as a date for an all-day event, else as the day's last second
      const end = d.repeat ? repeatEnd(d.repeat, d.start, d.allDay) : null;
      const repeat = d.repeat && end && "day" in end ? withEnd(d.repeat, end.day, allDay) : d.repeat;
      return { ...d, allDay, repeat, alerts: editing && allDay === !!editing.all_day ? draftOf(editing).alerts : null };
    });
  const alerts = alertsShown(draft.alerts, picked, draft.allDay);
  const alertRows = Math.max(alerts.length, Math.min(MAX_ALERTS, alerts.length + 1));
  const pickAlert = (i: number) => {
    const choices = draft.allDay ? ALL_DAY_ALERTS : TIMED_ALERTS;
    const options = ["None", ...choices.map((m) => alertText(m, draft.allDay))];
    ActionSheetIOS.showActionSheetWithOptions({ title: alertLabel(i), options: [...options, "Cancel"], cancelButtonIndex: options.length }, (k) => {
      if (k >= options.length) return;
      haptic.select();
      const next = [...alerts];
      if (k === 0) next.splice(i, 1);
      else next[i] = choices[k - 1];
      set({ alerts: [...new Set(next)].sort((a, b) => b - a) });
    });
  };

  // Repeat: Calendar's choices, and (editing) the event's own when it's more than those ("Every weekday"), to go back to
  const rule = draft.repeat;
  const choice = rule === undefined ? null : repeatChoice(rule, draft.start);
  const own = editing ? draftOf(editing).repeat : undefined;
  const ownText = (r: string) => repeatText(withEnd(r, null, draft.allDay), draft.start, draft.allDay) ?? "Custom";
  const custom = own && !repeatChoice(own, draft.start) ? own : null;
  const repeatLabel = rule === undefined ? "" : choice ? choice.label : ownText(rule);
  const ends = rule ? repeatEnd(rule, draft.start, draft.allDay) : null;
  const endLabel = !ends || "never" in ends ? "Never" : "count" in ends ? (ends.count === 1 ? "After 1 time" : `After ${ends.count} times`) : "";
  const pickRepeat = () => {
    const options = [...(custom ? [ownText(custom)] : []), ...REPEATS.map((r) => r.label)];
    ActionSheetIOS.showActionSheetWithOptions({ title: "Repeat", options: [...options, "Cancel"], cancelButtonIndex: options.length }, (k) => {
      if (k >= options.length) return;
      haptic.select();
      // the event's own rule as it was, end and all; else the choice, keeping the end set
      if (custom && k === 0) return set({ repeat: custom });
      const r = REPEATS[k - (custom ? 1 : 0)];
      if (r !== choice) setDraft((d) => ({ ...d, repeat: endNotBefore(withChoice(d.repeat ?? "", r.rule), d.start, d.allDay) }));
    });
  };
  const pickEnd = () =>
    ActionSheetIOS.showActionSheetWithOptions({ title: "End Repeat", options: ["Never", "On Date", "Cancel"], cancelButtonIndex: 2 }, (k) => {
      if (k > 1 || !rule) return;
      haptic.select();
      set({ repeat: withEnd(rule, k === 1 ? defaultEnd(rule, draft.start) : null, draft.allDay) });
    });

  const pickCalendar = () => {
    const options = writable.map((c) => `${calName(c, account(c.account_id))}${accounts.length > 1 ? ` · ${account(c.account_id)?.email ?? ""}` : ""}`);
    ActionSheetIOS.showActionSheetWithOptions({ title: "Add to", options: [...options, "Cancel"], cancelButtonIndex: options.length }, (i) => {
      const c = writable[i];
      if (c) set({ accountId: c.account_id, calendarId: c.id });
    });
  };

  const save = () => {
    if (!editing || !changes || !canAdd) return;
    askScope(
      editing,
      "Save",
      async (scope) => {
        setSaving(true);
        const saved = await changeEvent(editing, changes.next, changes.edit, scope, { inSheet: true });
        if (!saved) return setSaving(false);
        haptic.success();
        // the event's sheet under this one shows it as saved (a series split from here on has a new id)
        useCal.getState().setSheet([saved]);
        router.back();
      },
      { futureOnly: changes.edit.repeat !== undefined },
    );
  };

  // what's left in Invitees that isn't an address (half typed, mistyped, a name not picked) isn't dropped unsaid
  const invitesWrong = () => {
    if (!typed.wrong.length) return false;
    const many = typed.wrong.length > 1;
    haptic.warning();
    Alert.alert(
      many ? "Some Invitees Aren't Right" : "An Invitee Isn't Right",
      `${typed.wrong.map((b) => `“${b}”`).join(", ")} ${many ? "aren't email addresses" : "isn't an email address"}. Fix it, or clear it to ${editing ? "save" : "add"} the event without it.`,
    );
    return true;
  };

  const add = async () => {
    if (!canAdd || invitesWrong()) return;
    if (editing) return save();
    if (!picked) return;
    setSaving(true);
    try {
      const event = await createEvent(queryClient, api, { ...final, accountId: picked.account_id, calendarId: picked.id }, zone());
      lastKey = calendarKey(picked);
      haptic.success();
      const invited = final.guests?.length ? ` · ${final.guests.length === 1 ? "Invitation" : "Invitations"} sent` : "";
      useToast.getState().show(`Added to ${calName(picked, account(picked.account_id))} · ${whenText(event, true)}${invited}`);
      // an all-day event's start is UTC midnight: its day is its date, not that instant's local day
      // the grid goes to it, scrolled to its time
      if (event.all_day) useCal.getState().showDay(dayOf(event));
      else useCal.getState().revealAt(event.start);
      router.back();
    } catch (e) {
      setSaving(false);
      haptic.error();
      // an alert: the toast would sit behind this sheet
      Alert.alert("Couldn't Add the Event", e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: editing ? "Edit Event" : "New Event", headerLargeTitle: false, gestureEnabled: !dirty }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" onPress={cancel} accessibilityLabel="Cancel" />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="checkmark" variant="prominent" disabled={!canAdd} onPress={() => void add()} accessibilityLabel={editing ? "Save" : "Add"} />
      </Stack.Toolbar>
      <ScrollView ref={scroll} style={{ backgroundColor: C.groupedBg }} contentContainerStyle={[styles.page, { paddingLeft: 16 + left, paddingRight: 16 + right }]} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic"
        // the keyboard leaves Invitees' suggestions and Notes in view, and a drag down puts it away
        automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive"
        // VoiceOver's scrub does what Cancel does, asking first if there's something to keep, as Compose's
        onAccessibilityEscape={cancel}>
        <View style={styles.group}>
          <TextInput
            style={styles.titleInput}
            placeholder="Title"
            placeholderTextColor={C.tertiary}
            value={draft.summary}
            onChangeText={(summary) => set({ summary })}
            autoFocus={!editing}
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
            // on to Invitees, as Title's goes on here: Return doesn't add the event before its guests and alerts
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => invitees.current?.focus()}
            textContentType="fullStreetAddress"
            accessibilityLabel="Location"
          />
        </View>

        <View style={styles.group}>
          <View style={[styles.row, styles.sep]}>
            <Text style={styles.rowLabel}>All-day</Text>
            <Toggle value={draft.allDay} onValueChange={setAllDay} accessibilityLabel="All-day" />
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
          <View style={[styles.row, rule !== undefined && styles.sep]}>
            <Text style={styles.rowLabel}>Ends</Text>
            {draft.allDay ? (
              <DateTimePicker value={new Date(Math.max(draft.lastDay, startOfDay(draft.start)))} minimumDate={new Date(startOfDay(draft.start))} mode="date" display="compact" onValueChange={(_, d) => set({ lastDay: startOfDay(d.getTime()) })} accessibilityLabel="Ends" />
            ) : (
              <DateTimePicker value={new Date(draft.end)} minimumDate={new Date(draft.start)} mode="datetime" display="compact" minuteInterval={5} onValueChange={(_, d) => set({ end: d.getTime() })} accessibilityLabel="Ends" />
            )}
          </View>
          {/* a time of a series whose rule Tern hasn't had from Google: how it repeats stays as it is */}
          {rule !== undefined ? (
            <Pressable onPress={pickRepeat} style={({ pressed }) => [styles.row, !!rule && styles.sep, pressed && { backgroundColor: C.selected }]} accessibilityRole="button" accessibilityLabel={`Repeat, ${repeatLabel}`}>
              <Text style={styles.rowLabel}>Repeat</Text>
              <View style={styles.value}>
                <Text style={styles.valueText} numberOfLines={2}>
                  {repeatLabel}
                </Text>
                <SymbolView name="chevron.up.chevron.down" size={13} tintColor={C.secondary} />
              </View>
            </Pressable>
          ) : null}
          {rule && ends && "day" in ends ? (
            <View style={styles.row}>
              <Text style={styles.rowLabel}>End Repeat</Text>
              <View style={styles.value}>
                <DateTimePicker value={new Date(ends.day)} minimumDate={new Date(startOfDay(draft.start))} mode="date" display="compact" onValueChange={(_, d) => set({ repeat: withEnd(rule, startOfDay(d.getTime()), draft.allDay) })} accessibilityLabel="End Repeat" />
                <Pressable onPress={() => { haptic.select(); set({ repeat: withEnd(rule, null, draft.allDay) }); }} hitSlop={10} style={({ pressed }) => [styles.clearEnd, pressed && { opacity: 0.4 }]} accessibilityRole="button" accessibilityLabel="Repeat Forever" accessibilityHint="Takes off the end date">
                  <SymbolView name="xmark.circle.fill" size={20} tintColor={C.tertiary} />
                </Pressable>
              </View>
            </View>
          ) : rule ? (
            <Pressable onPress={pickEnd} style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]} accessibilityRole="button" accessibilityLabel={`End Repeat, ${endLabel}`}>
              <Text style={styles.rowLabel}>End Repeat</Text>
              <View style={styles.value}>
                <Text style={styles.valueText} numberOfLines={1}>
                  {endLabel}
                </Text>
                <SymbolView name="chevron.up.chevron.down" size={13} tintColor={C.secondary} />
              </View>
            </Pressable>
          ) : null}
        </View>

        {editing ? (
          <View style={styles.group}>
            {/* an event stays on its calendar: moving it to another is for Google Calendar */}
            <View style={styles.row} accessible accessibilityLabel={`Calendar, ${picked ? calName(picked, account(picked.account_id)) : ""}`}>
              <Text style={styles.rowLabel}>Calendar</Text>
              <View style={styles.value}>
                <View style={[styles.dot, { backgroundColor: picked?.color }]} />
                <Text style={styles.valueText} numberOfLines={1}>
                  {picked ? calName(picked, account(picked.account_id)) : ""}
                </Text>
              </View>
            </View>
          </View>
        ) : writable.length ? (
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

        <View style={styles.wrap} onLayout={(e) => (inviteesAt.current = e.nativeEvent.layout.y)}>
          <Invitees field={invitees} guests={draft.guests ?? []} onChange={(guests) => set({ guests })} typing={typing} onTyping={setTyping} mine={mine} editing={!!editing}
            // the field goes up to the top, so its suggestions show above the keyboard, as Mail's To does
            onSuggest={(y) => scroll.current?.scrollTo({ y: Math.max(0, inviteesAt.current + y - 8), animated: true })} />
        </View>

        <View style={styles.group}>
          {Array.from({ length: alertRows }, (_, i) => (
            <Pressable key={i} onPress={() => pickAlert(i)} style={({ pressed }) => [styles.row, i < alertRows - 1 && styles.sep, pressed && { backgroundColor: C.selected }]} accessibilityRole="button"
              accessibilityLabel={`${alertLabel(i)}, ${alerts[i] !== undefined ? alertText(alerts[i], draft.allDay) : draft.allDay && draft.alerts == null ? "Default" : "None"}`}>
              <Text style={styles.rowLabel}>{alertLabel(i)}</Text>
              <View style={styles.value}>
                <Text style={styles.valueText} numberOfLines={1}>
                  {alerts[i] !== undefined ? alertText(alerts[i], draft.allDay) : draft.allDay && draft.alerts == null ? "Default" : "None"}
                </Text>
                <SymbolView name="chevron.up.chevron.down" size={13} tintColor={C.secondary} />
              </View>
            </Pressable>
          ))}
        </View>

        {draft.description !== undefined || !editing ? (
          <View style={styles.group}>
            <TextInput
              style={styles.notesInput}
              placeholder="Notes"
              placeholderTextColor={C.tertiary}
              value={draft.description ?? ""}
              onChangeText={(description) => set({ description })}
              multiline
              scrollEnabled={false}
              accessibilityLabel="Notes"
            />
          </View>
        ) : null}

      </ScrollView>
    </>
  );
}

/**
 * Invitees, as Calendar has them: each guest a row with their answer and a ✕, then a field that takes an address (or a
 * pasted list) with the people your mail knows suggested under it. Google sends the invitations.
 */
function Invitees({ field, guests, onChange, typing, onTyping, mine, editing, onSuggest }: { field: RefObject<TextInputInstance | null>; onSuggest: (y: number) => void; guests: DraftGuest[]; onChange: (g: DraftGuest[]) => void; typing: string; onTyping: (s: string) => void; mine: string[]; editing: boolean }) {
  const contacts = useQuery({ queryKey: ["contacts"], queryFn: () => api.contacts(), staleTime: 5 * 60_000 });
  const [bad, setBad] = useState(false);
  const taken = new Set([...guests.map((g) => g.email), ...mine]);
  const suggestions = suggest(contacts.data?.contacts ?? [], typing, taken, 4);
  // where the field is in the group, to bring it up when suggestions open under it
  const fieldAt = useRef(0);
  const suggesting = suggestions.length > 0;
  useEffect(() => {
    if (suggesting) onSuggest(fieldAt.current);
  }, [suggesting]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (more: DraftGuest[]) => {
    haptic.select();
    onChange([...guests, ...more]);
  };
  // an address ends at a comma, a semicolon or a space, as in Mail's To; Return takes it too
  const take = (text: string, done: boolean, quiet = false) => {
    setBad(false);
    if (!done && !/[,;\s]$/.test(text)) return onTyping(text);
    const { add: found, rest } = typedGuests(text, guests.map((g) => g.email), mine);
    if (found.length) add(found);
    onTyping(found.length || done ? rest : text);
    // Return on something that isn't an address: it stays, in red, to fix
    if (done && rest && !quiet) {
      setBad(true);
      haptic.error();
    }
  };
  const remove = (g: DraftGuest) => {
    haptic.select();
    onChange(guests.filter((x) => x.email !== g.email));
  };
  return (
    <>
      <View style={styles.group}>
        {guests.map((g) => (
          <View key={g.email} style={[styles.guest, styles.sep]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.guestName} numberOfLines={1}>
                {g.name || g.email}
              </Text>
              {g.name || g.response ? (
                <Text style={styles.guestSub} numberOfLines={1}>
                  {[g.name ? g.email : "", g.response ? RESPONSE_WORD[g.response] : ""].filter(Boolean).join(" · ")}
                </Text>
              ) : null}
            </View>
            <Pressable onPress={() => remove(g)} hitSlop={10} style={({ pressed }) => [styles.removeGuest, pressed && { opacity: 0.4 }]} accessibilityRole="button" accessibilityLabel={`Remove ${g.name || g.email}`}>
              <SymbolView name="xmark.circle.fill" size={20} tintColor={C.tertiary} />
            </Pressable>
          </View>
        ))}
        <View style={styles.row} onLayout={(e) => (fieldAt.current = e.nativeEvent.layout.y)}>
          <TextInput
            ref={field}
            style={[styles.guestInput, bad && { color: C.red }]}
            placeholder={guests.length ? "Add Another" : "Add Invitees"}
            placeholderTextColor={C.tertiary}
            value={typing}
            onChangeText={(t) => take(t, false)}
            // Return takes what's typed and stays for the next; on nothing, it puts the keyboard away
            onSubmitEditing={() => (typing.trim() ? take(typing, true) : field.current?.blur())}
            onBlur={() => typing.trim() && take(typing, true, true)}
            submitBehavior="submit"
            returnKeyType="done"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            accessibilityLabel="Add Invitees"
            accessibilityHint="An email address; Google sends them an invitation"
          />
        </View>
        {suggestions.map((c) => (
          <Pressable
            key={c.email}
            onPress={() => {
              add([{ name: c.name, email: c.email }]);
              onTyping("");
              field.current?.focus();
            }}
            style={({ pressed }) => [styles.suggestion, styles.sepTop, pressed && { backgroundColor: C.selected }]}
            accessibilityRole="button"
            accessibilityLabel={c.name ? `${c.name}, ${c.email}` : c.email}
            accessibilityHint="Invites them"
          >
            <Text style={styles.guestName} numberOfLines={1}>
              {c.name || c.email}
            </Text>
            {c.name ? (
              <Text style={styles.guestSub} numberOfLines={1}>
                {c.email}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </View>
      {guests.length ? <Text style={styles.footer}>{editing ? "Google emails anyone you add or take off, and tells the guests when the time or place changes." : "Google emails each of them an invitation."}</Text> : null}
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 20 },
  wrap: { gap: 20 },
  group: { backgroundColor: C.cell, borderRadius: GROUP_RADIUS, overflow: "hidden", borderCurve: "continuous" },
  titleInput: { fontSize: 20, fontWeight: "600", color: C.label, paddingHorizontal: 16, paddingVertical: 14 },
  notesInput: { fontSize: 17, lineHeight: 22, color: C.label, paddingHorizontal: 16, paddingTop: 13, paddingBottom: 13, minHeight: 88, textAlignVertical: "top" },
  whereInput: { fontSize: 17, color: C.label, paddingVertical: 14, marginLeft: 16, paddingRight: 16 },
  sepTop: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.separator },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 52, paddingHorizontal: 16, gap: 12 },
  sep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  rowLabel: { fontSize: 17, color: C.label },
  value: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  valueText: { fontSize: 17, color: C.secondary, flexShrink: 1 },
  dot: { width: 11, height: 11, borderRadius: 6 },
  guest: { flexDirection: "row", alignItems: "center", minHeight: 52, paddingLeft: 16, paddingRight: 12, paddingVertical: 8, gap: 10 },
  guestName: { fontSize: 17, color: C.label },
  guestSub: { fontSize: 13, color: C.secondary, marginTop: 1 },
  clearEnd: { width: 28, height: 32, alignItems: "center", justifyContent: "center", marginRight: -4 },
  removeGuest: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  guestInput: { flex: 1, fontSize: 17, color: C.label, paddingVertical: 14 },
  suggestion: { paddingHorizontal: 16, paddingVertical: 8, minHeight: 52, justifyContent: "center" },
  footer: { fontSize: 13, color: C.secondary, marginHorizontal: 16, marginTop: -12, lineHeight: 18 },
});

import { router } from "expo-router";
import { haptic } from "@/lib/haptics";
import { askScope } from "@/components/Calendar/askScope";
import * as WebBrowser from "expo-web-browser";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useState } from "react";
import { type ColorValue, Linking, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Rsvp, RsvpNote } from "@/components/Calendar/Rsvp";
import { addressMenu } from "@/components/address";
import { C, GROUP_RADIUS } from "@/components/theme";
import { alertsShown, alertText, eventAlerts, answerable, busyOnly, calendarOf, canChange, calName, colorOf, eventKey, guestTally, KIND_LABEL, linkParts, myNote, plain, RESPONSE_WORD, time, title, useCal, viewOnlyReason, whenText } from "@/lib/calendar";
import { useAccounts } from "@/lib/client";
import { eventRepeatText } from "@/lib/repeat";
import { displayName } from "@/lib/format";
import { linesAt } from "@/lib/reader";
import type { Attendee, CalEvent, Response } from "@/lib/types";
import { removeEvent, useAnswer, useCalendarMap, useFresh } from "@/lib/useCalendar";

const open = (url: string) => {
  if (/^https?:/i.test(url)) void WebBrowser.openBrowserAsync(url, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
  else void Linking.openURL(url).catch(() => {});
};

/** A line of the sheet's small 13 pt text at the default size. */
const SMALL_LINE = 16;

// the system's colours, which follow light and dark: dark mode's own greens and reds were too pale on a light sheet
const ANSWER_ICON: Record<Response, { name: SymbolViewProps["name"]; color: ColorValue }> = {
  accepted: { name: "checkmark.circle.fill", color: C.green },
  tentative: { name: "questionmark.circle.fill", color: C.orange },
  declined: { name: "xmark.circle.fill", color: C.red },
  needsAction: { name: "circle", color: C.gray },
};

/**
 * The sheet over the calendar: one event, or everything at a busy time to pick from. A sheet rather than a pane, so the
 * grid keeps its width unfolded, and the same sheet folded.
 */
export default function EventSheet() {
  const sheet = useCal((s) => s.sheet) ?? [];
  const events = useFresh(sheet);
  const [picked, setPicked] = useState<string | null>(null);
  const one = events.length === 1 ? events[0] : events.find((e) => eventKey(e) === picked);

  if (!events.length) return <View style={styles.page} />;
  if (one) return <Detail e={one} back={events.length > 1 ? () => setPicked(null) : undefined} />;
  return <List events={events} onPick={(e) => setPicked(eventKey(e))} />;
}

// the sheet has no close button: VoiceOver's escape (a two-finger Z) closes it. On the sheet's own ScrollView, as a
// form sheet sizes and scrolls by its first child: a View round it leaves the sheet blank.
const close = () => router.back();

function List({ events, onPick }: { events: CalEvent[]; onPick: (e: CalEvent) => void }) {
  const cals = useCalendarMap();
  const accounts = useAccounts().data?.accounts ?? [];
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} onAccessibilityEscape={close}>
      <Text style={styles.listHead}>{events.length} at the same time</Text>
      <View style={styles.group}>
        {events.map((e, i) => {
          const cal = calendarOf(cals, e);
          const r = e.self_response;
          return (
            <Pressable key={eventKey(e)} onPress={() => onPick(e)} style={({ pressed }) => [styles.listRow, pressed && { backgroundColor: C.selected }]} accessibilityRole="button">
              <View style={[styles.listBar, { backgroundColor: colorOf(e, cal) }, r === "needsAction" && { backgroundColor: "transparent", borderWidth: 1.5, borderColor: colorOf(e, cal) }]} />
              <View style={[styles.listInner, i < events.length - 1 && styles.sep]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.listTitle, r === "declined" && styles.struck]} numberOfLines={2}>
                    {title(e)}
                  </Text>
                  <Text style={styles.listSub} numberOfLines={1}>
                    {e.all_day ? "All day" : `${time(e.start)} – ${time(e.end)}`}
                    {r && r !== "accepted" ? ` · ${RESPONSE_WORD[r]}` : ""}
                    {cal ? ` · ${calName(cal, accounts.find((a) => a.id === e.account_id))}` : ""}
                  </Text>
                </View>
                <SymbolView name="chevron.right" size={13} weight="semibold" tintColor={C.tertiary} />
              </View>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

function Detail({ e, back }: { e: CalEvent; back?: () => void }) {
  const cals = useCalendarMap();
  const cal = calendarOf(cals, e);
  const account = useAccounts().data?.accounts.find((a) => a.id === e.account_id);
  const answer = useAnswer({ inSheet: true });
  const reason = cal ? viewOnlyReason(cal) : "";
  const guests = [...e.attendees].sort((a, b) => Number(!!b.organizer) - Number(!!a.organizer) || Number(!!b.self) - Number(!!a.self));
  const [allGuests, setAllGuests] = useState(false);
  const { fontScale } = useWindowDimensions();
  const shownGuests = allGuests ? guests : guests.slice(0, 8);
  const description = e.description ? plain(e.description) : "";
  // the alerts that will go off for it, its own or its calendar's, as Calendar lists them under the place
  const alerts = alertsShown(eventAlerts(e.reminders), cal, !!e.all_day);
  const declined = e.self_response === "declined" || e.status === "cancelled";
  // yours to change: on a calendar you can write to, and not a guest's copy of someone else's event
  const mine = canChange(e, cal, account?.email) && e.status !== "cancelled";
  const edit = () => {
    useCal.getState().setEditing(e);
    router.push("/new-event");
  };
  const remove = () =>
    askScope(e, "Delete", (scope) => {
      haptic.warning();
      router.back();
      void removeEvent(e, scope);
    });

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} onAccessibilityEscape={back ?? close}>
      {back ? (
        <Pressable onPress={back} style={styles.back} accessibilityRole="button" hitSlop={8}>
          <SymbolView name="chevron.left" size={14} weight="semibold" tintColor={C.tint} />
          <Text style={styles.backText}>All at this time</Text>
        </Pressable>
      ) : null}

      <View style={styles.head}>
        <View style={[styles.headBar, { backgroundColor: colorOf(e, cal) }]} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.title, declined && { color: C.secondary }, declined && styles.struck]} selectable accessibilityRole="header">
            {title(e)}
          </Text>
          <Text style={styles.when}>{whenText(e, true)}</Text>
          {e.recurring_id || e.rrule ? (
            <View style={styles.inline} accessible accessibilityLabel={eventRepeatText(e)}>
              <SymbolView name="repeat" size={12} tintColor={C.secondary} />
              <Text style={[styles.small, { flexShrink: 1 }]}>{eventRepeatText(e)}</Text>
            </View>
          ) : null}
          {e.status === "cancelled" ? <Text style={[styles.small, { color: C.red }]}>The organizer cancelled this event</Text> : null}
        </View>
        {mine ? (
          <Pressable onPress={edit} hitSlop={10} style={({ pressed }) => [styles.edit, pressed && { opacity: 0.5 }]} accessibilityRole="button" accessibilityLabel="Edit Event">
            <Text style={styles.editText}>Edit</Text>
          </Pressable>
        ) : null}
      </View>

      {busyOnly(e, cal) ? <Text style={styles.note}>{cal?.name ?? "They"} shared only when they're busy, not what.</Text> : null}

      {e.self_response && answerable(e, cal) && e.status !== "cancelled" ? (
        <View style={styles.block}>
          <Text style={styles.label}>Going?</Text>
          <Rsvp value={e.self_response} pending={answer.pending} onChange={(r) => void answer.event(e, r)} />
          {e.self_response !== "needsAction" ? (
            <RsvpNote note={myNote(e)} to={e.organizer && !e.organizer.email.endsWith("calendar.google.com") ? displayName(e.organizer) : undefined} pending={answer.pending} onSend={(n) => void answer.event(e, e.self_response!, n)} />
          ) : null}
          {e.recurring_id ? <Text style={styles.foot}>Your answer goes for every time it repeats.</Text> : null}
        </View>
      ) : null}

      {e.meet || e.location || alerts.length ? (
        <View style={styles.group}>
          {e.meet ? (
            <Item icon="video.fill" onPress={() => open(e.meet)} last={!e.location && !alerts.length} tint>
              Join with Google Meet
            </Item>
          ) : null}
          {e.location ? (
            <Item icon="mappin.and.ellipse" last={!alerts.length} onPress={/^https?:/i.test(e.location) ? () => open(e.location) : () => open(`https://maps.apple.com/?q=${encodeURIComponent(e.location)}`)}>
              {e.location}
            </Item>
          ) : null}
          {alerts.length ? (
            <Item icon="bell" last label={`Alert, ${alerts.map((m) => alertText(m, !!e.all_day)).join(", ")}`}>
              {alerts.map((m) => alertText(m, !!e.all_day)).join("\n")}
            </Item>
          ) : null}
        </View>
      ) : null}

      {guests.length ? (
        <View style={styles.block}>
          <Text style={styles.label}>
            {guests.length} {guests.length === 1 ? "guest" : "guests"}
            <Text style={{ fontWeight: "400" }}> · {guestTally(guests)}</Text>
          </Text>
          <View style={styles.group}>
            {shownGuests.map((g, i) => (
              <Guest key={g.email} g={g} last={i === shownGuests.length - 1 && (allGuests || guests.length <= 8)} />
            ))}
            {!allGuests && guests.length > 8 ? (
              <Item icon="person.2" onPress={() => setAllGuests(true)} last tint>
                Show all {guests.length}
              </Item>
            ) : null}
          </View>
        </View>
      ) : null}

      {description ? (
        <Text style={styles.description} selectable>
          {linkParts(description).map((p, i) =>
            p.url ? (
              <Text key={i} style={{ color: C.tint }} onPress={() => open(p.url!)} accessibilityRole="link">
                {p.text}
              </Text>
            ) : (
              p.text
            ),
          )}
        </Text>
      ) : null}

      <View style={styles.footer}>
        {/* the dot centred on the first line, as the line wraps at the larger sizes */}
        <View style={[styles.inline, { alignItems: "flex-start" }]}>
          <View style={{ height: Math.round(SMALL_LINE * fontScale), justifyContent: "center" }}>
            <View style={[styles.dot, { backgroundColor: colorOf(e, cal) }]} />
          </View>
          <Text style={[styles.small, { flex: 1 }]} numberOfLines={linesAt(1, fontScale)}>
            {cal ? `${calName(cal, account)} · ${KIND_LABEL[cal.kind]}` : "Calendar"}
            {account ? ` · ${account.email}` : ""}
          </Text>
        </View>
        {reason ? (
          <View style={[styles.inline, { alignItems: "flex-start" }]}>
            <SymbolView name={cal?.kind === "subscribed" ? "dot.radiowaves.up.forward" : "lock.fill"} size={12} tintColor={C.secondary} style={{ marginTop: 2 }} />
            <Text style={[styles.small, { flex: 1 }]}>View only. {reason}.</Text>
          </View>
        ) : null}
        {e.link ? (
          <Pressable onPress={() => open(e.link)} accessibilityRole="link" style={styles.inline} hitSlop={6}>
            <Text style={[styles.small, { color: C.tint }]}>Open in Google Calendar</Text>
            <SymbolView name="arrow.up.right" size={11} tintColor={C.tint} />
          </Pressable>
        ) : null}
      </View>

      {mine ? (
        <Pressable onPress={remove} style={({ pressed }) => [styles.group, styles.delete, pressed && { backgroundColor: C.selected }]} accessibilityRole="button">
          <Text style={styles.deleteText}>Delete Event</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

function Item({ icon, children, onPress, last, tint, label }: { icon: SymbolViewProps["name"]; children: React.ReactNode; onPress?: () => void; last?: boolean; tint?: boolean; label?: string }) {
  return (
    // a row with nothing to do doesn't flash when pressed; not `disabled`, which VoiceOver reads as "dimmed"
    <Pressable onPress={onPress} style={({ pressed }) => [styles.item, pressed && onPress && { backgroundColor: C.selected }]} accessibilityRole={onPress ? "button" : "text"} accessibilityLabel={label}>
      <SymbolView name={icon} size={17} tintColor={tint ? C.tint : C.secondary} style={{ width: 22 }} />
      <View style={[styles.itemInner, !last && styles.sep]}>
        <Text style={[styles.itemText, tint && { color: C.tint }]} numberOfLines={3}>
          {children}
        </Text>
      </View>
    </Pressable>
  );
}

/** A guest, and a tap offering to write to them or copy their address, as Calendar's guest list leads to their card. */
function Guest({ g, last }: { g: Attendee; last: boolean }) {
  const icon = ANSWER_ICON[g.response];
  const { fontScale } = useWindowDimensions();
  // you, or a guest with no address, have nothing to offer: no pressed flash either, as Item
  const inert = g.self || !g.email;
  return (
    <Pressable
      onPress={inert ? undefined : () => addressMenu(g)}
      style={({ pressed }) => [styles.item, pressed && !inert && { backgroundColor: C.selected }]}
      accessibilityRole={inert ? undefined : "button"}
      accessibilityLabel={`${g.self ? "You" : displayName(g)}, ${RESPONSE_WORD[g.response]}${g.organizer ? ", organizer" : ""}${g.comment ? `, note: ${g.comment}` : ""}`}
      accessibilityHint={inert ? undefined : "New message or copy the address"}
    >
      <SymbolView name={icon.name} size={17} tintColor={icon.color} style={{ width: 22 }} />
      <View style={[styles.itemInner, !last && styles.sep]}>
        <Text style={styles.itemText} numberOfLines={linesAt(1, fontScale)}>
          {g.self ? "You" : displayName(g)}
          {g.organizer ? <Text style={{ color: C.secondary }}> · organizer</Text> : null}
          {g.optional ? <Text style={{ color: C.secondary }}> · optional</Text> : null}
        </Text>
        {/* the note they sent with their answer, as Google Calendar shows it under their name */}
        {g.comment ? (
          <Text style={styles.guestNote} numberOfLines={linesAt(2, fontScale)}>
            {`“${g.comment}”`}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.groupedBg },
  content: { padding: 20, paddingTop: 24, paddingBottom: 48, gap: 18 },
  back: { flexDirection: "row", alignItems: "center", gap: 4, marginBottom: -6 },
  backText: { fontSize: 16, color: C.tint },
  head: { flexDirection: "row", gap: 12 },
  edit: { alignSelf: "flex-start", paddingTop: 3 },
  editText: { fontSize: 17, color: C.tint },
  delete: { minHeight: 48, alignItems: "center", justifyContent: "center" },
  deleteText: { fontSize: 17, color: C.red },
  headBar: { width: 5, borderRadius: 3 },
  title: { fontSize: 22, fontWeight: "700", color: C.label, letterSpacing: -0.4 },
  when: { fontSize: 15, color: C.label, marginTop: 4 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  small: { fontSize: 13, lineHeight: SMALL_LINE, color: C.secondary },
  guestNote: { fontSize: 14, lineHeight: 19, color: C.secondary, marginTop: 1 },
  note: { fontSize: 14, color: C.secondary },
  block: { gap: 8 },
  label: { fontSize: 13, fontWeight: "600", color: C.secondary, textTransform: "none", marginLeft: 4 },
  foot: { fontSize: 13, color: C.secondary, marginLeft: 4 },
  group: { backgroundColor: C.cell, borderRadius: GROUP_RADIUS, overflow: "hidden", borderCurve: "continuous" },
  // a grouped row as Settings, New Event and Calendars have them: 17 pt (Body) from a 16 pt inset, so the sheet's rows
  // match its own Delete Event and the sheets beside it
  item: { flexDirection: "row", alignItems: "center", paddingLeft: 16, gap: 12, minHeight: 44 },
  itemInner: { flex: 1, minHeight: 44, justifyContent: "center", paddingRight: 16, paddingVertical: 11 },
  itemText: { fontSize: 17, color: C.label },
  sep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  description: { fontSize: 15, lineHeight: 21, color: C.label },
  footer: { gap: 2, marginTop: 4 },
  dot: { width: 9, height: 9, borderRadius: 3 },
  struck: { textDecorationLine: "line-through" },
  listHead: { fontSize: 20, fontWeight: "700", color: C.label, letterSpacing: -0.3 },
  listRow: { flexDirection: "row", alignItems: "stretch", paddingLeft: 14, gap: 12 },
  listBar: { width: 4, borderRadius: 2, marginVertical: 10 },
  listInner: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 10, paddingRight: 14 },
  listTitle: { fontSize: 16, fontWeight: "500", color: C.label },
  listSub: { fontSize: 13, color: C.secondary, marginTop: 2 },
});

import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { dayLabel, fromIsoDay, inviteCancelled, inviteEvent, myNote, overlapsText, useCal, whenText } from "@/lib/calendar";
import { useAccounts } from "@/lib/client";
import { displayName } from "@/lib/format";
import { openPlace } from "@/lib/nav";
import { eventRepeatText } from "@/lib/repeat";
import { accessibilitySize, inviteTitleLines, linesAt } from "@/lib/reader";
import type { Invite } from "@/lib/types";
import { useAnswer, useInvites } from "@/lib/useCalendar";
import { Rsvp, RsvpNote } from "./Calendar/Rsvp";
import { C } from "./theme";

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * An invite in the open thread: the event, what else you have then, and Yes / Maybe / No, answered on Google Calendar
 * so the organizer hears of it, as in Tern on the computer.
 */
export function InviteCards({ account, thread }: { account: string; thread: string }) {
  const { data } = useInvites(account, thread);
  const invites = data?.invites ?? [];
  if (!invites.length) return null;
  return (
    <View style={{ gap: 10, marginTop: 10 }}>
      {invites.map((inv) => (
        <InviteCard key={inv.message_id} account={account} thread={thread} invite={inv} />
      ))}
    </View>
  );
}

function InviteCard({ account, thread, invite: inv }: { account: string; thread: string; invite: Invite }) {
  const accounts = useAccounts().data?.accounts ?? [];
  const email = (id: string) => accounts.find((a) => a.id === id)?.email;
  const answer = useAnswer();
  const { fontScale } = useWindowDimensions();
  // at the accessibility sizes the date goes above the title, which then has the card's whole width
  const stacked = accessibilitySize(fontScale);
  const e = inviteEvent(inv);
  const day = e.all_day ? fromIsoDay(e.start_date) : e.start;
  const cancelled = inviteCancelled(inv);
  const organizer = inv.ics.organizer;
  const guests = inv.ics.attendees.length;
  const from = [organizer ? `From ${displayName(organizer)}` : "", guests > 1 ? `${guests} guests` : ""].filter(Boolean).join(" · ");

  const seeInCalendar = () => {
    if (!inv.event) return;
    const s = useCal.getState();
    s.setAnchor(day);
    s.setSheet([inv.event]);
    openPlace("calendar");
    router.push("/event");
  };

  return (
    <View style={styles.card} accessibilityLabel={`Invitation: ${e.summary}`}>
      <View style={[styles.top, stacked && styles.topStacked]}>
        <View style={styles.badge} accessibilityElementsHidden>
          {/* a picture of a date, not text to read: past a point it grows no more, so "DEC" never breaks in two */}
          <Text style={styles.badgeMonth} maxFontSizeMultiplier={1.4}>{dayLabel(day, { month: "short" }).toUpperCase()}</Text>
          <Text style={styles.badgeDay} maxFontSizeMultiplier={1.4}>{new Date(day).getDate()}</Text>
        </View>
        <View style={stacked ? { gap: 2 } : { flex: 1, minWidth: 0, gap: 2 }}>
          <View style={styles.titleRow}>
            <Text style={[styles.title, cancelled && styles.cancelled]} numberOfLines={inviteTitleLines(fontScale)}>
              {e.summary || "Untitled event"}
            </Text>
            {cancelled ? <Text style={styles.tagRed}>Cancelled</Text> : inv.ics.method === "REQUEST" && inv.ics.sequence > 0 ? <Text style={styles.tag}>Updated</Text> : null}
          </View>
          <Text style={styles.line}>
            {whenText(e, true)}
            {/* "· every weekday": the calendar's rule, else the invite's */}
            {inv.ics.rrule || e.rrule ? ` · ${lowerFirst(eventRepeatText({ ...e, rrule: e.rrule || inv.ics.rrule || null }))}` : ""}
          </Text>
          {e.location ? (
            <Text style={styles.line} numberOfLines={linesAt(1, fontScale)}>
              {e.location}
            </Text>
          ) : null}
          {from ? (
            <Text style={styles.line} numberOfLines={linesAt(1, fontScale)}>
              {from}
            </Text>
          ) : null}
        </View>
      </View>

      {inv.conflicts.length && !cancelled ? (
        <View style={styles.conflicts}>
          <SymbolView name="exclamationmark.triangle.fill" size={13} tintColor={C.orange} style={{ marginTop: 1 }} />
          <Text style={styles.conflictText}>{overlapsText(inv.conflicts, account, email)}</Text>
        </View>
      ) : null}

      <View style={styles.bottom}>
        {cancelled ? (
          <Text style={styles.line}>The organizer cancelled this event.</Text>
        ) : !inv.granted ? (
          <Text style={styles.line}>To answer here, open Calendar in Tern on your computer and choose Allow calendar access for {email(account) ?? "this account"}.</Text>
        ) : (
          <>
            <Rsvp value={inv.response} pending={answer.pending} onChange={(r) => void answer.invite(account, thread, inv, r)} />
            {inv.response && inv.response !== "needsAction" ? (
              <RsvpNote note={myNote(inv.event)} to={organizer ? displayName(organizer) : undefined} pending={answer.pending} onSend={(n) => void answer.invite(account, thread, inv, inv.response!, n)} />
            ) : null}
            {inv.event ? (
              <Pressable onPress={seeInCalendar} style={styles.see} accessibilityRole="button" hitSlop={{ top: 13, bottom: 13, left: 8, right: 8 }}>
                <SymbolView name="calendar" size={14} tintColor={C.tint} />
                <Text style={styles.seeText}>See in Calendar</Text>
              </Pressable>
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, backgroundColor: C.cell, overflow: "hidden", borderCurve: "continuous", borderWidth: StyleSheet.hairlineWidth, borderColor: C.separator },
  top: { flexDirection: "row", gap: 12, padding: 14 },
  topStacked: { flexDirection: "column", alignItems: "flex-start", gap: 10 },
  badge: { minWidth: 46, borderRadius: 9, overflow: "hidden", backgroundColor: C.bg, alignItems: "center", borderCurve: "continuous" },
  badgeMonth: { width: "100%", textAlign: "center", fontSize: 10, fontWeight: "700", color: "white", backgroundColor: C.red, paddingVertical: 2, paddingHorizontal: 4, letterSpacing: 0.4 },
  badgeDay: { fontSize: 20, fontWeight: "600", color: C.label, paddingVertical: 3, fontVariant: ["tabular-nums"] },
  // "Updated" or "Cancelled" goes under a title that needs the whole width, rather than squeezing it to a column
  titleRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 8 },
  title: { flexShrink: 1, fontSize: 16, fontWeight: "600", color: C.label },
  cancelled: { color: C.secondary, textDecorationLine: "line-through" },
  tag: { fontSize: 12, color: C.secondary },
  tagRed: { fontSize: 12, fontWeight: "600", color: C.red },
  line: { fontSize: 14, color: C.secondary },
  conflicts: { flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.separator },
  conflictText: { flex: 1, fontSize: 13.5, lineHeight: 18, color: C.orange },
  bottom: { gap: 10, padding: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.separator },
  see: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },
  seeText: { fontSize: 15, color: C.tint },
});

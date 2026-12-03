import { useMemo } from "react";
import { ActivityIndicator, Pressable, SectionList, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { agendaDays, calendarOf, calName, colorOf, dayLabel, daySpan, eventKey, sameDay, time, title } from "@/lib/calendar";
import type { Account, CalEvent, Calendar } from "@/lib/types";
import { Empty } from "../EmptyState";
import { C } from "../theme";

type Props = {
  from: number;
  to: number;
  events: CalEvent[];
  cals: Map<string, Calendar>;
  accounts: Account[];
  now: number;
  loading: boolean;
  onEvent: (e: CalEvent) => void;
  onEndReached: () => void;
  onDay: (day: number) => void;
};

/** No events: the shared empty message, centred in the part you can see between the header and the bars. */
function NothingOn() {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <Empty icon="calendar" title="Nothing on" line="No events these weeks." />
    </View>
  );
}

/** Day by day, what's on: every calendar's events in one list, with each calendar's colour. */
export function Agenda({ from, to, events, cals, accounts, now, loading, onEvent, onEndReached, onDay }: Props) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const sections = useMemo(() => agendaDays(from, to, events, today).map((d) => ({ day: d.day, data: d.events.length ? d.events : [null] })), [from, to, events, today]);
  const multi = accounts.length > 1;

  if (!sections.length && !loading) {
    return (
      <SafeAreaProvider style={styles.empty}>
        <NothingOn />
      </SafeAreaProvider>
    );
  }

  return (
    <SectionList
      sections={sections}
      keyExtractor={(e, i) => (e ? eventKey(e) : `none-${i}`)}
      stickySectionHeadersEnabled
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: C.bg }}
      onEndReachedThreshold={0.5}
      onEndReached={onEndReached}
      ListFooterComponent={loading ? <ActivityIndicator style={{ margin: 20 }} /> : <View style={{ height: 120 }} />}
      renderSectionHeader={({ section }) => {
        const isToday = section.day === today;
        return (
          <Pressable onPress={() => onDay(section.day)} style={styles.dayHead} accessibilityRole="header">
            <Text style={[styles.dayText, section.day < today && { color: C.secondary }, isToday && { color: C.red }]}>
              {isToday ? "Today" : dayLabel(section.day, { weekday: "long" })}
            </Text>
            <Text style={styles.dayDate}>{dayLabel(section.day, { day: "numeric", month: "long" })}</Text>
          </Pressable>
        );
      }}
      renderItem={({ item: e, section }) => {
        if (!e) return <Text style={styles.nothing}>Nothing else today</Text>;
        const cal = calendarOf(cals, e);
        const r = e.self_response;
        const past = e.all_day ? daySpan(e)[1] <= today : e.end <= now;
        const account = accounts.find((a) => a.id === e.account_id);
        const where = [e.location, cal ? calName(cal, account) : null, multi && account ? account.email : null].filter(Boolean).join(" · ");
        return (
          <Pressable onPress={() => onEvent(e)} style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]} accessibilityRole="button">
            <View style={styles.when}>
              {e.all_day ? (
                <Text style={styles.whenTop}>All day</Text>
              ) : sameDay(e.start, section.day) ? (
                <>
                  <Text style={[styles.whenTop, past && { color: C.secondary }]}>{time(e.start)}</Text>
                  <Text style={styles.whenBottom}>{time(e.end)}</Text>
                </>
              ) : (
                <>
                  <Text style={styles.whenBottom}>until</Text>
                  <Text style={styles.whenTop}>{time(e.end)}</Text>
                </>
              )}
            </View>
            <View style={[styles.bar, { backgroundColor: colorOf(e, cal) }, r === "needsAction" && { backgroundColor: "transparent", borderWidth: 1.5, borderColor: colorOf(e, cal) }]} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.title, (past || r === "declined") && { color: C.secondary }, r === "declined" && styles.struck]} numberOfLines={2}>
                {title(e)}
              </Text>
              {r === "needsAction" || r === "tentative" ? <Text style={styles.answer}>{r === "tentative" ? "Maybe" : "Not answered"}</Text> : null}
              {where ? (
                <Text style={styles.where} numberOfLines={1}>
                  {where}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  dayHead: { flexDirection: "row", alignItems: "baseline", gap: 8, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 6, backgroundColor: C.bg },
  dayText: { fontSize: 17, fontWeight: "700", color: C.label, letterSpacing: -0.3 },
  dayDate: { fontSize: 15, color: C.secondary },
  row: { flexDirection: "row", alignItems: "stretch", gap: 12, paddingHorizontal: 20, paddingVertical: 9 },
  when: { width: 64, alignItems: "flex-end", paddingTop: 1 },
  whenTop: { fontSize: 14, color: C.label, fontVariant: ["tabular-nums"] },
  whenBottom: { fontSize: 13, color: C.secondary, fontVariant: ["tabular-nums"], marginTop: 1 },
  bar: { width: 4, borderRadius: 2 },
  title: { fontSize: 16, fontWeight: "500", color: C.label, letterSpacing: -0.2 },
  struck: { textDecorationLine: "line-through" },
  answer: { fontSize: 13, color: C.orange, marginTop: 1 },
  where: { fontSize: 13, color: C.secondary, marginTop: 2 },
  nothing: { fontSize: 15, color: C.tertiary, paddingHorizontal: 20, paddingLeft: 96, paddingVertical: 10 },
  empty: { flex: 1, backgroundColor: C.bg },
});

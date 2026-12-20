import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { ActivityIndicator, Pressable, SectionList, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { agendaWhen, calendarOf, calName, colorOf, daySpan, eventKey, RESPONSE_WORD, title, useCal } from "@/lib/calendar";
import type { Account, CalEvent, Calendar } from "@/lib/types";
import { Empty } from "../EmptyState";
import { C } from "../theme";
import { buildAgendaSections } from "./buckets";
import { fastDayLabel, fastTime } from "./format";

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

const AgendaSectionHeader = memo(function AgendaSectionHeader({ day, today, onDay }: { day: number; today: number; onDay: (day: number) => void }) {
  const isToday = day === today;
  return (
    <Pressable onPress={() => onDay(day)} style={styles.dayHead} accessibilityRole="header" accessibilityHint="Shows the day">
      <Text style={[styles.dayText, day < today && { color: C.secondary }, isToday && { color: C.red }]}>
        {isToday ? "Today" : fastDayLabel(day, "weekdayLong")}
      </Text>
      <Text style={styles.dayDate}>{fastDayLabel(day, "dayMonth")}</Text>
    </Pressable>
  );
});

const AgendaRow = memo(function AgendaRow({ e, day, cal, account, multi, past, stacked, whenWidth, onEvent }: {
  e: CalEvent;
  day: number;
  cal?: Calendar;
  account?: Account;
  multi: boolean;
  past: boolean;
  stacked: boolean;
  whenWidth: number;
  onEvent: (e: CalEvent) => void;
}) {
  const r = e.self_response;
  const where = [e.location, cal ? calName(cal, account) : null, multi && account ? account.email : null].filter(Boolean).join(" · ");
  const w = agendaWhen(e, day);
  const startLabel = w.kind === "times" ? fastTime(w.start) : w.kind === "starts" || w.kind === "ends" ? fastTime(w.at) : "";
  const endLabel = w.kind === "times" ? fastTime(w.end) : "";
  const whenWords = w.kind === "allDay" ? "All day" : w.kind === "times" ? `${startLabel} to ${endLabel}` : `${w.kind === "starts" ? "Starts" : "Ends"} ${startLabel}`;
  const heading = title(e);
  const color = colorOf(e, cal);
  return (
    <Pressable
      onPress={() => onEvent(e)}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]}
      accessibilityRole="button"
      // one sentence, the title first, as Calendar reads a row; not the times before the title
      accessibilityLabel={[heading, whenWords, r && r !== "accepted" ? RESPONSE_WORD[r] : null, where].filter(Boolean).join(", ")}
    >
      {stacked ? null : (
        <View style={[styles.when, { width: whenWidth }]}>
          {w.kind === "allDay" ? (
            <Text style={[styles.whenTop, past && { color: C.secondary }]}>All day</Text>
          ) : w.kind === "times" ? (
            <>
              <Text style={[styles.whenTop, past && { color: C.secondary }]}>{startLabel}</Text>
              <Text style={styles.whenBottom}>{endLabel}</Text>
            </>
          ) : (
            <>
              <Text style={styles.whenBottom}>{w.kind}</Text>
              <Text style={[styles.whenTop, past && { color: C.secondary }]}>{startLabel}</Text>
            </>
          )}
        </View>
      )}
      <View style={[styles.bar, { backgroundColor: color }, r === "needsAction" && { backgroundColor: "transparent", borderWidth: 1.5, borderColor: color }]} />
      <View style={{ flex: 1, minWidth: 0 }}>
        {stacked ? <Text style={[styles.whenTop, past && { color: C.secondary }]}>{w.kind === "times" ? `${startLabel} – ${endLabel}` : whenWords}</Text> : null}
        <Text style={[styles.title, (past || r === "declined") && { color: C.secondary }, r === "declined" && styles.struck]} numberOfLines={stacked ? undefined : 2}>
          {heading}
        </Text>
        {r === "needsAction" || r === "tentative" ? <Text style={styles.answer}>{r === "tentative" ? "Maybe" : "Not answered"}</Text> : null}
        {where ? (
          <Text style={styles.where} numberOfLines={stacked ? 2 : 1}>
            {where}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});

const keyExtractor = (e: CalEvent | null, i: number) => (e ? eventKey(e) : `none-${i}`);

/** Day by day, what's on: every calendar's events in one list, with each calendar's colour. */
export function Agenda({ from, to, events, cals, accounts, now, loading, onEvent, onEndReached, onDay }: Props) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const sections = useMemo(() => buildAgendaSections(from, to, events, today), [from, to, events, today]);
  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a] as const)), [accounts]);
  const multi = accounts.length > 1;
  const { fontScale } = useWindowDimensions();
  // at the accessibility sizes the times go over the title, as in Calendar: a column beside it would break both mid-word
  const stacked = fontScale >= 1.6;
  // below them the time column grows with the text, so "10:00 AM" stays on one line beside the title
  const whenWidth = Math.round(64 * Math.min(Math.max(fontScale, 1), 1.6));
  // Today, tapped on today: the list starts on the day you're on, so back to its top (another day gives a new list)
  const list = useRef<SectionList<CalEvent | null, { day: number }>>(null);
  const reveal = useCal((s) => s.reveal);
  const revealed = useRef(reveal?.n);
  useEffect(() => {
    if (!reveal || reveal.n === revealed.current) return;
    revealed.current = reveal.n;
    if (sections.length) list.current?.scrollToLocation({ sectionIndex: 0, itemIndex: 0, viewPosition: 0, animated: true });
  }, [reveal]);

  const renderSectionHeader = useCallback(
    ({ section }: { section: { day: number } }) => <AgendaSectionHeader day={section.day} today={today} onDay={onDay} />,
    [today, onDay],
  );
  const renderItem = useCallback(
    ({ item: e, section }: { item: CalEvent | null; section: { day: number } }) => {
      if (!e) return <Text style={[styles.nothing, { paddingLeft: stacked ? 36 : 20 + whenWidth + 12 }]}>No events today</Text>;
      const past = e.all_day ? daySpan(e)[1] <= today : e.end <= now;
      return (
        <AgendaRow
          e={e}
          day={section.day}
          cal={calendarOf(cals, e)}
          account={accountById.get(e.account_id)}
          multi={multi}
          past={past}
          stacked={stacked}
          whenWidth={whenWidth}
          onEvent={onEvent}
        />
      );
    },
    [cals, accountById, multi, now, onEvent, stacked, today, whenWidth],
  );

  if (!sections.length && !loading) {
    return (
      <SafeAreaProvider style={styles.empty}>
        <NothingOn />
      </SafeAreaProvider>
    );
  }

  return (
    <SectionList
      ref={list}
      sections={sections}
      keyExtractor={keyExtractor}
      stickySectionHeadersEnabled
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: C.bg }}
      initialNumToRender={16}
      maxToRenderPerBatch={12}
      windowSize={7}
      onEndReachedThreshold={0.5}
      onEndReached={onEndReached}
      ListFooterComponent={loading ? <ActivityIndicator style={{ margin: 20 }} /> : <View style={{ height: 120 }} />}
      renderSectionHeader={renderSectionHeader}
      renderItem={renderItem}
    />
  );
}

const styles = StyleSheet.create({
  dayHead: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 8, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 6, backgroundColor: C.bg },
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
  nothing: { fontSize: 15, color: C.secondary, paddingRight: 20, paddingVertical: 10 },
  empty: { flex: 1, backgroundColor: C.bg },
});

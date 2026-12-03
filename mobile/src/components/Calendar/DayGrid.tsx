import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { atClock, calendarOf, clockHours, colorOf, daySpan, dayLabel, eventKey, hourLabel, layoutAllDay, layoutDay, startOfDay, title } from "@/lib/calendar";
import type { CalEvent, Calendar } from "@/lib/types";
import { C } from "../theme";
import { EventChip } from "./EventChip";

export const HOUR = 52;
const GUTTER = 50;
const ALL_DAY_ROW = 24;
/** A column narrower than this is too narrow to read a title in: a busier hour becomes a "+N". */
const MIN_COLUMN = 62;

type Props = {
  days: number[];
  events: CalEvent[];
  cals: Map<string, Calendar>;
  now: number;
  /** The day you're on, marked among several. */
  anchor: number;
  onEvent: (e: CalEvent) => void;
  /** A "+N": every event at that time. */
  onMore: (events: CalEvent[]) => void;
  /** A tap on an empty half hour: quick add from there. */
  onEmpty: (start: number) => void;
  onDay?: (day: number) => void;
  /** Room under the last hour for a toolbar floating over the grid. */
  bottomInset?: number;
};

/**
 * Days side by side on an hour grid: one folded, a work week unfolded. The same component either way, so the hour
 * you'd scrolled to stays put when you fold or unfold. Overlapping events share the column (lib/calendar.ts layoutDay).
 */
export function DayGrid({ days, events, cals, now, anchor, onEvent, onMore, onEmpty, onDay, bottomInset = 0 }: Props) {
  const [width, setWidth] = useState(0);
  const scroll = useRef<ScrollViewInstance>(null);
  const multi = days.length > 1;
  const col = width ? (width - GUTTER) / days.length : 0;
  const maxCols = Math.max(2, Math.floor(col / MIN_COLUMN));
  const placed = useMemo(() => days.map((d) => layoutDay(d, events, { hour: HOUR, minHeight: 26, maxCols })), [days, events, maxCols]);
  const allDay = useMemo(() => layoutAllDay(days, events, multi ? 3 : 4), [days, events, multi]);
  const today = startOfDay(now);
  const showsToday = days.some((d) => d === today);

  // open on the working day: just before now when today's on screen, else from the morning; once per set of days
  const first = days[0];
  useEffect(() => {
    const y = showsToday ? Math.max(0, (clockHours(now, today) - 1.5) * HOUR) : 7.5 * HOUR;
    scroll.current?.scrollTo({ y, animated: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, days.length === 1]);

  return (
    <View style={styles.root} onLayout={(ev) => setWidth(ev.nativeEvent.layout.width)}>
      {multi ? (
        <View style={styles.headRow}>
          <View style={{ width: GUTTER }} />
          {days.map((d) => {
            const isToday = d === today;
            const on = d === anchor;
            return (
              <Pressable key={d} style={styles.head} onPress={() => onDay?.(d)} accessibilityRole="button" accessibilityLabel={dayLabel(d, { weekday: "long", day: "numeric", month: "long" })}>
                <Text style={[styles.headDay, d < today && { color: C.tertiary }]}>{dayLabel(d, { weekday: "short" })}</Text>
                <View style={[styles.headNum, isToday ? { backgroundColor: C.red } : on && { backgroundColor: C.fill }]}>
                  <Text style={[styles.headNumText, isToday && { color: "white" }, d < today && !isToday && { color: C.tertiary }]}>{new Date(d).getDate()}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {allDay.rows ? (
        <View style={[styles.allDay, { height: allDay.rows * ALL_DAY_ROW + 6 }]}>
          <Text style={styles.allDayLabel}>all-day</Text>
          {allDay.bars.map(({ e, a, b, row }) => {
            const cal = calendarOf(cals, e);
            const past = daySpan(e)[1] <= today;
            return (
              <EventChip
                key={eventKey(e)}
                e={e}
                cal={cal}
                past={past}
                lines={1}
                onPress={() => onEvent(e)}
                style={{ top: 3 + row * ALL_DAY_ROW, height: ALL_DAY_ROW - 3, left: GUTTER + a * col + 2, width: (b - a) * col - 4, paddingVertical: 2 }}
              />
            );
          })}
          {allDay.more.map((m) => (
            <Pressable
              key={m.day}
              onPress={() => onMore(m.events)}
              accessibilityRole="button"
              accessibilityLabel={`${m.count} more all-day on ${dayLabel(m.day, { weekday: "long" })}`}
              style={({ pressed }) => [styles.more, { top: 3 + (allDay.rows - 1) * ALL_DAY_ROW, height: ALL_DAY_ROW - 3, left: GUTTER + m.index * col + 2, width: col - 4 }, pressed && { opacity: 0.5 }]}
            >
              <Text style={styles.moreText} numberOfLines={1}>
                +{m.count} more
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ height: 24 * HOUR + 24 + bottomInset }} showsVerticalScrollIndicator={false}>
        <View style={[styles.hours, { height: 24 * HOUR }]}>
          {Array.from({ length: 23 }, (_, h) => (
            <View key={h} style={[styles.hourLine, { top: (h + 1) * HOUR - 7 }]}>
              <Text style={[styles.hourLabel, showsToday && Math.abs(clockHours(now, today) - (h + 1)) < 0.3 && { opacity: 0 }]}>{hourLabel(h + 1)}</Text>
              <View style={styles.hourRule} />
            </View>
          ))}
        </View>
        {days.map((d, i) => (
          <View key={d} style={[styles.column, { left: GUTTER + i * col, width: col }, multi && i > 0 && styles.columnSep]}>
            {/* an empty half hour: quick add from there */}
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={(ev) => onEmpty(atClock(d, Math.min(47, Math.floor(ev.nativeEvent.locationY / (HOUR / 2))) * 30))}
              accessibilityLabel={`New event on ${dayLabel(d, { weekday: "long" })}`}
            />
            {placed[i].placed.map((p) => {
              const w = col - 4;
              return (
                <EventChip
                  key={eventKey(p.e)}
                  e={p.e}
                  cal={calendarOf(cals, p.e)}
                  past={p.e.end <= now}
                  lines={Math.max(1, Math.floor((p.height - 6) / 14.5))}
                  onPress={() => onEvent(p.e)}
                  style={{ top: p.top + 1, height: p.height - 2, left: 2 + (p.col / p.cols) * w + (p.col ? 1 : 0), width: (p.span / p.cols) * w - (p.col ? 1 : 0) - (p.col + p.span < p.cols ? 1 : 0) }}
                />
              );
            })}
            {placed[i].more.map((m) => {
              const w = col - 4;
              return (
                <Pressable
                  key={`more-${m.top}`}
                  onPress={() => onMore(m.all)}
                  accessibilityRole="button"
                  accessibilityLabel={`${m.events.length} more: ${m.events.map(title).join(", ")}`}
                  style={({ pressed }) => [styles.moreTimed, { top: m.top + 1, height: m.height - 2, left: 2 + (m.col / m.cols) * w + 1, width: w / m.cols - 1 }, pressed && { opacity: 0.5 }]}
                >
                  <View style={styles.moreDots}>
                    {m.events.slice(0, 4).map((e) => (
                      <View key={eventKey(e)} style={[styles.moreDot, { backgroundColor: colorOf(e, calendarOf(cals, e)) }]} />
                    ))}
                  </View>
                  <Text style={styles.moreTimedText}>+{m.events.length}</Text>
                </Pressable>
              );
            })}
            {d === today ? (
              <View pointerEvents="none" style={[styles.now, { top: clockHours(now, d) * HOUR }]}>
                <View style={styles.nowDot} />
              </View>
            ) : null}
          </View>
        ))}
        {showsToday ? (
          <View pointerEvents="none" style={[styles.nowLabel, { top: clockHours(now, today) * HOUR - 8 }]}>
            <Text style={styles.nowText}>{new Date(now).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</Text>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  headRow: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  head: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 40 },
  headDay: { fontSize: 13, color: C.secondary, fontWeight: "500" },
  headNum: { minWidth: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  headNumText: { fontSize: 16, fontWeight: "600", color: C.label, fontVariant: ["tabular-nums"] },
  allDay: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  allDayLabel: { position: "absolute", left: 0, width: GUTTER - 6, top: 6, textAlign: "right", fontSize: 10.5, color: C.secondary },
  hours: { position: "absolute", left: 0, right: 0, top: 0 },
  hourLine: { position: "absolute", left: 0, right: 0, flexDirection: "row", alignItems: "center", height: 14 },
  hourLabel: { width: GUTTER - 6, textAlign: "right", fontSize: 10.5, color: C.secondary, fontVariant: ["tabular-nums"], marginRight: 6 },
  hourRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: C.separator },
  column: { position: "absolute", top: 0, height: 24 * HOUR },
  columnSep: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: C.separator },
  now: { position: "absolute", left: 0, right: 0, height: 1.5, backgroundColor: C.red, zIndex: 50 },
  nowDot: { position: "absolute", left: -4, top: -3.25, width: 8, height: 8, borderRadius: 4, backgroundColor: C.red },
  nowLabel: { position: "absolute", left: 0, width: GUTTER - 4, alignItems: "flex-end", zIndex: 60 },
  nowText: { fontSize: 10.5, fontWeight: "600", color: C.red, backgroundColor: C.bg, paddingHorizontal: 2, fontVariant: ["tabular-nums"] },
  more: { position: "absolute", borderRadius: 6, backgroundColor: C.fill, justifyContent: "center", paddingHorizontal: 6 },
  moreText: { fontSize: 12, fontWeight: "600", color: C.secondary },
  moreTimed: { position: "absolute", borderRadius: 6, backgroundColor: C.fill, alignItems: "center", paddingTop: 4, gap: 2, borderCurve: "continuous" },
  moreDots: { flexDirection: "row", gap: 2 },
  moreDot: { width: 6, height: 6, borderRadius: 3 },
  moreTimedText: { fontSize: 12.5, fontWeight: "700", color: C.label },
});

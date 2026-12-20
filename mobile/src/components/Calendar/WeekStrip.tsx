import { memo, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { addDays, startOfWeek } from "@/lib/calendar";
import { C } from "../theme";
import { GRID_TEXT_MAX } from "./EventChip";
import { fastDayLabel, fastLongDay } from "./format";

/** Folded, above the day: its week, Monday to Sunday, a dot under days with something on. Tap a day to go to it. */
export const WeekStrip = memo(function WeekStrip({ anchor, today, busy, onDay }: { anchor: number; today: number; busy: Set<number>; onDay: (d: number) => void }) {
  const weekStart = startOfWeek(anchor);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  return (
    <View style={styles.row}>
      {days.map((d) => {
        const on = d === anchor;
        const isToday = d === today;
        return (
          <Pressable key={d} onPress={() => onDay(d)} style={styles.day} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={fastLongDay(d)}>
            <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={styles.weekday}>{fastDayLabel(d, "narrow")}</Text>
            <View style={[styles.num, on && { backgroundColor: isToday ? C.red : C.label }]}>
              <Text maxFontSizeMultiplier={GRID_TEXT_MAX} style={[styles.numText, isToday && { color: C.red }, on && { color: C.bg }, on && isToday && { color: "white" }]}>{new Date(d).getDate()}</Text>
            </View>
            <View style={[styles.dot, busy.has(d) && { backgroundColor: C.tertiary }]} />
          </Pressable>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: "row", paddingHorizontal: 8, paddingBottom: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  day: { flex: 1, alignItems: "center", gap: 3, paddingVertical: 4 },
  weekday: { fontSize: 11, fontWeight: "600", color: C.secondary },
  num: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  numText: { fontSize: 18, fontWeight: "500", color: C.label, fontVariant: ["tabular-nums"] },
  dot: { width: 5, height: 5, borderRadius: 3 },
});

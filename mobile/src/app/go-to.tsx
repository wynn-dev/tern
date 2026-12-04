import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useMemo, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View, type ListViewToken } from "react-native";
import { C } from "@/components/theme";
import { addDays, addMonths, bandEnds, busyDays, dayIndex, dayLabel, longDay, monthWeeks, sameMonth, startOfDay, useCal } from "@/lib/calendar";
import { haptic } from "@/lib/haptics";
import { useNow, useWeeks } from "@/lib/useCalendar";

/** How many months either side of the one you're on the picker swipes through. */
const REACH = 60;
const ROW = 46;

const monthName = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "long", year: "numeric" });

/**
 * Going to a date: the month you're on, a dot under each day with something on, the days on screen marked, and today in
 * red, as Calendar's month is. Swipe sideways (or the arrows) for other months; tap a day to go to it, or Today.
 * Opened from the calendar's title.
 */
export default function GoTo() {
  const { anchor, mode } = useCal.getState();
  const shown = useCal((s) => s.shown);
  const now = useNow();
  const today = startOfDay(now);
  const home = addMonths(anchor, 0);
  const months = useMemo(() => Array.from({ length: REACH * 2 + 1 }, (_, i) => addMonths(home, i - REACH)), [home]);
  const [at, setAt] = useState(REACH);
  const [width, setWidth] = useState(0);
  const list = useRef<FlatList<number>>(null);
  const month = months[at];
  const weeks = monthWeeks(month);
  // the dots: this month's weeks and those either side (a swipe shows them whole), a week at a time, as the grid
  // fetches them (and shares them with it)
  const from = monthWeeks(addMonths(month, -1))[0][0];
  const to = addDays(monthWeeks(addMonths(month, 1)).at(-1)![6], 1);
  const q = useWeeks(from, to);
  const busy = useMemo(() => busyDays(q.events, from, to), [q.events, from, to]);
  // the days the calendar shows now: the agenda starts on one, the grid shows `shown` from it
  const onScreen = (d: number) => d >= anchor && dayIndex(anchor, d) < (mode === "days" ? shown : 1);

  const turn = (by: number) => {
    const to = Math.max(0, Math.min(months.length - 1, at + by));
    if (to === at) return;
    haptic.select();
    atRef.current = to;
    list.current?.scrollToIndex({ index: to, animated: true });
    setAt(to);
  };
  const go = (d: number) => {
    haptic.select();
    useCal.getState().showDay(d);
    router.back();
  };
  const toToday = () => {
    haptic.select();
    useCal.getState().revealAt(Date.now());
    router.back();
  };
  // a swipe to another month: its name goes up top, with a tick
  const atRef = useRef(at);
  atRef.current = at;
  const seen = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    const i = viewableItems[0]?.index;
    if (i == null || i === atRef.current) return;
    atRef.current = i;
    haptic.select();
    setAt(i);
  });

  return (
    <View style={styles.root} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} onAccessibilityEscape={() => router.back()}>
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={1.6}>
          {monthName(month)}
        </Text>
        <Pressable onPress={() => turn(-1)} hitSlop={6} style={styles.arrow} accessibilityRole="button" accessibilityLabel="Previous Month">
          <SymbolView name="chevron.left" size={19} weight="semibold" tintColor={C.tint} />
        </Pressable>
        <Pressable onPress={() => turn(1)} hitSlop={6} style={styles.arrow} accessibilityRole="button" accessibilityLabel="Next Month">
          <SymbolView name="chevron.right" size={19} weight="semibold" tintColor={C.tint} />
        </Pressable>
      </View>
      <View style={styles.weekdays} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {weeks[0].map((d) => (
          <Text key={d} style={styles.weekday} maxFontSizeMultiplier={1.3}>
            {dayLabel(d, { weekday: "narrow" }).toUpperCase()}
          </Text>
        ))}
      </View>
      {width ? (
        <FlatList
          // the sheet settles to its width after it opens: a list scrolled to its month at the first width would rest
          // between months, so a new width lays it out afresh on the month you're on
          key={width}
          ref={list}
          data={months}
          // a sheet's safe area isn't this list's: left to UIKit it slides the weeks up under the title
          contentInsetAdjustmentBehavior="never"
          keyExtractor={(m) => String(m)}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={atRef.current}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          windowSize={3}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          onViewableItemsChanged={seen.current}
          viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
          // six weeks' room, so a month of five doesn't make the sheet jump as you swipe
          style={{ height: ROW * 6 }}
          renderItem={({ item }) => (
            <View style={{ width }}>
              {monthWeeks(item).map((w) => (
                <View key={w[0]} style={styles.week}>
                  {w.map((d, i) => {
                    const inMonth = sameMonth(d, item);
                    const isToday = d === today;
                    const picked = d === anchor;
                    const on = onScreen(d);
                    const band = on ? bandEnds(w, i, onScreen) : null;
                    return (
                      <Pressable
                        key={d}
                        onPress={() => go(d)}
                        style={styles.day}
                        accessibilityRole="button"
                        accessibilityState={{ selected: picked }}
                        accessibilityLabel={[isToday ? "Today" : null, longDay(d), busy.has(d) ? "Has events" : null].filter(Boolean).join(", ")}
                      >
                        {({ pressed }) => (
                          <>
                            {/* the days on screen now, as one band behind them */}
                            {band ? <View style={[styles.band, band.start && styles.bandStart, band.end && styles.bandEnd]} /> : null}
                            <View style={[styles.num, picked && { backgroundColor: isToday ? C.red : C.label }, pressed && !picked && { backgroundColor: C.selected }]}>
                              <Text
                                maxFontSizeMultiplier={1.3}
                                style={[styles.numText, !inMonth && { color: C.tertiary }, isToday && { color: C.red, fontWeight: "600" }, picked && { color: isToday ? "white" : C.bg, fontWeight: "600" }]}
                              >
                                {new Date(d).getDate()}
                              </Text>
                            </View>
                            <View style={[styles.dot, busy.has(d) && { backgroundColor: inMonth ? C.tertiary : C.quaternary }]} />
                          </>
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          )}
        />
      ) : (
        <View style={{ height: ROW * 6 }} />
      )}
      <View style={styles.foot}>
        <Pressable onPress={toToday} style={({ pressed }) => [styles.today, pressed && { opacity: 0.5 }]} accessibilityRole="button" accessibilityLabel={`Today, ${longDay(today)}`}>
          <Text style={styles.todayText} maxFontSizeMultiplier={1.6}>
            Today
          </Text>
        </Pressable>
        {sameMonth(month, home) ? null : (
          <Pressable onPress={() => turn(REACH - at)} style={({ pressed }) => [styles.today, pressed && { opacity: 0.5 }]} accessibilityRole="button" accessibilityLabel={`Back to ${monthName(home)}`}>
            <Text style={[styles.todayText, { color: C.secondary }]} maxFontSizeMultiplier={1.6} numberOfLines={1}>
              Back to {new Date(home).toLocaleDateString(undefined, { month: "long" })}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { paddingTop: 22, paddingBottom: 8 },
  head: { flexDirection: "row", alignItems: "center", paddingLeft: 22, paddingRight: 10, marginBottom: 10 },
  title: { flex: 1, fontSize: 20, fontWeight: "700", color: C.label },
  arrow: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  weekdays: { flexDirection: "row", paddingBottom: 4 },
  weekday: { flex: 1, textAlign: "center", fontSize: 12, fontWeight: "600", color: C.secondary },
  week: { flexDirection: "row", height: ROW },
  day: { flex: 1, alignItems: "center", justifyContent: "center" },
  band: { position: "absolute", left: 0, right: 0, top: 5, height: 34, backgroundColor: C.fill },
  bandStart: { left: "50%", marginLeft: -17, borderTopLeftRadius: 17, borderBottomLeftRadius: 17 },
  bandEnd: { right: "50%", marginRight: -17, borderTopRightRadius: 17, borderBottomRightRadius: 17 },
  num: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", marginTop: 4 },
  numText: { fontSize: 18, color: C.label, fontVariant: ["tabular-nums"] },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 2 },
  foot: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 12, paddingTop: 6 },
  today: { minHeight: 44, paddingHorizontal: 10, justifyContent: "center" },
  todayText: { fontSize: 17, color: C.tint },
});

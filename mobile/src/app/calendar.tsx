import SegmentedControlClass, { type SegmentedControlProps } from "@react-native-segmented-control/segmented-control";
import * as Haptics from "expo-haptics";
import { router, Stack } from "expo-router";
import { useEffect, useMemo, useState, type ComponentType } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Directions, GestureDetector, useFlingGesture } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Agenda } from "@/components/Calendar/Agenda";
import { DayGrid } from "@/components/Calendar/DayGrid";
import { Notices } from "@/components/Calendar/Notices";
import { WeekStrip } from "@/components/Calendar/WeekStrip";
import { C } from "@/components/theme";
import { UndoPill } from "@/components/UndoPill";
import { addDays, daySpan, gridDays, startOfDay, startOfWeek, useCal } from "@/lib/calendar";
import { api, useAccounts } from "@/lib/client";
import type { CalEvent } from "@/lib/types";
import { useCalendarMap, useEvents, useNow } from "@/lib/useCalendar";
import { useSizeClass } from "@/lib/useSizeClass";

// its class typings predate React 19's: the component is the same
const SegmentedControl = SegmentedControlClass as unknown as ComponentType<SegmentedControlProps>;

const monthTitle = (days: number[]) => {
  const a = new Date(days[0]), b = new Date(days[days.length - 1]);
  if (a.getMonth() === b.getMonth()) return a.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return `${a.toLocaleDateString(undefined, { month: "short" })} – ${b.toLocaleDateString(undefined, { month: "short", year: "numeric" })}`;
};

/** An event, or a busy hour's list, in the sheet over the calendar. */
export const openEvents = (events: CalEvent[]) => {
  useCal.getState().setSheet(events);
  router.push("/event");
};

/**
 * Every calendar of every account. Folded: the agenda, or one day under its week. Unfolded: the agenda, or a work week
 * on the whole width. The day you're on is kept outside the screen (lib/calendar.ts useCal), so folding and unfolding
 * keep the same dates, and an open event's sheet stays open over either.
 */
export default function CalendarScreen() {
  const { left, right, bottom } = useSafeAreaInsets();
  const { sizeClass } = useSizeClass();
  const regular = sizeClass === "regular";
  const { anchor, mode, setAnchor, setMode } = useCal();
  const now = useNow();
  const today = startOfDay(now);
  const cals = useCalendarMap();
  const accounts = useAccounts().data?.accounts ?? [];

  const days = useMemo(() => (regular ? gridDays(anchor) : [anchor]), [regular, anchor]);
  // the days mode fetches the whole week around the day (the strip's dots), and the unfolded grid's days
  const weekFrom = Math.min(startOfWeek(anchor), days[0]);
  const weekTo = Math.max(addDays(startOfWeek(anchor), 7), addDays(days[days.length - 1], 1));
  // the agenda starts on the day you're on (earlier days are the day and week views') and grows as you scroll
  const [weeks, setWeeks] = useState(3);
  const agendaFrom = anchor;
  const agendaTo = addDays(agendaFrom, weeks * 7);
  useEffect(() => setWeeks(3), [agendaFrom]);
  const [from, to] = mode === "agenda" ? [agendaFrom, agendaTo] : [weekFrom, weekTo];
  const q = useEvents(from, to);
  const events = useMemo(() => q.data?.events ?? [], [q.data]);
  const busy = useMemo(() => {
    const s = new Set<number>();
    for (const e of events) {
      const [a, b] = daySpan(e);
      for (let d = Math.max(a, weekFrom); d < Math.min(b, weekTo); d = addDays(d, 1)) s.add(d);
    }
    return s;
  }, [events, weekFrom, weekTo]);

  // opening the calendar looks for changes now, rather than at the next minute's sync
  useEffect(() => void api.syncCalendars().catch(() => {}), []);

  const step = regular ? 7 : 1;
  const go = (n: number) => {
    void Haptics.selectionAsync();
    setAnchor(addDays(useCal.getState().anchor, n));
  };
  const next = useFlingGesture({ direction: Directions.LEFT, runOnJS: true, onActivate: () => go(step) });
  const prev = useFlingGesture({ direction: Directions.RIGHT, runOnJS: true, onActivate: () => go(-step) });

  const quickAdd = (start?: number) => {
    useCal.getState().setDraft(start ? { start, end: start + 3600_000 } : null);
    router.push("/new-event");
  };
  const toDay = (d: number) => {
    setAnchor(d);
    if (mode === "agenda") setMode("days");
  };
  const onToday = sameView(mode, regular, anchor, today);

  return (
    <>
      <Stack.Screen options={{ title: mode === "agenda" ? "Calendar" : monthTitle(days), headerLargeTitle: false, headerTransparent: false, headerBackTitle: "Inbox" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button hidden={mode === "agenda" || !regular} icon="arrow.left" onPress={() => go(-step)} accessibilityLabel="Previous week" />
        <Stack.Toolbar.Button hidden={mode === "agenda" || !regular} icon="arrow.right" onPress={() => go(step)} accessibilityLabel="Next week" />
        <Stack.Toolbar.Button icon="checklist" onPress={() => router.push("/calendars")} accessibilityLabel="Calendars" />
      </Stack.Toolbar>
      <Stack.Toolbar>
        <Stack.Toolbar.Button hidden={onToday} onPress={() => setAnchor(Date.now())} accessibilityLabel="Today">
          Today
        </Stack.Toolbar.Button>
        <Stack.Toolbar.Spacer />
        {/* the segmented control is its own pill: no second capsule round it */}
        <Stack.Toolbar.View hidesSharedBackground>
          <SegmentedControl
            values={["Agenda", regular ? "Week" : "Day"]}
            selectedIndex={mode === "agenda" ? 0 : 1}
            onChange={(e) => setMode(e.nativeEvent.selectedSegmentIndex === 0 ? "agenda" : "days")}
            style={{ width: 170 }}
          />
        </Stack.Toolbar.View>
        <Stack.Toolbar.Spacer />
        <Stack.Toolbar.Button icon="plus" onPress={() => quickAdd()} accessibilityLabel="New Event" />
      </Stack.Toolbar>

      <View style={[styles.root, { paddingLeft: left, paddingRight: right }]} collapsable={false}>
        <Notices />
        {mode === "days" && !regular ? <WeekStrip anchor={anchor} today={today} busy={busy} onDay={setAnchor} /> : null}
        {q.isError && !q.data ? (
          <View style={styles.center}>
            <Text style={styles.error}>Couldn't load the calendar: {q.error.message}</Text>
            <Pressable onPress={() => void q.refetch()} accessibilityRole="button">
              <Text style={styles.retry}>Try Again</Text>
            </Pressable>
          </View>
        ) : mode === "agenda" ? (
          <Agenda
            from={from}
            to={to}
            events={events}
            cals={cals}
            accounts={accounts}
            now={now}
            loading={q.isFetching && !q.data}
            onEvent={(e) => openEvents([e])}
            onEndReached={() => !q.isFetching && setWeeks((w) => Math.min(w + 3, 52))}
            onDay={toDay}
          />
        ) : (
          <GestureDetector gesture={next}>
            <GestureDetector gesture={prev}>
              <View style={{ flex: 1 }} collapsable={false}>
                {!regular ? <Text style={styles.dayTitle}>{new Date(anchor).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</Text> : null}
                <DayGrid days={days} events={events} cals={cals} now={now} anchor={anchor} onEvent={(e) => openEvents([e])} onMore={openEvents} onEmpty={quickAdd} onDay={setAnchor} bottomInset={bottom + 64} />
              </View>
            </GestureDetector>
          </GestureDetector>
        )}
      </View>
      <UndoPill />
    </>
  );
}

/** Is today already where you are? Then Today has nothing to do. */
function sameView(mode: "agenda" | "days", regular: boolean, anchor: number, today: number) {
  if (mode === "agenda") return startOfWeek(anchor) === startOfWeek(today) && anchor === today;
  return regular ? gridDays(anchor).includes(today) && anchor === today : anchor === today;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 32 },
  error: { fontSize: 15, color: C.secondary, textAlign: "center" },
  retry: { fontSize: 17, color: C.tint },
  dayTitle: { fontSize: 15, fontWeight: "600", color: C.label, paddingHorizontal: 16, paddingVertical: 8 },
});

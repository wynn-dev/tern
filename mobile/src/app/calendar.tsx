import SegmentedControlClass, { type SegmentedControlProps } from "@react-native-segmented-control/segmented-control";
import { haptic } from "@/lib/haptics";
import { router, Stack } from "expo-router";
import { SymbolView } from "expo-symbols";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Directions, GestureDetector, useFlingGesture } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Agenda } from "@/components/Calendar/Agenda";
import { askScope } from "@/components/Calendar/askScope";
import { DayGrid } from "@/components/Calendar/DayGrid";
import { fastLongDay, fastMonthTitle, resetFormatCaches } from "@/components/Calendar/format";
import { Notices } from "@/components/Calendar/Notices";
import { WeekStrip } from "@/components/Calendar/WeekStrip";
import { Empty } from "@/components/EmptyState";
import { C } from "@/components/theme";
import { UndoPill } from "@/components/UndoPill";
import { addDays, busyDays, calendarOf, noCalendarYet, canChange, COLUMN_CHOICES, movedAllDay, retimed, startOfDay, startOfWeek, useCal } from "@/lib/calendar";
import { api, useAccounts } from "@/lib/client";
import type { CalEvent } from "@/lib/types";
import { changeEvent, useCalendarMap, useNow, usePrefetchAdjacentWeeks, useWeeks } from "@/lib/useCalendar";
import { useSizeClass } from "@/lib/useSizeClass";
import { usePlaces } from "@/components/PlaceButtons";

// its class typings predate React 19's: the component is the same
const SegmentedControl = SegmentedControlClass as unknown as ComponentType<SegmentedControlProps>;

const EMPTY_BUSY = new Set<number>();
const SYNC_COOLDOWN_MS = 30_000;
let lastCalendarSyncAt = 0;

/** Initial week-aligned range matching DayGrid's stripWindow so open triggers one coalesced fetch, not two. */
function initialGridWindow(anchor: number, columns: number) {
  const buf = Math.max(columns, 3) + columns;
  const from = startOfWeek(addDays(anchor, -buf));
  const to = addDays(startOfWeek(addDays(anchor, columns + buf - 1)), 7);
  return { from, to };
}

/** An event, or a busy hour's list, in the sheet over the calendar. */
export const openEvents = (events: CalEvent[]) => {
  useCal.getState().setSheet(events);
  router.push("/event");
};

/** The calendar's title, a button: the month picker (app/go-to.tsx). */
function MonthButton({ title }: { title: string }) {
  return (
    <Pressable
      onPress={() => {
        haptic.select();
        router.push("/go-to");
      }}
      hitSlop={8}
      style={({ pressed }) => [styles.month, pressed && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint="Goes to a date"
    >
      <Text style={styles.monthText} numberOfLines={1} maxFontSizeMultiplier={1.4}>
        {title}
      </Text>
      <SymbolView name="chevron.down" size={11} weight="bold" tintColor={C.secondary} />
    </Pressable>
  );
}

const renderMonthTitle = ({ children }: { children: string }) => <MonthButton title={children} />;

const daysWord = (n: number) => (n === 1 ? "Day" : n === 7 ? "Week" : `${n} Days`);

/**
 * Navigation bar title and native toolbars isolated from CalendarScreen's high-frequency state (`anchor`, `events`,
 * `now`, `win`), so horizontal day swipes within the same month and background week loads never rebuild the native
 * UINavigationBar / iOS liquid-glass toolbars.
 */
const CalendarChrome = memo(function CalendarChrome({
  headerTitle,
  none,
  regular,
  mode,
  columns,
  pickColumns,
  go,
  toToday,
  setMode,
  quickAdd,
}: {
  headerTitle: string;
  none: boolean;
  regular: boolean;
  mode: "days" | "agenda";
  columns: number;
  pickColumns: (n: number) => void;
  go: (n: number) => void;
  toToday: () => void;
  setMode: (m: "days" | "agenda") => void;
  quickAdd: () => void;
}) {
  const places = usePlaces("calendar");
  const screenOptions = useMemo(
    () => ({
      title: headerTitle,
      // the month's name goes to a date, as Calendar's month does: a month to pick a day from. With no
      // calendar there is no day to go to, so it's a plain title.
      headerTitle: none ? undefined : renderMonthTitle,
      headerLargeTitle: false,
      headerTransparent: false,
      headerBackTitle: "Inbox",
      // opened as a place, straight on Mail, Mail beside it is the way back; over a thread, Back leads there
      headerBackVisible: !places.onMail,
    }),
    [headerTitle, none, places.onMail],
  );
  const segmentedValues = useMemo(() => ["Agenda", daysWord(columns)], [columns]);
  return (
    <>
      <Stack.Screen options={screenOptions} />
      {/* Mail, Calendar and Money first, where they are on Mail and Money; Calendar's own buttons after them */}
      <Stack.Toolbar placement="left">{places.buttons()}</Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {/* how many days side by side: right on the calendar, as Fantastical has it; a pinch on the grid does the same */}
        <Stack.Toolbar.Menu hidden={none} icon="rectangle.split.3x1" accessibilityLabel="Days Shown">
          <Stack.Toolbar.Menu inline title={regular ? "Days Shown, Unfolded" : "Days Shown, Folded"}>
            {COLUMN_CHOICES.map((n) => (
              <Stack.Toolbar.MenuAction key={n} isOn={mode === "days" && columns === n} onPress={() => pickColumns(n)}>
                {n === 1 ? "1 Day" : n === 7 ? "Week" : `${n} Days`}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button hidden={none} icon="checklist" onPress={() => router.push("/calendars")} accessibilityLabel="Calendars" />
        <Stack.Toolbar.Button icon="magnifyingglass" onPress={() => router.push("/find")} accessibilityLabel="Find" accessibilityHint="Searches Mail, Calendar and Money" />
      </Stack.Toolbar>
      {/* unfolded, the days step back and on either side of Today, in one pill as on iPad: up in the rail they sat
          under the back chevron, two "<" one above the other */}
      <Stack.Toolbar>
        <Stack.Toolbar.Button hidden={mode === "agenda" || !regular || none} icon="chevron.left" onPress={() => go(-columns)} accessibilityLabel={`Previous ${daysWord(columns).toLowerCase()}`} />
        <Stack.Toolbar.Button hidden={none} onPress={toToday} accessibilityLabel="Today">
          Today
        </Stack.Toolbar.Button>
        <Stack.Toolbar.Button hidden={mode === "agenda" || !regular || none} icon="chevron.right" onPress={() => go(columns)} accessibilityLabel={`Next ${daysWord(columns).toLowerCase()}`} />
        <Stack.Toolbar.Spacer />
        {/* the segmented control is its own pill: no second capsule round it */}
        <Stack.Toolbar.View hidden={none} hidesSharedBackground>
          <SegmentedControl
            values={segmentedValues}
            selectedIndex={mode === "agenda" ? 0 : 1}
            onChange={(e) => setMode(e.nativeEvent.selectedSegmentIndex === 0 ? "agenda" : "days")}
            style={{ width: 170 }}
          />
        </Stack.Toolbar.View>
        <Stack.Toolbar.Spacer />
        <Stack.Toolbar.Button icon="plus" disabled={none} onPress={() => quickAdd()} accessibilityLabel="New Event" />
      </Stack.Toolbar>
    </>
  );
});

/**
 * Every calendar of every account: the agenda, or days side by side on an hour grid, as many as you pick from the
 * view menu or by pinching (folded and unfolded each keep their own). The first day on screen is kept outside the
 * screen (lib/calendar.ts useCal), so folding and unfolding keep the same dates, and an open event's sheet stays open
 * over either.
 */
export default function CalendarScreen() {
  const { left, right, bottom } = useSafeAreaInsets();
  const { sizeClass } = useSizeClass();
  const regular = sizeClass === "regular";
  const anchor = useCal((s) => s.anchor);
  const mode = useCal((s) => s.mode);
  const setAnchor = useCal((s) => s.setAnchor);
  const setMode = useCal((s) => s.setMode);
  const posture = regular ? "regular" : "compact";
  const columns = useCal((s) => s.columns[posture]);
  const hour = useCal((s) => s.hour[posture]);
  // a jump to a day knows whether it's already on screen
  useEffect(() => useCal.getState().setShown(mode === "days" ? columns : 1), [columns, mode]);
  const now = useNow();
  const today = startOfDay(now);
  const cals = useCalendarMap();
  const accountsQ = useAccounts();
  const accounts = accountsQ.data?.accounts ?? [];
  const accountEmails = useMemo(() => new Map(accounts.map((a) => [a.id, a.email] as const)), [accounts]);
  // no account yet: nothing to show or add to, and the screen says so
  const none = noCalendarYet(accountsQ.data?.accounts);

  const strip = mode === "days" && columns === 1 && !regular;
  // the grid fetches the weeks of the days it has drawn (and the week strip's, for its dots), coalesced by week
  const [win, setWin] = useState(() => initialGridWindow(anchor, columns));
  const weekFrom = startOfWeek(anchor);
  const weekTo = addDays(weekFrom, 7);
  const gridFrom = strip ? Math.min(win.from, weekFrom) : win.from;
  const gridTo = strip ? Math.max(win.to, weekTo) : win.to;

  // the agenda starts on the day you're on (earlier days are the grid's) and grows as you scroll;
  // it shares the same per-week query cache as the grid, so switching modes is instant and pagination only fetches new weeks.
  const [weeks, setWeeks] = useState(3);
  const agendaFrom = anchor;
  const agendaTo = addDays(agendaFrom, weeks * 7);
  useEffect(() => setWeeks(3), [agendaFrom]);

  const activeFrom = mode === "days" ? gridFrom : agendaFrom;
  const activeTo = mode === "days" ? gridTo : agendaTo;
  const q = useWeeks(none ? 0 : activeFrom, none ? 0 : activeTo);
  // quietly prefetch one week before and after once the active grid window has settled
  usePrefetchAdjacentWeeks(gridFrom, gridTo, mode === "days" && !none && !q.loading && !q.fetching);

  const events = q.events;
  const busy = useMemo(() => (strip ? busyDays(events, weekFrom, weekTo) : EMPTY_BUSY), [strip, events, weekFrom, weekTo]);

  // opening the calendar looks for changes promptly, deferred past the open frame and throttled across rapid tab switches
  useEffect(() => {
    if (Date.now() - lastCalendarSyncAt < SYNC_COOLDOWN_MS) return;
    const id = setTimeout(() => {
      if (Date.now() - lastCalendarSyncAt < SYNC_COOLDOWN_MS) return;
      lastCalendarSyncAt = Date.now();
      void api.syncCalendars().catch(() => {});
    }, 250);
    return () => clearTimeout(id);
  }, []);
  // opened, or the app brought back, after a while away: on today, at now, as Calendar does; a fold or a quick look
  // elsewhere keeps the place. Leaving it (or the app) marks when it was last looked at.
  useEffect(() => {
    const cal = useCal.getState;
    cal().cameBack(Date.now());
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") {
        resetFormatCaches();
        cal().cameBack(Date.now());
      } else {
        cal().setSeen(Date.now());
      }
    });
    return () => {
      sub.remove();
      cal().setSeen(Date.now());
    };
  }, []);

  const go = useCallback((n: number) => {
    haptic.select();
    setAnchor(addDays(useCal.getState().anchor, n));
  }, [setAnchor]);
  const pickColumns = useCallback((n: number) => {
    haptic.select();
    useCal.getState().setColumns(posture, n);
    // a week starts on its Monday
    if (n === 7) setAnchor(startOfWeek(useCal.getState().anchor));
    if (useCal.getState().mode === "agenda") setMode("days");
  }, [posture, setAnchor, setMode]);
  // the week strip turns a week at a time, as Calendar's does
  const nextWeek = useFlingGesture({ direction: Directions.LEFT, runOnJS: true, onActivate: () => go(7) });
  const prevWeek = useFlingGesture({ direction: Directions.RIGHT, runOnJS: true, onActivate: () => go(-7) });
  // the hour the grid is scrolled to, while the calendar's open: kept through other days, a fold, and the agenda
  const kept = useRef<number | null>(null);

  const quickAdd = useCallback((start?: number) => {
    useCal.getState().setDraft(start ? { start, end: start + 3600_000 } : null);
    router.push("/new-event");
  }, []);
  const toDay = useCallback((d: number) => {
    if (useCal.getState().mode === "agenda") setMode("days");
    useCal.getState().showDay(d);
  }, [setMode]);
  const onEvent = useCallback((e: CalEvent) => openEvents([e]), []);
  const canDrag = useCallback((e: CalEvent) => canChange(e, calendarOf(cals, e), accountEmails.get(e.account_id)), [cals, accountEmails]);
  // a slot dragged out on the grid: quick add with its times
  const onCreate = useCallback((start: number, end: number) => {
    useCal.getState().setDraft({ start, end });
    router.push("/new-event");
  }, []);
  // a new all-day event pressed out on the all-day row (or a day's name): quick add, all day, on those days
  const onCreateAllDay = useCallback((start: number, end: number) => {
    useCal.getState().setDraft({ start, end, allDay: true });
    router.push("/new-event");
  }, []);
  // an event dragged to new times (a repeating one asks which times), with Undo in the pill
  const onMove = useCallback(
    (e: CalEvent, start: number, end: number) =>
      askScope(e, "Save", (scope) => void changeEvent(e, retimed(e, start, end), { start, end, allDay: false, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, scope)),
    [],
  );
  // an all-day event dragged to other days: the same, by its days
  const onMoveDays = useCallback(
    (e: CalEvent, days: number) =>
      askScope(e, "Save", (scope) => {
        const { next, edit } = movedAllDay(e, days);
        void changeEvent(e, next, edit, scope);
      }),
    [],
  );
  const onWindow = useCallback((a: number, b: number) => {
    const from = startOfWeek(a), to = addDays(startOfWeek(addDays(b, -1)), 7);
    setWin((w) => (w.from === from && w.to === to ? w : { from, to }));
  }, []);
  const onColumns = useCallback((n: number, first: number) => useCal.getState().setColumns(posture, n, first), [posture]);
  const onHour = useCallback((h: number) => useCal.getState().setHour(posture, h), [posture]);
  const onAgendaEnd = useCallback(() => {
    if (!q.fetching) setWeeks((w) => Math.min(w + 3, 52));
  }, [q.fetching]);
  // Today is always there, as in Calendar: on today already, it scrolls back to now
  const toToday = useCallback(() => {
    haptic.select();
    useCal.getState().revealAt(Date.now());
  }, []);

  const headerTitle = mode === "agenda" || none ? "Calendar" : fastMonthTitle(anchor, addDays(anchor, columns - 1));
  const dayTitleText = strip ? fastLongDay(anchor) : "";

  return (
    <>
      <CalendarChrome
        headerTitle={headerTitle}
        none={!!none}
        regular={regular}
        mode={mode}
        columns={columns}
        pickColumns={pickColumns}
        go={go}
        toToday={toToday}
        setMode={setMode}
        quickAdd={quickAdd}
      />

      <View style={[styles.root, { paddingLeft: left, paddingRight: right }]} collapsable={false}>
        <Notices />
        {none ? (
          // it scrolls, as the load error does: at the accessibility sizes in a short window its words outgrow it
          <ScrollView style={styles.failed} contentContainerStyle={{ flexGrow: 1, paddingBottom: bottom }}>
            <Empty icon={none.icon} title={none.title} line={none.line} />
          </ScrollView>
        ) : strip ? (
          <GestureDetector gesture={nextWeek}>
            <GestureDetector gesture={prevWeek}>
              <View collapsable={false}>
                <WeekStrip anchor={anchor} today={today} busy={busy} onDay={setAnchor} />
              </View>
            </GestureDetector>
          </GestureDetector>
        ) : null}
        {none ? null : q.error && !q.events.length ? (
          // it scrolls, clear of the Agenda and Days pills over its foot: at the accessibility sizes it's taller than
          // the room above them, and Try Again sat under them
          <ScrollView style={styles.failed} contentContainerStyle={[styles.center, { paddingBottom: bottom + 64 }]}>
            {/* at least the empty state's usual box, taller as its words grow, so they never run under Try Again */}
            <View style={{ minHeight: 220 }}>
              <Empty icon="calendar.badge.exclamationmark" title="Couldn't Load the Calendar" line={q.error.message} />
            </View>
            <Pressable onPress={() => void q.refetch()} accessibilityRole="button" hitSlop={10} disabled={q.fetching}>
              <Text style={[styles.retry, q.fetching && { color: C.secondary }]}>{q.fetching ? "Trying…" : "Try Again"}</Text>
            </Pressable>
          </ScrollView>
        ) : mode === "agenda" ? (
          <Agenda
            // a new first day starts the list at its top
            key={agendaFrom}
            from={agendaFrom}
            to={agendaTo}
            events={events}
            cals={cals}
            accounts={accounts}
            now={now}
            loading={q.loading}
            onEvent={onEvent}
            onEndReached={onAgendaEnd}
            onDay={toDay}
          />
        ) : (
          <View style={{ flex: 1 }}>
            {strip ? (
              <Text
                style={styles.dayTitle}
                numberOfLines={1}
                maxFontSizeMultiplier={1.6}
                // VoiceOver can't fling the week strip or swipe the grid a day: a swipe up or down here goes a day either way
                accessibilityRole="adjustable"
                accessibilityLabel="Day"
                accessibilityValue={{ text: dayTitleText }}
                accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
                onAccessibilityAction={(e) => go(e.nativeEvent.actionName === "increment" ? 1 : -1)}
                // one day, folded, has no all-day row to press until it has an all-day event: its name does the same
                onLongPress={() => {
                  haptic.lifted();
                  onCreateAllDay(anchor, addDays(anchor, 1));
                }}
              >
                {dayTitleText}
              </Text>
            ) : null}
            <DayGrid
              columns={columns}
              hour={hour}
              anchor={anchor}
              events={events}
              cals={cals}
              now={now}
              onEvent={onEvent}
              onMore={openEvents}
              onEmpty={quickAdd}
              onFirst={setAnchor}
              onWindow={onWindow}
              onColumns={onColumns}
              onHour={onHour}
              canDrag={canDrag}
              onCreate={onCreate}
              onCreateAllDay={onCreateAllDay}
              onMove={onMove}
              onMoveDays={onMoveDays}
              bottomInset={bottom + 64}
              kept={kept}
            />
          </View>
        )}
      </View>
      {/* over Today and the Agenda/Days pills: the calendar keeps its bar along the foot, even beside the Duo's rail,
          where the pill's own default sits low and would slide under them */}
      <UndoPill bottom={64} />
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  failed: { flex: 1 },
  center: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: 4, padding: 32 },
  retry: { fontSize: 17, color: C.tint },
  month: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 44 },
  monthText: { fontSize: 17, fontWeight: "600", color: C.label },
  dayTitle: { fontSize: 15, fontWeight: "600", color: C.label, paddingHorizontal: 16, paddingVertical: 8 },
});

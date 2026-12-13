import { useQuery } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { calendarScope, dateStrip, HALF_HOUR, OFFER_DAYS, openings, ownEvents, timeText, zoneAt } from "@/lib/availability";
import { addDays, atClock, dayIndex, dayLabel, longDay, startOfDay, time } from "@/lib/calendar";
import { calendarKeys } from "@/lib/calendar-data";
import { api } from "@/lib/client";
import { useConnection } from "@/lib/connection";
import { haptic } from "@/lib/haptics";
import type { Calendar } from "@/lib/types";
import { C } from "./theme";

// One read-only snapshot. An optimistic move/delete in the grid, a previous day's placeholder or a failed
// refresh must never turn into an offer. The live stream invalidates this along with the rest of Calendar.
async function snapshot(from: number, to: number, sender: string) {
  const { accounts } = await api.accounts();
  const { calendars } = accounts.find((a) => a.id === sender)?.calendar?.granted ? await api.calendars() : { calendars: [] };
  const scope = calendarScope(accounts, calendars, sender, Date.now());
  const { events } = scope.error ? { events: [] } : await api.events(from, to);
  // A blocked snapshot didn't fetch events. It must not turn into a free day as the phone clock catches up.
  return { accounts, calendars, error: scope.error, events: ownEvents(scope.checked, events) };
}

export function TimePicker({ sender, day, onDay, onPick }: { sender: string; day: number; onDay: (d: number) => void; onPick: (t: number) => void }) {
  const { height, fontScale } = useWindowDimensions();
  const [now, setNow] = useState(Date.now);
  const from = startOfDay(now);
  const to = addDays(from, OFFER_DAYS);
  const online = useConnection((s) => s.online);
  const focused = useIsFocused();
  const q = useQuery({
    queryKey: [...calendarKeys.all, "openings", sender, from, to], queryFn: () => snapshot(from, to, sender),
    refetchOnMount: "always", retry: false,
  });
  const { refetch } = q;
  const pending = useRef<symbol | null>(null);
  const [previous, setPrevious] = useState<Calendar[]>([]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") {
        setNow(Date.now());
        void refetch();
      } else {
        pending.current = null;
        setChecking(false);
      }
    });
    return () => { clearInterval(timer); sub.remove(); };
  }, [refetch]);
  const selected = day >= from && day < to ? day : from;
  const [checking, setChecking] = useState(false);
  const [changed, setChanged] = useState(false);
  const data = q.data;
  const scope = data && calendarScope(data.accounts, data.calendars, sender, now, previous);
  const error = !online ? "Offline. Can’t check your calendars." : q.isError ? "Couldn’t check your calendars."
    : data && now - q.dataUpdatedAt > 5 * 60_000 ? "Check the calendar again before choosing a time." : data?.error ?? scope?.error;
  const loading = checking || q.isFetching || !data;
  useEffect(() => {
    if (!error && !loading && data) setPrevious(data.calendars);
  }, [data, error, loading]);
  useLayoutEffect(() => {
    setChecking(false);
    return () => { pending.current = null; };
  }, [selected, sender, online, focused]);
  const slots = !error && !loading && data ? openings(selected, data.events, now) : [];
  const choose = async (slot: number) => {
    if (!focused || pending.current || !data || !slots.includes(slot)) return;
    const request = Symbol();
    pending.current = request;
    setChecking(true);
    const result = await refetch();
    if (pending.current !== request) return;
    pending.current = null;
    setChecking(false);
    const fresh = result.data;
    const at = Date.now();
    setNow(at);
    if (!result.isSuccess || result.isFetching || !fresh || fresh.error || !useConnection.getState().online) return;
    const checked = calendarScope(fresh.accounts, fresh.calendars, sender, at, data.calendars);
    if (checked.error) return;
    if (scope?.key !== checked.key || timeText(slot, now) !== timeText(slot, at) || !openings(selected, fresh.events, at).includes(slot)) return setChanged(true);
    haptic.select();
    onPick(slot);
  };
  const [width, setWidth] = useState(0);
  const { size, offset } = dateStrip(width, fontScale, dayIndex(from, selected));
  return (
    <ScrollView style={{ maxHeight: Math.min(300 * fontScale, height * 0.4) }} contentContainerStyle={[s.panel, fontScale > 2 && s.compact]} keyboardShouldPersistTaps="handled">
      <View style={s.title}>
        <Text style={s.day} maxFontSizeMultiplier={1.6} accessibilityRole="header" accessibilityLabel={longDay(selected)}>
          {dayLabel(selected, { month: fontScale > 1.35 ? "short" : "long", day: "numeric" })}
        </Text>
        <Text style={s.caption} maxFontSizeMultiplier={1.6}>30 min · {zoneAt(atClock(selected, 12 * 60))}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        snapToInterval={size} decelerationRate="fast" contentOffset={{ x: offset, y: 0 }}>
        {Array.from({ length: OFFER_DAYS }, (_, i) => {
          const d = addDays(from, i);
          const on = d === selected;
          return (
            <Pressable key={d} disabled={checking} accessibilityRole="button" accessibilityLabel={longDay(d)} accessibilityState={{ selected: on }}
              onPress={() => { haptic.select(); onDay(d); setChanged(false); }} style={[s.date, { width: size }, on && s.on]}>
              <Text style={[s.caption, on && s.lit]} maxFontSizeMultiplier={1.4}>{dayLabel(d, { weekday: "short" })}</Text>
              <Text style={[s.number, on && s.lit]} maxFontSizeMultiplier={1.4}>{new Date(d).getDate()}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {error ? (
        <View><Text style={s.note} accessibilityRole="alert">{error}</Text>
          <Pressable onPress={() => void refetch()} style={s.retry} accessibilityRole="button"><Text style={[s.link, { color: C.tint }]}>Try Again</Text></Pressable>
        </View>
      ) : loading ? <ActivityIndicator style={s.retry} accessibilityLabel="Checking calendars" /> : (
        <>
          {changed ? <Text style={s.note} accessibilityRole="alert">Availability changed. Check again before choosing.</Text> : null}
          <Text style={s.caption} maxFontSizeMultiplier={1.6}>{slots.length ? scope?.note : "No 30 min openings from 9 AM to 6 PM."}</Text>
          <View style={s.times}>
            {slots.map((t) => (
              <Pressable key={t} accessibilityRole="button" accessibilityLabel={`Insert ${time(t)} to ${time(t + HALF_HOUR)}, ${longDay(t)}, ${zoneAt(t)}`}
                accessibilityHint="Adds the start time to your reply. Does not book or send."
                onPress={() => void choose(t)} style={({ pressed }) => [s.slot, pressed && s.pressed]}>
                <Text maxFontSizeMultiplier={1.6} style={s.link}>{time(t)}</Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  panel: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 12, gap: 8 },
  compact: { gap: 5, paddingTop: 0, paddingBottom: 4 },
  title: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  day: { fontSize: 17, fontWeight: "600", color: C.label, letterSpacing: -0.3 },
  caption: { fontSize: 13, fontWeight: "500", color: C.secondary },
  date: { minHeight: 44, alignItems: "center", gap: 2, paddingVertical: 6, borderRadius: 16 },
  on: { backgroundColor: C.label },
  lit: { color: C.bg },
  number: { fontSize: 18, fontWeight: "600", color: C.label },
  times: { flexDirection: "row", flexWrap: "wrap", columnGap: 8 },
  slot: { minHeight: 44, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", minWidth: 48 },
  pressed: { backgroundColor: C.fill, borderRadius: 10 },
  link: { fontSize: 17, fontWeight: "600", color: C.label, fontVariant: ["tabular-nums"] },
  note: { fontSize: 15, color: C.secondary },
  retry: { minHeight: 44, justifyContent: "center" },
});

import { keepPreviousData, useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { haptic } from "./haptics";
import { useEffect, useMemo, useState } from "react";
import { Alert, AppState } from "react-native";
import { addDays, answeredText, notedText, calendarKey, DEFAULT_COLUMNS, DEFAULT_HOUR, eventKey, HOUR_MAX, HOUR_MIN, nearestColumns, time, undoEdit, weeksOf, changedText, useCal, type Posture } from "./calendar";
import { calendarKeys, deleteEvent, holdForUndo, respondToEvent, respondToInvite, updateEvent } from "./calendar-data";
import { api, queryClient, useAccounts, useToast } from "./client";
import { readLocal, writeLocal } from "./local";
import type { CalEvent, Calendar, EventEdit, Invite, Response, Scope } from "./types";

/** The calendar's data, from Tern's API (the web app's src/web/lib/calendar.ts asks for the same). */

export function useCalendars() {
  return useQuery({ queryKey: calendarKeys.calendars, queryFn: () => api.calendars(), staleTime: 30_000 });
}

export function useCalendarMap() {
  const { data } = useCalendars();
  return useMemo(() => new Map((data?.calendars ?? []).map((c) => [calendarKey(c), c] as const)), [data]);
}

export function useEvents(from: number, to: number) {
  return useQuery({
    queryKey: calendarKeys.events(from, to),
    queryFn: () => api.events(from, to),
    staleTime: 15_000,
    // the days before stay up while the next ones load: no flash of an empty grid
    placeholderData: keepPreviousData,
  });
}

/**
 * The events of every week the grid has drawn (as it scrolls sideways, a week at a time): each week is its own list,
 * so a day scrolled to fetches only the week that's new, and the ones before stay up while it loads.
 */
export function useWeeks(from: number, to: number) {
  const weeks = weeksOf(from, to);
  return useQueries({
    queries: weeks.map((w) => ({ queryKey: calendarKeys.events(w, addDays(w, 7)), queryFn: () => api.events(w, addDays(w, 7)), staleTime: 15_000 })),
    combine: combineWeeks,
  });
}

// one function for every render: react-query keeps what it made while the weeks' lists stay the same
function combineWeeks(qs: UseQueryResult<{ events: CalEvent[] }>[]) {
  const seen = new Map<string, CalEvent>();
  for (const q of qs) for (const e of q.data?.events ?? []) seen.set(eventKey(e), e);
  const failed = qs.find((q) => q.isError && !q.data);
  return {
    events: [...seen.values()],
    loading: qs.some((q) => q.isFetching && !q.data),
    error: failed?.error ?? null,
    fetching: qs.some((q) => q.isFetching),
    refetch: () => Promise.all(qs.map((q) => q.refetch())),
  };
}

// how many days the grid shows and how tall an hour is, folded and unfolded: the person's choice, kept on the phone
const VIEW_FILE = "calendar-view.json";
{
  const kept = readLocal<{ columns?: Partial<Record<Posture, number>>; hour?: Partial<Record<Posture, number>> }>(VIEW_FILE);
  const col = (p: Posture) => nearestColumns(Number(kept?.columns?.[p]) || DEFAULT_COLUMNS[p]);
  const hr = (p: Posture) => Math.min(HOUR_MAX, Math.max(HOUR_MIN, Number(kept?.hour?.[p]) || DEFAULT_HOUR));
  if (kept) useCal.setState({ columns: { compact: col("compact"), regular: col("regular") }, hour: { compact: hr("compact"), regular: hr("regular") } });
  useCal.subscribe((s, prev) => {
    if (s.columns !== prev.columns || s.hour !== prev.hour) writeLocal(VIEW_FILE, { columns: s.columns, hour: s.hour });
  });
}

export function useInvites(account: string, thread: string) {
  return useQuery({ queryKey: calendarKeys.invites(account, thread), queryFn: () => api.invites(account, thread), staleTime: 30_000 });
}

/** Accounts that haven't given Tern their calendar (their mail works all the same), and ones whose calendar has trouble. */
export function useCalendarAccounts() {
  const { data } = useAccounts();
  const list = data?.accounts ?? [];
  return {
    accounts: list,
    without: list.filter((a) => a.calendar && !a.calendar.granted),
    broken: list.filter((a) => a.calendar?.granted && a.calendar.status === "error" && a.calendar.error),
  };
}

// an alert, not the toast: the event sheet, quick add and the calendars list sit over the screen the toast is on
const failed = (what: string, e: unknown) => {
  haptic.error();
  Alert.alert(what, e instanceof Error ? e.message : String(e));
};

/**
 * Yes / Maybe / No: on the event at once, a haptic, and what you said in the pill; put back if Tern can't. In a sheet
 * (inSheet) the pill would sit behind it, and the sheet's own buttons already show the answer.
 */
export function useAnswer({ inSheet = false } = {}) {
  const [pending, setPending] = useState(false);
  const run = async (send: () => Promise<void>, r: Response, who?: string, note?: string) => {
    setPending(true);
    if (note === undefined) haptic.select();
    try {
      await send();
      // a note sent: a tap of success as it reaches Tern (in the sheet, the note shows under the answer instead)
      if (note !== undefined) {
        haptic.success();
        if (!inSheet) useToast.getState().show(notedText(note, who));
      } else if (!inSheet) useToast.getState().show(who ? `${answeredText(r)}. ${who} will see it.` : answeredText(r));
    } catch (e) {
      failed("Couldn't Answer", e);
    } finally {
      setPending(false);
    }
  };
  return {
    pending,
    event: (e: CalEvent, r: Response, note?: string) =>
      run(() => respondToEvent(queryClient, api, e, r, note), r, e.organizer && !e.organizer.email.endsWith("calendar.google.com") ? e.organizer.name || e.organizer.email : undefined, note),
    invite: (account: string, thread: string, inv: Invite, r: Response, note?: string) =>
      run(() => respondToInvite(queryClient, api, account, thread, inv, r, note), r, inv.ics.organizer ? inv.ics.organizer.name || inv.ics.organizer.email : undefined, note),
  };
}

/** Show or hide a calendar: at once here, kept on Tern (the web app shows the same choice). */
export async function setShown(cal: Calendar, shown: boolean) {
  await queryClient.cancelQueries({ queryKey: calendarKeys.calendars });
  const mark = (on: boolean) =>
    queryClient.setQueryData<{ calendars: Calendar[] }>(calendarKeys.calendars, (d) =>
      d && { calendars: d.calendars.map((c) => (calendarKey(c) === calendarKey(cal) ? { ...c, shown: on ? 1 : 0 } : c)) });
  mark(shown);
  try {
    await api.setShown(cal, shown);
  } catch (e) {
    mark(!shown);
    failed("Couldn't Change That Calendar", e);
  } finally {
    void queryClient.invalidateQueries({ queryKey: calendarKeys.all });
  }
}

/**
 * The time now, a minute at a time on the minute: the red line on the grid, and what's past. Coming back to the app
 * catches up at once, rather than showing the time it was put away (and yesterday as today) for up to a minute.
 */
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      t = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    t = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      clearTimeout(t);
      tick();
    });
    return () => {
      clearTimeout(t);
      sub.remove();
    };
  }, []);
  return now;
}

/** The events as the calendar has them now: an answer given in the sheet, or a change synced, shows in it. */
export function useFresh(events: CalEvent[]) {
  const [, bump] = useState(0);
  useEffect(() => queryClient.getQueryCache().subscribe((ev) => ev.query.queryKey[0] === "calendar" && ev.type === "updated" && bump((n) => n + 1)), []);
  const lists = queryClient.getQueriesData<{ events: CalEvent[] }>({ queryKey: ["calendar", "events"] });
  return events.map((e) => {
    const key = eventKey(e);
    for (const [, d] of lists) {
      const found = d?.events.find((x) => eventKey(x) === key);
      if (found) return found;
    }
    return e;
  });
}

/**
 * Change an event (new times from a drag on the grid, or the edit sheet): at once on the calendar, with Undo in the pill.
 * One time's change goes at once, and Undo changes it back. A change to a series' later times splits it on Google,
 * which Undo couldn't put back: it waits for the pill to go before it's sent, as a delete does, and Undo just drops it.
 */
export async function changeEvent(e: CalEvent, next: CalEvent, edit: EventEdit, scope: Scope = "one", { inSheet = false } = {}) {
  try {
    if (!inSheet && scope === "following") {
      const held = holdForUndo(useToast, changedText(e, next, scope), () => haptic.select());
      return await updateEvent(queryClient, api, e, next, edit, scope, held);
    }
    const saved = await updateEvent(queryClient, api, e, next, edit, scope);
    if (inSheet || !saved) return saved;
    const undo = () => {
      useToast.getState().hide();
      haptic.select();
      const was = { start: e.start, end: e.end, all_day: e.all_day, start_date: e.start_date, end_date: e.end_date };
      void changeEvent(saved, { ...saved, ...was, summary: e.summary, location: e.location, description: e.description }, undoEdit(e, edit), "one", { inSheet: true });
    };
    useToast.getState().show(changedText(e, next, scope), undo);
    return saved;
  } catch (err) {
    failed("Couldn't Change the Event", err);
    return null;
  }
}

/**
 * Delete an event: gone at once, with Undo in the pill; deleted on Tern once the pill goes (or another takes its
 * place), put back if Tern can't. Guests hear of it from Google.
 */
export async function removeEvent(e: CalEvent, scope: Scope = "one") {
  const held = holdForUndo(useToast, scope === "following" ? "Deleted this and later events" : "Event deleted", () => haptic.select());
  try {
    await deleteEvent(queryClient, api, e, scope, held);
  } catch (err) {
    failed("Couldn't Delete the Event", err);
  }
}

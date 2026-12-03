import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { haptic } from "./haptics";
import { useEffect, useMemo, useState } from "react";
import { Alert, AppState } from "react-native";
import { answeredText, calendarKey, eventKey } from "./calendar";
import { calendarKeys, respondToEvent, respondToInvite } from "./calendar-data";
import { api, queryClient, useAccounts, useToast } from "./client";
import type { CalEvent, Calendar, Invite, Response } from "./types";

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
  const run = async (send: () => Promise<void>, r: Response, who?: string) => {
    setPending(true);
    haptic.select();
    try {
      await send();
      if (!inSheet) useToast.getState().show(who ? `${answeredText(r)}. ${who} will see it.` : answeredText(r));
    } catch (e) {
      failed("Couldn't answer", e);
    } finally {
      setPending(false);
    }
  };
  return {
    pending,
    event: (e: CalEvent, r: Response) => run(() => respondToEvent(queryClient, api, e, r), r, e.organizer && !e.organizer.email.endsWith("calendar.google.com") ? e.organizer.name || e.organizer.email : undefined),
    invite: (account: string, thread: string, inv: Invite, r: Response) =>
      run(() => respondToInvite(queryClient, api, account, thread, inv, r), r, inv.ics.organizer ? inv.ics.organizer.name || inv.ics.organizer.email : undefined),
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
    failed("Couldn't change that calendar", e);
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

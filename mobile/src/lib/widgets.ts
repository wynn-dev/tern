import { QueryObserver } from "@tanstack/react-query";
import { requireOptionalNativeModule } from "expo";
import { router, usePathname } from "expo-router";
import { useEffect, useState } from "react";
import { addDays, dayOf, fromIsoDay, useCal } from "./calendar";
import { calendarKeys } from "./calendar-data";
import { api, queryClient } from "./client";
import { useConnection } from "./connection";
import { leaveThen } from "./leave";
import { calendarWarmSpan, sliceEventsForRange } from "./liveSync";
import { useSession, type Pairing } from "./session";
import { today } from "./today";
import { useUi } from "./ui";
import { useToday } from "./useToday";
import { resolveWidgetEvent, shouldPublish, widgetScope, widgetSnapshot, type WidgetSnapshot, type WidgetSources } from "./widget-data";
import { canOpenWidget, useWidgetLink, type WidgetLink } from "./widget-links";
import { STARTED_AT } from "./zeroUnread";

type Native = { getSnapshot(): string | null; setSnapshot(json: string | null): boolean };
const native = requireOptionalNativeModule<Native>("TernWidgets");

function saved(scope: string): WidgetSnapshot | undefined {
  try {
    const raw = native?.getSnapshot();
    const snapshot = raw && JSON.parse(raw);
    if (snapshot?.version === 1 && snapshot.scope === scope) return snapshot;
  } catch {}
}

export function keepWidgetSession() {
  useSession.subscribe((session, previous) => {
    if (!session.loaded || previous.loaded && previous.pairing === session.pairing) return;
    if (previous.loaded || !session.pairing) useWidgetLink.setState({ pending: null });
    if (previous.loaded || !session.pairing || !saved(widgetScope(session.pairing))) native?.setSnapshot(null);
  });
}

function queries(day: number) {
  const until = addDays(day, 2);
  return {
    accounts: { queryKey: ["accounts"], queryFn: () => api.accounts() },
    calendars: { queryKey: calendarKeys.calendars, queryFn: () => api.calendars() },
    events: { queryKey: calendarKeys.events(day, until), queryFn: () => api.events(day, until) },
  };
}

export function watchWidgets(pairing: Pairing, day: number) {
  if (!native) return;
  const scope = widgetScope(pairing);
  let last = saved(scope);
  const options = queries(day);
  const accounts = new QueryObserver(queryClient, {
    ...options.accounts,
    // Refresh on mount if the accounts snapshot came from disk cache before this launch; skip duplicate refetch when already fresh.
    refetchOnMount: (query) => (query.state.dataUpdatedAt < STARTED_AT ? "always" : true),
  });
  const calendars = new QueryObserver(queryClient, options.calendars);
  const until = addDays(day, 2);
  const span = calendarWarmSpan(day);
  const events = new QueryObserver(queryClient, {
    queryKey: options.events.queryKey,
    queryFn: async () => {
      const now = Date.now();
      const needsWarm = span.weeks.some(([from, to]) => {
        const s = queryClient.getQueryState(calendarKeys.events(from, to));
        return !s?.data || s.dataUpdatedAt < STARTED_AT || now - s.dataUpdatedAt >= 60_000;
      });
      if (!needsWarm) return api.events(day, until);
      const res = await api.events(span.from, span.to);
      if (pairing !== useSession.getState().pairing) return { events: sliceEventsForRange(res.events, day, until) };
      const fetchedAt = Date.now();
      for (const [from, to] of span.weeks) {
        queryClient.setQueryData(calendarKeys.events(from, to), { events: sliceEventsForRange(res.events, from, to) }, { updatedAt: fetchedAt });
      }
      return { events: sliceEventsForRange(res.events, day, until) };
    },
  });
  let queued = false;
  let stopped = false;
  function publish() {
    queued = false;
    if (stopped || pairing !== useSession.getState().pairing) return;
    const mail = accounts.getCurrentResult();
    const sources: WidgetSources = {
      accounts: mail.dataUpdatedAt < STARTED_AT ? { data: undefined, dataUpdatedAt: 0 } : mail,
      calendars: calendars.getCurrentResult(),
      events: events.getCurrentResult(),
    };
    const connection = useConnection.getState();
    const offline = !connection.online || mail.isError || calendars.getCurrentResult().isError || events.getCurrentResult().isError || (!connection.lastSeen && !!last?.offline);
    const snapshot = widgetSnapshot(scope, day, sources, offline, last);
    if (shouldPublish(snapshot, last) && native?.setSnapshot(JSON.stringify(snapshot))) last = snapshot;
  }
  function changed() {
    if (!queued) queueMicrotask(publish);
    queued = true;
  }
  const subscriptions = [accounts.subscribe(changed), calendars.subscribe(changed), events.subscribe(changed),
    useConnection.subscribe((state, previous) => { if (state.online !== previous.online) changed(); })];
  changed();
  return () => {
    stopped = true;
    subscriptions.forEach((unsubscribe) => unsubscribe());
  };
}

async function widgetEvent(pairing: Pairing, key: string) {
  const day = today();
  const options = queries(day);
  try {
    await Promise.all([
      queryClient.fetchQuery({ ...options.accounts, staleTime: 0 }),
      queryClient.fetchQuery({ ...options.calendars, staleTime: 0 }),
      queryClient.fetchQuery({ ...options.events, staleTime: 0 }),
    ]);
    if (pairing !== useSession.getState().pairing) return;
    const accounts = queryClient.getQueryState<Awaited<ReturnType<typeof api.accounts>>>(options.accounts.queryKey);
    const calendars = queryClient.getQueryState<Awaited<ReturnType<typeof api.calendars>>>(options.calendars.queryKey);
    const events = queryClient.getQueryState<Awaited<ReturnType<typeof api.events>>>(options.events.queryKey);
    if (!accounts || !calendars || !events) return;
    return resolveWidgetEvent(widgetScope(pairing), day, { accounts, calendars, events }, key);
  } catch {
    return;
  }
}

export function useWidgets(ready: boolean) {
  const pairing = useSession((state) => state.pairing);
  const day = useToday();
  const path = usePathname();
  const pending = useWidgetLink((state) => state.pending);
  const [detail, setDetail] = useState<{ pairing: Pairing; key: string } | null>(null);
  useEffect(() => (pairing ? watchWidgets(pairing, day) : undefined), [pairing, day]);
  useEffect(() => {
    if (!ready || !pairing || !pending) return;
    useWidgetLink.setState({ pending: null });
    setDetail(null);
    if (!canOpenWidget(path)) return;
    leaveThen(() => {
      if (pairing !== useSession.getState().pairing || !canOpenWidget(path)) return;
      openWidget(pending, path);
      if (pending.kind === "event") setDetail({ pairing, key: pending.key });
    });
  }, [ready, pairing, pending, path]);
  useEffect(() => {
    if (!detail || detail.pairing !== pairing || path !== "/calendar") return;
    let active = true;
    void widgetEvent(pairing, detail.key).then((event) => {
      if (!active) return;
      setDetail(null);
      if (!event || pairing !== useSession.getState().pairing) return;
      const calendar = useCal.getState();
      if (event.all_day) calendar.showDay(Math.max(dayOf(event), today()));
      else calendar.revealAt(Math.max(event.start, today()));
      calendar.setSheet([event]);
      router.push("/event");
    });
    return () => {
      active = false;
      setDetail((current) => current === detail ? null : current);
    };
  }, [detail, pairing, path]);
}

function openWidget(link: WidgetLink, path: string) {
  if (link.kind === "inbox") {
    useWidgetLink.setState((state) => ({ inbox: state.inbox + 1 }));
    useUi.getState().reset();
    if (path !== "/") router.dismissTo("/");
    return;
  }
  const calendar = useCal.getState();
  if (link.kind === "day" && link.date) calendar.setAnchor(fromIsoDay(link.date));
  else calendar.revealAt(Date.now());
  if (path !== "/calendar") router.navigate("/calendar");
}

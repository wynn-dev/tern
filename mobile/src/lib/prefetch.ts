import { calendarKeys } from "./calendar-data";
import { api, queryClient } from "./client";
import { useConnection } from "./connection";
import { calendarWarmSpan, runBounded, sliceEventsForRange } from "./liveSync";
import { useSession } from "./session";
import type { CalEvent, Thread } from "./types";

const THREAD_FRESH_MS = 60_000;
const CALENDAR_FRESH_MS = 60_000;

/**
 * Prefetches full thread payloads (`["thread", a, t]`) in the background with bounded concurrency
 * so tapping a visible Inbox email or stepping to a neighbour opens instantaneously without a spinner.
 */
export function prefetchThreads(
  items: readonly Pick<Thread, "account_id" | "thread_id" | "draft">[],
  opts: { limit?: number; concurrency?: number; delayMs?: number } = {},
): () => void {
  const { limit = 6, concurrency = 2, delayMs = 350 } = opts;
  let cancelled = false;
  const targets: { account: string; thread: string }[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (targets.length >= limit) break;
    if (item.draft) continue;
    const key = `${item.account_id}\u0000${item.thread_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ account: item.account_id, thread: item.thread_id });
  }
  if (!targets.length) return () => {};

  const timer = setTimeout(() => {
    if (cancelled) return;
    const pairing = useSession.getState().pairing;
    if (!pairing || !useConnection.getState().online) return;
    const token = pairing.token;
    const now = Date.now();
    const due = targets.filter(({ account, thread }) => {
      const state = queryClient.getQueryState(["thread", account, thread]);
      if (state?.fetchStatus === "fetching") return false;
      if (state?.data && now - state.dataUpdatedAt < THREAD_FRESH_MS) return false;
      return true;
    });
    if (!due.length) return;
    void runBounded(
      due,
      concurrency,
      async ({ account, thread }) => {
        if (cancelled || !useConnection.getState().online || useSession.getState().pairing?.token !== token) return;
        await queryClient.prefetchQuery({
          queryKey: ["thread", account, thread],
          queryFn: () => api.thread(account, thread),
          staleTime: THREAD_FRESH_MS,
        });
      },
      () => cancelled || !useConnection.getState().online || useSession.getState().pairing?.token !== token,
    );
  }, delayMs);

  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}

let activeCalendarWarm: { key: string; promise: Promise<void> } | null = null;

/**
 * Warms Calendar and Widget queries in the background after Mail paints using ONE calendars request
 * and ONE 6-week events range request, slicing into the exact weekly `calendarKeys.events(w, w+7)`
 * buckets and the 2-day widget key `calendarKeys.events(day, day+2)`.
 */
export function warmCalendar(day: number): Promise<void> {
  const pairing = useSession.getState().pairing;
  if (!pairing || !useConnection.getState().online) return Promise.resolve();
  const token = pairing.token;
  const span = calendarWarmSpan(day);
  const warmKey = `${pairing.server}:${day}`;
  if (activeCalendarWarm?.key === warmKey) return activeCalendarWarm.promise;

  const now = Date.now();
  const calState = queryClient.getQueryState(calendarKeys.calendars);
  const needCalendars = !(calState?.data && now - calState.dataUpdatedAt < CALENDAR_FRESH_MS) && calState?.fetchStatus !== "fetching";
  const widgetEventsFetching =
    queryClient.getQueryState(calendarKeys.events(span.widget[0], span.widget[1]))?.fetchStatus === "fetching";
  const needEvents =
    !widgetEventsFetching &&
    span.weeks.some(([from, to]) => {
      const s = queryClient.getQueryState(calendarKeys.events(from, to));
      return !(s?.data && now - s.dataUpdatedAt < CALENDAR_FRESH_MS) && s?.fetchStatus !== "fetching";
    });
  if (!needCalendars && !needEvents) return Promise.resolve();

  const promise = (async () => {
    try {
      const jobs: Promise<unknown>[] = [];
      if (needCalendars) {
        jobs.push(
          queryClient.prefetchQuery({
            queryKey: calendarKeys.calendars,
            queryFn: () => api.calendars(),
            staleTime: CALENDAR_FRESH_MS,
          }),
        );
      }
      if (needEvents) {
        jobs.push(
          api.events(span.from, span.to).then((res) => {
            if (useSession.getState().pairing?.token !== token) return;
            const fetchedAt = Date.now();
            const all: CalEvent[] = res.events;
            for (const [from, to] of span.weeks) {
              queryClient.setQueryData(calendarKeys.events(from, to), { events: sliceEventsForRange(all, from, to) }, { updatedAt: fetchedAt });
            }
            const [wFrom, wTo] = span.widget;
            queryClient.setQueryData(calendarKeys.events(wFrom, wTo), { events: sliceEventsForRange(all, wFrom, wTo) }, { updatedAt: fetchedAt });
          }),
        );
      }
      await Promise.all(jobs);
    } catch {
      // Best-effort background warm-up; Calendar and Widgets fetch on demand if offline or errored.
    } finally {
      if (activeCalendarWarm?.key === warmKey) activeCalendarWarm = null;
    }
  })();

  activeCalendarWarm = { key: warmKey, promise };
  return promise;
}

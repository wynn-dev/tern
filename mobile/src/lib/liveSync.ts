import type { QueryClient } from "@tanstack/react-query";
import { addDays, DAY, startOfWeek } from "./calendar";
import type { CalEvent, TernEvent } from "./types";

/**
 * Pure coordination helpers for live SSE sync, self-echo suppression, and background cache warm-up.
 * Kept free of React Native so unit tests exercise the exact logic.
 */

/**
 * Query roots invalidated when the SSE stream reopens after a background pause while online.
 * TanStack Query refetches active observers immediately (e.g. an open Inbox, an already-open
 * `["thread", a, t]`, or an active Calendar/Widget observer) and marks inactive queries stale
 * so they revalidate on next visit, without tearing down closed threads or unrelated caches.
 */
export const RESUME_INVALIDATE_KEYS = [["threads"], ["accounts"], ["thread"], ["calendar"]] as const;

export const SELF_ECHO_TTL_MS = 5_000;
/** Six weeks around today: 2 weeks back and 4 weeks forward, covering folded (3-col), unfolded (5-col, buf=10), and widget (2d) in one request. */
export const CALENDAR_WARM_WEEKS_BACK = 2;
export const CALENDAR_WARM_WEEKS_FORWARD = 4;

const keyOf = (account: string, thread: string) => `${account}\u0000${thread}`;

type EchoEntry = { count: number; expiresAt: number };

/**
 * Tracks thread actions this device just initiated (`act` / `actMany`) so when Tern echoes the
 * same `[account, thread]` back on the SSE stream ~250ms later, we don't redundantly refetch
 * the thread body, Inbox/Unread lists, accounts, and calendar invites we already patched.
 *
 * Each recorded action buys exactly ONE echo credit with a short TTL:
 * - A second event for the same thread (e.g. a new reply arriving from Gmail right after we
 *   marked it read) finds 0 remaining credits and triggers full invalidation immediately.
 * - Any batch carrying a non-thread event (`ai`, `account`, `sync`, `calendar`) or any key not
 *   in the tracker is never suppressed.
 */
export function createSelfEchoTracker(ttlMs = SELF_ECHO_TTL_MS) {
  const pending = new Map<string, EchoEntry>();

  const prune = (now: number) => {
    for (const [k, v] of pending) {
      if (v.expiresAt <= now || v.count <= 0) pending.delete(k);
    }
  };

  return {
    record(account: string, thread: string, now = Date.now()) {
      prune(now);
      const k = keyOf(account, thread);
      const cur = pending.get(k);
      pending.set(k, { count: (cur?.count ?? 0) + 1, expiresAt: now + ttlMs });
    },
    release(account: string, thread: string) {
      const k = keyOf(account, thread);
      const cur = pending.get(k);
      if (!cur) return;
      if (cur.count <= 1) pending.delete(k);
      else pending.set(k, { ...cur, count: cur.count - 1 });
    },
    /** Consumes one credit if present and unexpired; returns true when this key was our own echo. */
    consume(account: string, thread: string, now = Date.now()): boolean {
      prune(now);
      const k = keyOf(account, thread);
      const cur = pending.get(k);
      if (!cur || cur.count <= 0) return false;
      if (cur.count === 1) pending.delete(k);
      else pending.set(k, { ...cur, count: cur.count - 1 });
      return true;
    },
    clear() {
      pending.clear();
    },
    size(now = Date.now()) {
      prune(now);
      return pending.size;
    },
  };
}

export type SelfEchoTracker = ReturnType<typeof createSelfEchoTracker>;

export type BatchDecision = {
  threadKeys: [string, string][];
  invalidateLists: boolean;
  invalidateAccounts: boolean;
  invalidateCalendar: boolean;
  invalidateInvites: boolean;
};

/**
 * Classifies a 250ms SSE batch into cache invalidations while consuming self-initiated thread echoes.
 * External changes, sync/account/ai/calendar events, and any unrecognised thread keys always
 * trigger full invalidation.
 */
export function classifyEventBatch(batch: TernEvent[], tracker: SelfEchoTracker, now = Date.now()): BatchDecision {
  const threadKeys: [string, string][] = [];
  const seen = new Set<string>();
  let invalidateLists = false;
  let invalidateCalendar = false;

  for (const e of batch) {
    if (e.type === "threads") {
      for (const [a, t] of e.keys) {
        if (tracker.consume(a, t, now)) continue;
        invalidateLists = true;
        const k = keyOf(a, t);
        if (!seen.has(k)) {
          seen.add(k);
          threadKeys.push([a, t]);
        }
      }
    } else if (e.type === "ai") {
      invalidateLists = true;
      for (const [a, t] of e.keys) {
        const k = keyOf(a, t);
        if (!seen.has(k)) {
          seen.add(k);
          threadKeys.push([a, t]);
        }
      }
    } else if (e.type === "account" || e.type === "sync") {
      invalidateLists = true;
    } else if (e.type === "calendar") {
      invalidateCalendar = true;
    }
  }

  return {
    threadKeys,
    invalidateLists,
    invalidateAccounts: invalidateLists || invalidateCalendar,
    invalidateCalendar,
    invalidateInvites: !invalidateCalendar && invalidateLists,
  };
}

/**
 * Exact client-side equivalent of Tern server's `eventsBetween(from, to)` SQL predicate:
 * all-day events carry a ±1 day UTC buffer because their stored `start`/`end` are UTC midnight,
 * whereas timed events overlap strictly (`start < to && end > from`).
 */
export function sliceEventsForRange(events: readonly CalEvent[], from: number, to: number): CalEvent[] {
  return events.filter((e) => (e.all_day ? e.start < to + DAY && e.end > from - DAY : e.start < to && e.end > from));
}

/**
 * Returns the single-request 6-week warm-up span `[from, to]` around `day`, plus the 6 weekly
 * `[w, addDays(w, 7)]` buckets and the 2-day widget span `[day, addDays(day, 2)]`.
 */
export function calendarWarmSpan(day: number) {
  const w0 = startOfWeek(day);
  const from = addDays(w0, -7 * CALENDAR_WARM_WEEKS_BACK);
  const to = addDays(w0, 7 * CALENDAR_WARM_WEEKS_FORWARD);
  const weeks: [number, number][] = [];
  for (let w = from; w < to; w = addDays(w, 7)) weeks.push([w, addDays(w, 7)]);
  const widget: [number, number] = [day, addDays(day, 2)];
  return { from, to, weeks, widget };
}

/** Runs async jobs with a hard concurrency cap, stopping early when `cancelled()` turns true. */
export async function runBounded<T>(items: readonly T[], concurrency: number, run: (item: T) => Promise<void>, cancelled: () => boolean = () => false) {
  if (!items.length || concurrency <= 0) return;
  let index = 0;
  const worker = async () => {
    while (!cancelled() && index < items.length) {
      const item = items[index++];
      if (item === undefined) break;
      try {
        await run(item);
      } catch {
        // Prefetch is best-effort; foreground queries handle retries and error states.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
}

export type CalendarSliceTarget = { key: readonly unknown[]; from: number; to: number };

let calendarGeneration = 0;

/** Bumps a monotonic counter whenever SSE or app resume invalidates calendar data, even if no calendar query exists yet. */
export function bumpCalendarGeneration() {
  return ++calendarGeneration;
}

/**
 * Fetches a wide calendar range once and seeds individual week/widget slices ONLY when no newer
 * calendar edit, SSE invalidation, or targeted week fetch landed while the wide read was in flight.
 * Stamps seeded slices with `startedAt` (when the read began) so any subsequent write wins.
 */
export async function seedCalendarSlicesIfFresh(
  qc: QueryClient,
  targets: readonly CalendarSliceTarget[],
  fetchWide: () => Promise<{ events: CalEvent[] }>,
  isStillValid: () => boolean = () => true,
  now: () => number = Date.now,
): Promise<{ events: CalEvent[]; seeded: number; aborted: boolean }> {
  const startedAt = now();
  const startGen = calendarGeneration;
  const prev = targets.map(({ key }) => {
    const s = qc.getQueryState(key);
    return {
      updateCount: s?.dataUpdateCount ?? 0,
      isInvalidated: Boolean(s?.isInvalidated),
    };
  });

  let calendarChangedInFlight = false;
  const unsub = qc.getQueryCache().subscribe((event) => {
    const qk = event.query.queryKey;
    if (!Array.isArray(qk) || qk[0] !== "calendar") return;
    const isEvents = qk.length === 1 || qk[1] === "events";
    if (event.type === "updated") {
      const act = event.action.type;
      if (act === "invalidate" || (isEvents && (act === "success" || act === "setState"))) {
        calendarChangedInFlight = true;
      }
    } else if (event.type === "removed" && isEvents) {
      calendarChangedInFlight = true;
    }
  });

  let res: { events: CalEvent[] };
  try {
    res = await fetchWide();
  } finally {
    unsub();
  }

  if (!isStillValid() || calendarChangedInFlight || calendarGeneration !== startGen) {
    return { events: res.events, seeded: 0, aborted: true };
  }

  let seeded = 0;
  for (let i = 0; i < targets.length; i++) {
    const { key, from, to } = targets[i];
    const s = qc.getQueryState(key);
    if (s?.fetchStatus === "fetching") continue;
    if ((s?.dataUpdateCount ?? 0) !== prev[i].updateCount) continue;
    if ((s?.dataUpdatedAt ?? 0) >= startedAt) continue;
    if (s?.isInvalidated && !prev[i].isInvalidated) continue;
    qc.setQueryData(key, { events: sliceEventsForRange(res.events, from, to) }, { updatedAt: startedAt });
    seeded++;
  }
  return { events: res.events, seeded, aborted: false };
}

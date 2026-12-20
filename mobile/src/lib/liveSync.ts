import { addDays, DAY, startOfWeek } from "./calendar";
import type { CalEvent, TernEvent } from "./types";

/**
 * Pure coordination helpers for live SSE sync, self-echo suppression, and background cache warm-up.
 * Kept free of React Native so unit tests exercise the exact logic.
 */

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

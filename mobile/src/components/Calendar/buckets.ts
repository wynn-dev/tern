import { addDays, DAY, daySpan, startOfDay } from "@/lib/calendar";
import type { CalEvent } from "@/lib/types";

/**
 * Single-pass event bucketing and slicing helpers for DayGrid, Agenda, and weekly range caching.
 * Replaces repeated O(days × events) full-window scans with O(days + events) passes while keeping
 * exact timezone, DST, multi-day, and all-day semantics identical to lib/calendar.ts and server eventsBetween.
 */

/** Exact server `eventsBetween` overlap predicate for slicing a multi-week response into a single week [w, wEnd). */
export function sliceWeekEvents(events: readonly CalEvent[], w: number, wEnd: number): CalEvent[] {
  const out: CalEvent[] = [];
  const adLo = w - DAY;
  const adHi = wEnd + DAY;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.all_day ? e.start < adHi && e.end > adLo : e.start < wEnd && e.end > w) {
      out.push(e);
    }
  }
  return out;
}

const MAX_COALESCE_GAP = 14 * DAY;
const MAX_COALESCE_SPAN = 365 * DAY;

/**
 * Coalesces per-week event fetches queued in the same microtask into minimal range requests
 * (e.g. 1 HTTP request for 4–6 grid weeks or 14 GoTo weeks instead of 1 per week) and slices
 * each response back into per-week results using the exact server overlap semantics.
 */
export function createWeekBatcher(fetchRange: (from: number, to: number) => Promise<{ events: CalEvent[] }>) {
  type Req = { w: number; wEnd: number; resolve: (v: { events: CalEvent[] }) => void; reject: (e: unknown) => void };
  let pending: Req[] = [];
  let scheduled = false;

  const flush = () => {
    scheduled = false;
    const batch = pending;
    pending = [];
    if (!batch.length) return;
    batch.sort((a, b) => a.w - b.w || a.wEnd - b.wEnd);

    const groups: { from: number; to: number; items: Req[] }[] = [];
    for (const item of batch) {
      const last = groups[groups.length - 1];
      if (last && item.w - last.to <= MAX_COALESCE_GAP && Math.max(last.to, item.wEnd) - last.from <= MAX_COALESCE_SPAN) {
        last.to = Math.max(last.to, item.wEnd);
        last.items.push(item);
      } else {
        groups.push({ from: item.w, to: item.wEnd, items: [item] });
      }
    }

    for (const g of groups) {
      fetchRange(g.from, g.to).then(
        (res) => {
          const all = res.events ?? [];
          for (const item of g.items) {
            if (g.items.length === 1 && item.w === g.from && item.wEnd === g.to) {
              item.resolve(res);
            } else {
              item.resolve({ events: sliceWeekEvents(all, item.w, item.wEnd) });
            }
          }
        },
        (err) => {
          for (const item of g.items) item.reject(err);
        },
      );
    }
  };

  return (w: number, wEnd: number): Promise<{ events: CalEvent[] }> =>
    new Promise((resolve, reject) => {
      pending.push({ w, wEnd, resolve, reject });
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(flush);
      }
    });
}

/**
 * Groups events for the visible day strip [from, to) in one O(events) pass:
 * - `byDay`: Map from local midnight timestamp -> timed events overlapping that day.
 * - `allDay`: all-day events overlapping [from, to).
 */
export function bucketWindowEvents(events: readonly CalEvent[], from: number, to: number): { byDay: Map<number, CalEvent[]>; allDay: CalEvent[] } {
  const byDay = new Map<number, CalEvent[]>();
  const allDay: CalEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.all_day) {
      const [s, t] = daySpan(e);
      if (t > from && s < to) allDay.push(e);
      continue;
    }
    if (e.start >= to || e.end <= from) continue;
    const first = Math.max(startOfDay(e.start), from);
    const lastEnd = Math.min(e.end, to);
    for (let d = first; d < lastEnd; d = addDays(d, 1)) {
      let list = byDay.get(d);
      if (!list) {
        list = [];
        byDay.set(d, list);
      }
      list.push(e);
    }
  }
  return { byDay, allDay };
}

/** Fast pointer equality check for two event lists (used to preserve per-day DayLayout across week loads). */
export function sameEventList(a: readonly CalEvent[] | undefined, b: readonly CalEvent[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

type KeyedEvent = { e: CalEvent; spanStart: number };
const byKeyedTime = (a: KeyedEvent, b: KeyedEvent) =>
  a.spanStart - b.spanStart || b.e.all_day - a.e.all_day || a.e.start - b.e.start || a.e.end - b.e.end || a.e.summary.localeCompare(b.e.summary);

/**
 * Single-pass O(days + events) Agenda section builder, matching lib/calendar.ts `agendaDays` output verbatim
 * (each day in [from, to) with events, plus `today` even when empty, sorted by `byTime`).
 */
export function buildAgendaSections(from: number, to: number, events: readonly CalEvent[], today: number): { day: number; data: (CalEvent | null)[] }[] {
  const buckets = new Map<number, KeyedEvent[]>();
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const [s, t] = daySpan(e);
    if (t <= from || s >= to) continue;
    const keyed: KeyedEvent = { e, spanStart: s };
    for (let d = Math.max(s, from); d < Math.min(t, to); d = addDays(d, 1)) {
      let list = buckets.get(d);
      if (!list) {
        list = [];
        buckets.set(d, list);
      }
      list.push(keyed);
    }
  }
  const sections: { day: number; data: (CalEvent | null)[] }[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) {
    const list = buckets.get(d);
    if (list && list.length) {
      if (list.length > 1) list.sort(byKeyedTime);
      sections.push({ day: d, data: list.map((x) => x.e) });
    } else if (d === today) {
      sections.push({ day: d, data: [null] });
    }
  }
  return sections;
}

export type RenderRange = { lo: number; hi: number };

/**
 * Synchronously bounds the currently mounted day slice `[cur.lo, cur.hi)` inside the target `stripWindow` `[lo, hi)`,
 * always guaranteeing the visible days + 1 neighbor each side `[first - 1, first + columns + 1)` are mounted on frame 1
 * while leaving newly added far off-screen buffer columns to mount incrementally via `stepRenderRange`.
 */
export function clampRenderRange(cur: RenderRange | null, lo: number, hi: number, first: number, columns: number): RenderRange {
  const coreLo = Math.max(lo, first - 1);
  const coreHi = Math.min(hi, first + columns + 1);
  if (!cur || cur.hi <= lo || cur.lo >= hi) {
    return { lo: coreLo, hi: coreHi };
  }
  const rLo = Math.min(Math.max(lo, cur.lo), coreLo);
  const rHi = Math.max(Math.min(hi, cur.hi), coreHi);
  return rLo === cur.lo && rHi === cur.hi ? cur : { lo: rLo, hi: rHi };
}

/**
 * Expands the mounted day slice outward by at most `step` total columns toward `[lo, hi)`,
 * preferring the side with more remaining unmounted buffer (ties favor forward/right), so
 * incremental expansion mounts a single column per frame instead of 2–6 columns at once.
 */
export function stepRenderRange(cur: RenderRange, lo: number, hi: number, step: number): RenderRange {
  let nextLo = cur.lo;
  let nextHi = cur.hi;
  let left = Math.max(1, step);
  while (left > 0) {
    const remRight = Math.max(0, hi - nextHi);
    const remLeft = Math.max(0, nextLo - lo);
    if (remRight === 0 && remLeft === 0) break;
    if (remRight >= remLeft) nextHi++;
    else nextLo--;
    left--;
  }
  return nextLo === cur.lo && nextHi === cur.hi ? cur : { lo: nextLo, hi: nextHi };
}

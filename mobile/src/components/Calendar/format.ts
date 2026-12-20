import { addDays, daySpan, sameDay } from "@/lib/calendar";
import { EVENT_STEPS, type EventStep } from "@/lib/a11y";
import type { CalEvent } from "@/lib/types";

/**
 * Cached date/time formatters and static accessibility step arrays for Calendar's hot render paths.
 * Avoids constructing hundreds of ICU Intl.DateTimeFormat instances per DayGrid/Agenda render while
 * matching lib/calendar.ts output verbatim and resetting automatically when returning to foreground
 * (in case the user changed locale, time zone, or 12h/24h clock settings).
 */

type DayKind = "long" | "short" | "narrow" | "weekdayLong" | "weekdayShort" | "dayMonth" | "shortDayMonth";

const DAY_OPTS: Record<DayKind, Intl.DateTimeFormatOptions> = {
  long: { weekday: "long", day: "numeric", month: "long" },
  short: { weekday: "short", day: "numeric", month: "short" },
  narrow: { weekday: "narrow" },
  weekdayLong: { weekday: "long" },
  weekdayShort: { weekday: "short" },
  dayMonth: { day: "numeric", month: "long" },
  shortDayMonth: { month: "short", year: "numeric" },
};

let timeFmt: Intl.DateTimeFormat | null = null;
let monthYearFmt: Intl.DateTimeFormat | null = null;
let monthShortFmt: Intl.DateTimeFormat | null = null;
let monthShortYearFmt: Intl.DateTimeFormat | null = null;
const dayFmts = new Map<DayKind, Intl.DateTimeFormat>();

// Clock times keyed by local minute-of-day (0..1439); tiny bounded cache.
const timeCache = new Map<number, string>();
// Day labels keyed by DayKind -> numeric local calendar day (year*512 + month*32 + date),
// so events at any clock time on the same day share a single cached string with zero string-key allocation.
const dayCaches = new Map<DayKind, Map<number, string>>();
let hourLabelsCache: readonly string[] | null = null;

export function resetFormatCaches() {
  timeFmt = null;
  monthYearFmt = null;
  monthShortFmt = null;
  monthShortYearFmt = null;
  dayFmts.clear();
  timeCache.clear();
  dayCaches.clear();
  hourLabelsCache = null;
}

function getTimeFmt() {
  return (timeFmt ??= new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }));
}

function getDayFmt(kind: DayKind) {
  let fmt = dayFmts.get(kind);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(undefined, DAY_OPTS[kind]);
    dayFmts.set(kind, fmt);
  }
  return fmt;
}

function getDayCache(kind: DayKind) {
  let c = dayCaches.get(kind);
  if (!c) {
    c = new Map<number, string>();
    dayCaches.set(kind, c);
  }
  return c;
}

/** Local clock time ("9:30 AM" or "09:30"), O(1) cached by local minute-of-day. */
export function fastTime(ms: number): string {
  const d = new Date(ms);
  const k = d.getHours() * 60 + d.getMinutes();
  let s = timeCache.get(k);
  if (s === undefined) {
    s = getTimeFmt().format(d);
    timeCache.set(k, s);
  }
  return s;
}

/** Cached local day formatting matching lib/calendar.ts `dayLabel` / `longDay`. */
export function fastDayLabel(ms: number, kind: DayKind = "short"): string {
  const d = new Date(ms);
  const k = d.getFullYear() * 512 + d.getMonth() * 32 + d.getDate();
  const cache = getDayCache(kind);
  let s = cache.get(k);
  if (s === undefined) {
    if (cache.size > 512) cache.clear();
    s = getDayFmt(kind).format(d);
    cache.set(k, s);
  }
  return s;
}

export const fastLongDay = (ms: number) => fastDayLabel(ms, "long");

/** Precomputed 24-entry gutter hour labels ("1 AM" / "01:00"), matching lib/calendar.ts `hourLabel`. */
export function fastHourLabels(): readonly string[] {
  if (hourLabelsCache) return hourLabelsCache;
  const fullFmt = getTimeFmt();
  const hourOnlyFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric" });
  const labels: string[] = [];
  for (let h = 0; h < 24; h++) {
    const at = new Date(2000, 0, 1, h);
    const full = fullFmt.format(at);
    labels.push(/[^\d\s:.\u200e\u200f]/.test(full) ? hourOnlyFmt.format(at) : full);
  }
  hourLabelsCache = labels;
  return labels;
}

/** Matches lib/calendar.ts `stripStatus(first, columns)` using cached day labels. */
export const fastStripStatus = (first: number, columns: number) =>
  columns > 1 ? `${fastLongDay(first)} to ${fastLongDay(addDays(first, columns - 1))}` : fastLongDay(first);

/** Matches lib/calendar.ts `whenText(e, withDay)` using cached time & day formatters. */
export function fastWhenText(e: Pick<CalEvent, "all_day" | "start_date" | "end_date" | "start" | "end">, withDay = false): string {
  if (e.all_day) {
    const [a, b] = daySpan(e);
    const last = addDays(b, -1);
    if (a >= last) return withDay ? `${fastLongDay(a)} · All day` : "All day";
    return `${fastDayLabel(a, "short")} – ${fastDayLabel(last, "short")}`;
  }
  const span = sameDay(e.start, e.end - 1)
    ? `${fastTime(e.start)} – ${fastTime(e.end)}`
    : `${fastTime(e.start)} – ${fastDayLabel(e.end, "short")} ${fastTime(e.end)}`;
  return withDay ? `${fastLongDay(e.start)} · ${span}` : span;
}

/** Matches app/calendar.tsx `monthTitle(first, last)` using cached Intl.DateTimeFormat instances. */
export function fastMonthTitle(first: number, last: number): string {
  const a = new Date(first);
  const b = new Date(last);
  if (a.getMonth() === b.getMonth()) {
    monthYearFmt ??= new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
    return monthYearFmt.format(a);
  }
  monthShortFmt ??= new Intl.DateTimeFormat(undefined, { month: "short" });
  monthShortYearFmt ??= new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" });
  return `${monthShortFmt.format(a)} – ${monthShortYearFmt.format(b)}`;
}

// Static frozen step lists matching lib/a11y.ts `eventSteps` without per-render allocations.
type StepAction = { name: EventStep; label: string };
const STEPS_ALL_DAY: StepAction[] = EVENT_STEPS.filter((s) => s.kind === "move" && s.days).map(({ name, label }) => ({ name, label }));
const STEPS_SHORT: StepAction[] = EVENT_STEPS.filter((s) => s.name !== "shorter").map(({ name, label }) => ({ name, label }));
const STEPS_FULL: StepAction[] = EVENT_STEPS.map(({ name, label }) => ({ name, label }));
const EMPTY_STEPS: StepAction[] = [];

export function cachedEventSteps(span: { start: number; end: number; all_day?: number | boolean | null }, allowed: boolean): StepAction[] {
  if (!allowed) return EMPTY_STEPS;
  if (span.all_day) return STEPS_ALL_DAY;
  return span.end - span.start <= 15 * 60_000 ? STEPS_SHORT : STEPS_FULL;
}

const opaqueTintCache = new Map<string, string>();

/**
 * Pre-blends `tint(hex, alpha)` over iOS systemBackground (#ffffff light / #000000 dark)
 * so EventChip can paint an opaque backgroundColor directly on its container instead of
 * mounting a second full-size alpha-blended child view per chip.
 */
export function opaqueTint(hex: string, alpha: number, dark: boolean): string {
  const key = `${hex}|${alpha}|${dark ? 1 : 0}`;
  let hit = opaqueTintCache.get(key);
  if (hit !== undefined) return hit;
  let h = hex.replace("#", "");
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = Number.parseInt(h.slice(0, 6), 16);
  const r = Number.isFinite(n) ? (n >> 16) & 255 : 142;
  const g = Number.isFinite(n) ? (n >> 8) & 255 : 142;
  const b = Number.isFinite(n) ? n & 255 : 147;
  const bg = dark ? 0 : 255;
  const inv = 1 - alpha;
  hit = `rgb(${Math.round(r * alpha + bg * inv)},${Math.round(g * alpha + bg * inv)},${Math.round(b * alpha + bg * inv)})`;
  if (opaqueTintCache.size > 256) opaqueTintCache.clear();
  opaqueTintCache.set(key, hit);
  return hit;
}

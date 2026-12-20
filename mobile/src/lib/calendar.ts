import { create } from "zustand";
import { isAddress, parseAddress } from "./compose";
import type { Account, Attendee, CalEvent, Calendar, EventEdit, Invite, NewEvent, Person, Response } from "./types";

/**
 * The calendar's logic, without React Native: local days, where events sit on a busy day, quick add's event and the
 * words the screens use. The web app's src/web/lib/calendar.ts is the model; the phone lays out a busy day its own way
 * (`layoutDay`), so every event stays readable and big enough to tap.
 */

// ---------- local days ----------

export const DAY = 86400_000;
export const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
export const addDays = (ms: number, n: number) => {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
};
/** Weeks start on Monday, as on the web. */
export const startOfWeek = (ms: number) => {
  const d = new Date(startOfDay(ms));
  return addDays(d.getTime(), -((d.getDay() + 6) % 7));
};
export const sameDay = (a: number, b: number) => startOfDay(a) === startOfDay(b);
/** How far into its day a moment is, in hours by the clock (on a day the clocks change, 10:00 is still 10 down). */
export const clockHours = (ms: number, day: number) => {
  if (ms <= day) return 0;
  if (ms >= addDays(day, 1)) return 24;
  const d = new Date(ms);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
};
/** The moment a day's clock shows so many minutes past midnight. */
export const atClock = (day: number, minutes: number) => new Date(day).setHours(0, minutes, 0, 0);
/** A local day as YYYY-MM-DD, the form all-day events' dates take. */
export const isoDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const fromIsoDay = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
};

// ---------- the grid: how many days, how tall an hour ----------

/** How many days the grid shows side by side: picked from the view menu, or by pinching sideways on the grid. */
export const COLUMN_CHOICES = [1, 2, 3, 4, 5, 7] as const;
export type Posture = "compact" | "regular";
/** Folded, three days (one leaves most of the screen to a single day); unfolded, five. Each posture keeps its own. */
export const DEFAULT_COLUMNS: Record<Posture, number> = { compact: 3, regular: 5 };
export const DEFAULT_HOUR = 52;
export const HOUR_MIN = 32;
export const HOUR_MAX = 128;

/** The choice nearest a count a pinch reached, by ratio: 6 days are nearer 7 than 5 are, as widths go. */
export function nearestColumns(n: number) {
  let best: number = COLUMN_CHOICES[0];
  for (const c of COLUMN_CHOICES) if (Math.abs(Math.log(c / n)) < Math.abs(Math.log(best / n))) best = c;
  return best;
}

/** The columns a sideways pinch shows: spread (scale > 1) and each day widens, so fewer fit. */
export const pinchedColumns = (from: number, scale: number) => nearestColumns(from / Math.max(0.05, scale));

/** An hour's height after an up-and-down pinch, in steps of 4 points, so a pinch redraws the grid only as it steps. */
export const pinchedHour = (from: number, scale: number) => Math.min(HOUR_MAX, Math.max(HOUR_MIN, Math.round((from * scale) / 4) * 4));

/** How far down the hours scroll: to where the last hour's foot (and the room under it) meets the view's bottom. */
export const hoursScrollMax = (hour: number, bottomInset: number, viewHeight: number) => Math.max(0, 24 * hour + 24 + bottomInset - viewHeight);

/**
 * Where the hours scroll as an up-and-down pinch changes an hour's height from `from.hour` to `hour`: the time under the
 * fingers (`focal` down the view, with the hours scrolled to `from.y`) stays under them, within the day's top and `max`.
 */
export function pinchedScrollY(from: { y: number; focal: number; hour: number }, hour: number, max: number) {
  const t = (from.y + from.focal) / from.hour;
  return Math.min(max, Math.max(0, t * hour - from.focal));
}

/**
 * The first day after a sideways pinch reached `columns`, so the day under the fingers stays under them: `at` is where
 * the fingers were on the strip of days when the pinch began (in days from `origin`, 2.5 is halfway across its third
 * day) and `x` how far that is from the grid's left edge, in points; `width` is the days' width. A week starts on the
 * Monday of the day under the fingers, as the Days Shown menu's does.
 */
export function pinchedFirst(origin: number, at: number, x: number, width: number, columns: number) {
  const under = Math.floor(at);
  if (columns === 7) return startOfWeek(addDays(origin, under));
  const colW = width / columns;
  // where the strip would start to keep that point still, to a whole day, and never past the day under the fingers
  const first = Math.min(under, Math.max(under - columns + 1, Math.round(at - x / colW)));
  return addDays(origin, first);
}

/** A day's place on the grid's long strip of days, counted from its first. Whole days, whatever the clocks did. */
export const dayIndex = (first: number, day: number) => Math.round((startOfDay(day) - first) / DAY);

/**
 * Where the grid starts after a jump to a day (Today, a day tapped, an event added): put where it was when the day is
 * already on screen, else the day first, or its Monday when the grid shows a week.
 */
export function firstShown(day: number, anchor: number, columns: number) {
  const d = startOfDay(day);
  if (d >= anchor && dayIndex(anchor, d) < columns) return anchor;
  return columns === 7 ? startOfWeek(d) : d;
}

// ---------- the grid: dragging events ----------

/** Drags snap to quarter hours, with a tick each step. */
export const SNAP_MINUTES = 15;
const SNAP = SNAP_MINUTES * 60_000;
/** move: the event, across days too; start or end: one edge; create: a new event from an empty slot, an hour long to start with. */
export type DragKind = "move" | "start" | "end" | "create";

/** Times a drag sets, from where it started and how far it went (in days sideways, minutes down), to quarter hours. */
export function dragged(kind: DragKind, span: { start: number; end: number }, days: number, minutes: number) {
  const by = Math.round(minutes / SNAP_MINUTES) * SNAP;
  if (kind === "move") {
    const start = addDays(span.start, days) + by;
    return { start, end: start + (span.end - span.start) };
  }
  if (kind === "start") return { start: Math.min(span.end - SNAP, span.start + by), end: span.end };
  return { start: span.start, end: Math.max(span.start + SNAP, span.end + by) };
}

/**
 * How fast a drag held near an edge scrolls the grid on, in points a frame: none outside `zone` of either edge, then
 * faster the nearer the edge (or past it), up to `max`. Negative: towards `lo`.
 */
export function edgeSpeed(at: number, lo: number, hi: number, zone = 44, max = 14) {
  if (hi - lo < zone * 3) return 0;
  const into = at < lo + zone ? lo + zone - at : at > hi - zone ? -(at - (hi - zone)) : 0;
  if (!into) return 0;
  const v = Math.min(max, Math.max(1, (Math.abs(into) / zone) ** 2 * max));
  return into > 0 ? -v : v;
}

/** The quarter hour a point on a day's column is in. */
export const slotAt = (day: number, y: number, hour: number) => atClock(day, Math.min(24 * 60 - SNAP_MINUTES, Math.max(0, Math.floor((y / hour) * 4) * SNAP_MINUTES)));

/** Which chip a press on a day's column is on, and on which part: its top or bottom edge resizes, the rest moves it. */
export function chipAt<T extends { top: number; height: number; x: number; w: number }>(placed: T[], x: number, y: number, width: number): { p: T; kind: DragKind } | null {
  // the last drawn is on top
  for (let i = placed.length - 1; i >= 0; i--) {
    const p = placed[i];
    if (y < p.top || y > p.top + p.height || x < p.x * width || x > (p.x + p.w) * width) continue;
    const edge = Math.min(12, p.height / 4);
    return { p, kind: p.height >= 30 && y - p.top < edge ? "start" : p.height >= 30 && p.top + p.height - y < edge ? "end" : "move" };
  }
  return null;
}

/** A finger's height: what a short event's chip answers to above and below it, while it looks no taller. */
export const HIT_TARGET = 44;
/** How far past its top and bottom a chip of this height answers a tap, to make it a finger's height. */
export const chipSlop = (height: number) => Math.max(0, Math.ceil((HIT_TARGET - height) / 2));

/**
 * Each of a day's chips' tap slop above and below (see chipSlop), as far as it can go without taking taps from the
 * chip over or under it: back-to-back half hours share the gap between them, so a tap on the foot of the first
 * still opens the first. `boxes` are a day's placed events and "+N"s, in points; each chip draws 1 pt inside its box.
 */
export function tapSlops(boxes: { top: number; height: number; x: number; w: number }[]): { top: number; bottom: number }[] {
  const across = (a: { x: number; w: number }, b: { x: number; w: number }) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6;
  return boxes.map((b) => {
    let top = chipSlop(b.height - 2);
    let bottom = top;
    for (const o of boxes) {
      if (o === b || !across(o, b)) continue;
      // half the free space between the two chips each, the 1 pt each draws inside its box counted
      if (o.top + o.height <= b.top) top = Math.min(top, Math.floor((b.top - (o.top + o.height) + 2) / 2));
      else if (b.top + b.height <= o.top) bottom = Math.min(bottom, Math.floor((o.top - (b.top + b.height) + 2) / 2));
    }
    return { top, bottom };
  });
}

/**
 * How far a timed event's text moves down its chip, so it stays on screen while its start is scrolled above the
 * view, as Calendar's does: to the top of the view (`scrolled`, in the hours' points), and never past the chip's
 * foot (`content`: the text's own height).
 */
export function stickyShift(scrolled: number, top: number, height: number, content: number) {
  "worklet";
  return Math.max(0, Math.min(scrolled - top, height - content));
}

/**
 * The hour VoiceOver's double-tap on an empty day starts a new event at: the first whole hour on screen, as the hours
 * are scrolled (where a sighted tap would most likely land), and no later than 11 PM.
 */
export const focusHour = (scrolled: number, hour: number) => Math.min(23, Math.max(0, Math.ceil(scrolled / hour - 0.05)));

/** A day's index in the grid's strip, and whether it's among the days on screen (VoiceOver reads only those). */
export const onScreen = (index: number, first: number, columns: number) => index >= first && index < first + columns;

/**
 * A new all-day event pressed out on the all-day row (or a day's name): the day pressed, and as many days on or back as
 * the finger went, either way. `end` is the day after the last, as an all-day event's end is.
 */
export function allDaySpan(day: number, days: number) {
  const a = Math.min(day, addDays(day, days)), b = Math.max(day, addDays(day, days));
  return { start: a, end: addDays(b, 1) };
}

// ---------- a title in a narrow chip ----------

/** About how wide a glyph of SF's semibold text is, in ems: close enough to tell whether a word fits a chip. */
// SF's semibold widths, a little generous: an estimate a little wide costs a slightly smaller title, one a little
// narrow a word broken across lines
const glyphEm = (ch: string) => (/[iljI.,:;'!|() ]/.test(ch) ? 0.32 : /[ftr]/.test(ch) ? 0.4 : /[mwMW@]/.test(ch) ? 0.9 : /[A-Z0-9&]/.test(ch) ? 0.72 : 0.59);
export const textWidth = (s: string, size: number) => [...s].reduce((w, ch) => w + glyphEm(ch) * size, 0);

/**
 * How a title fits a chip `room` points wide, in up to `max` lines: at its own size when its longest word fits a line;
 * else as whole words a line at a time, each line cut short with an ellipsis where it has to be, rather than words
 * broken letter by letter down the chip ("Boul/deri/ng"), a little smaller (down to 80%) when that's enough for the
 * longest word to fit whole, so "Busy" reads whole rather than "Bus" over "y". `lines`: those lines, when it's that.
 * Lines laid out here, not by the text's own wrapping: an estimate a hair narrow then costs an ellipsis, not a word.
 */
export function titleFit(title: string, room: number, size: number, scale = 1, max = 99): { size: number; lines?: string[] } {
  const words = title.split(/\s+/).filter(Boolean);
  const longest = Math.max(0, ...words.map((w) => textWidth(w, size * scale)));
  if (longest <= room) return { size };
  const shrunk = Math.floor(size * (room / longest) * 2) / 2;
  const small = shrunk >= size * 0.8 ? shrunk : Math.round(size * 0.8 * 2) / 2;
  // greedy, a word at a time; the last line takes what's left, to be cut at its end
  const lines: string[] = [];
  for (const w of words) {
    const last = lines.at(-1);
    if (last !== undefined && (lines.length >= max || textWidth(`${last} ${w}`, small * scale) <= room)) lines[lines.length - 1] = `${last} ${w}`;
    else lines.push(w);
  }
  return { size: small, lines };
}

/** Whether a line of text fits `room` points whole (lib/calendar.ts textWidth): a chip's time that wouldn't is left out. */
export const fitsLine = (s: string, room: number, size: number, scale = 1) => textWidth(s, size * scale) <= room;

// ---------- going to a date ----------

/** A month as the picker draws it: whole weeks, Monday first, from the week of the 1st to the week of the last day. */
export function monthWeeks(month: number): number[][] {
  const first = new Date(month);
  const m1 = new Date(first.getFullYear(), first.getMonth(), 1).getTime();
  const next = new Date(first.getFullYear(), first.getMonth() + 1, 1).getTime();
  const weeks: number[][] = [];
  for (let w = startOfWeek(m1); w < next; w = addDays(w, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(w, i)));
  return weeks;
}
/**
 * Where the go-to picker's band behind the days on screen is rounded on one day of a week: where the days start and
 * end, and at the week's own edges too, so a range across two weeks doesn't run flat into the sheet's sides.
 */
export function bandEnds(week: number[], i: number, shown: (day: number) => boolean) {
  return { start: i === 0 || !shown(addDays(week[i], -1)), end: i === week.length - 1 || !shown(addDays(week[i], 1)) };
}
/** The 1st of the month so many months on (or back). */
export const addMonths = (ms: number, n: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime();
};
/** The days from `from` to `to` (not `to`) that have something on: a dot under each, in the week strip and the picker. */
export function busyDays(events: Pick<CalEvent, "all_day" | "start_date" | "end_date" | "start" | "end">[], from: number, to: number) {
  const s = new Set<number>();
  for (const e of events) {
    const [a, b] = daySpan(e);
    for (let d = Math.max(a, from); d < Math.min(b, to); d = addDays(d, 1)) s.add(d);
  }
  return s;
}
export const sameMonth = (a: number, b: number) => new Date(a).getFullYear() === new Date(b).getFullYear() && new Date(a).getMonth() === new Date(b).getMonth();

/**
 * Whether you can change or delete an event: on a calendar you can write to, and yours to change (no organizer, you,
 * or the calendar itself). A guest's copy belongs to its organizer. The server checks the same (cantChange).
 */
export function canChange(e: Pick<CalEvent, "organizer" | "attendees">, cal: Pick<Calendar, "writable" | "id"> | undefined, email?: string) {
  if (!cal?.writable) return false;
  const org = (e.organizer ?? e.attendees.find((a) => a.organizer))?.email.toLowerCase();
  return !org || org === cal.id.toLowerCase() || (!!email && org === email.toLowerCase());
}

/** A timed event at new times, as the grid shows it until Tern answers. */
export const retimed = (e: CalEvent, start: number, end: number): CalEvent => ({ ...e, start, end });

/** An all-day event so many days on: its dates (and its UTC-midnight start and end with them), as the grid shows it. */
export const shiftedDays = <T extends Pick<CalEvent, "start" | "end" | "start_date" | "end_date">>(e: T, days: number): T =>
  days === 0 ? e : { ...e, start: e.start + days * DAY, end: e.end + days * DAY, start_date: isoDay(addDays(fromIsoDay(e.start_date), days)), end_date: isoDay(addDays(fromIsoDay(e.end_date), days)) };

/** What moving an all-day event by a drag sends (its days, the last inclusive), and the event as it will look. */
export function movedAllDay(e: CalEvent, days: number): { edit: EventEdit; next: CalEvent } {
  const next = shiftedDays(e, days);
  return { next, edit: { allDay: true, startDate: next.start_date, endDate: isoDay(addDays(fromIsoDay(next.end_date), -1)) } };
}

/**
 * What the pill says of a change: where it moved to (its day too, when that changed, or its day alone when it's all
 * day), its new times when it got longer or shorter, and how much of a series it took.
 */
export function changedText(e: CalEvent, next: CalEvent, scope: "one" | "following") {
  const later = scope === "following" ? "This and later " : "";
  if (next.start === e.start && next.end === e.end) return scope === "following" ? "This and later events changed" : "Event changed";
  const resized = next.end - next.start !== e.end - e.start;
  if (next.all_day) {
    const first = dayLabel(fromIsoDay(next.start_date));
    const to = resized ? `${first} – ${dayLabel(addDays(fromIsoDay(next.end_date), -1))}` : first;
    return later ? `${later}${resized ? "changed" : "moved"} to ${to}` : `${resized ? "Changed" : "Moved"} to ${to}`;
  }
  // to another day, the pill names it: "Moved to 17:00" read as the same day
  const from = startOfDay(next.start) === startOfDay(e.start) ? time(next.start) : `${dayLabel(next.start)}, ${time(next.start)}`;
  // a drag of an edge: "Moved to 09:15" read as the whole hour moving
  const to = resized ? `${from} – ${time(next.end)}` : from;
  return later ? `${later}${resized ? "changed" : "moved"} to ${to}` : `${resized ? "Changed" : "Moved"} to ${to}`;
}

/** The weeks (their Mondays, or the locale's first day) the days from..to fall in. Nothing asked (the agenda shows
 * instead, 0 to 0): none, not the week round 1 January 1970. */
export function weeksOf(from: number, to: number) {
  const weeks: number[] = [];
  if (to > from) for (let w = startOfWeek(from); w < to; w = addDays(w, 7)) weeks.push(w);
  return weeks;
}

/** What puts an event's times back as they were: its days when it's all day, else its start and end. */
export const timesOf = (e: CalEvent): EventEdit =>
  e.all_day ? { allDay: true, startDate: e.start_date, endDate: isoDay(addDays(fromIsoDay(e.end_date), -1)) } : { start: e.start, end: e.end };

/**
 * What Undo sends to put back a change: the times as they were, and only the words the change touched. A drag of an
 * untitled event sent its empty title back too, which Tern refuses ("Give the event a title"), so Undo failed.
 */
export function undoEdit(e: CalEvent, edit: EventEdit): EventEdit {
  const back: EventEdit = timesOf(e);
  if (edit.summary !== undefined) back.summary = e.summary;
  if (edit.location !== undefined) back.location = e.location ?? "";
  if (edit.description !== undefined) back.description = e.description ?? "";
  return back;
}

// ---------- words ----------

let timeFmt: Intl.DateTimeFormat | null = null;
let calTz = "";
const dayFmts = new Map<string, Intl.DateTimeFormat>();
const hourCache = new Map<string, string[]>();
const DEFAULT_DAY_OPTS: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" };
const LONG_DAY_OPTS: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" };

const currentCalTz = () =>
  `${typeof process !== "undefined" ? (process.env?.TZ ?? "") : ""}|${new Date(2026, 0, 1).getTimezoneOffset()}|${new Date(2026, 6, 1).getTimezoneOffset()}`;

function ensureCalTz() {
  const tz = currentCalTz();
  if (calTz !== tz) {
    calTz = tz;
    timeFmt = null;
    dayFmts.clear();
    hourCache.clear();
  }
}

/** Drops cached Intl formatters so timezone or locale changes take effect when returning to the app. */
export function resetCalendarFormatters() {
  calTz = "";
  timeFmt = null;
  dayFmts.clear();
  hourCache.clear();
}

function dayFmt(o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  ensureCalTz();
  const key = o === DEFAULT_DAY_OPTS ? "__default__" : o === LONG_DAY_OPTS ? "__long__" : JSON.stringify(o);
  let f = dayFmts.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(undefined, o);
    dayFmts.set(key, f);
  }
  return f;
}

export const time = (ms: number) => {
  ensureCalTz();
  return (timeFmt ??= new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })).format(new Date(ms));
};
export const dayLabel = (ms: number, o: Intl.DateTimeFormatOptions = DEFAULT_DAY_OPTS) => dayFmt(o).format(new Date(ms));
export const longDay = (ms: number) => dayLabel(ms, LONG_DAY_OPTS);
/**
 * What VoiceOver says the day strip shows as it scrolls, in place of UIKit's page count ("page 245 of 487"): the day
 * on screen, or the first and last of them.
 */
export const stripStatus = (first: number, columns: number) => (columns > 1 ? `${longDay(first)} to ${longDay(addDays(first, columns - 1))}` : longDay(first));
/** An hour of the grid's gutter, as the clock reads: "9 AM", "09:00". */
/** "4 PM" on a 12-hour clock; "16:00" on a 24-hour one, as Calendar writes it (not a bare "16"). */
export const hourLabel = (h: number, locale?: string) => {
  ensureCalTz();
  if (h >= 0 && h < 24 && Number.isInteger(h)) {
    const k = locale ?? "";
    let labels = hourCache.get(k);
    if (!labels) {
      const fullFmt = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
      const shortFmt = new Intl.DateTimeFormat(locale, { hour: "numeric" });
      labels = Array.from({ length: 24 }, (_, hour) => {
        const at = new Date(2000, 0, 1, hour);
        const full = fullFmt.format(at);
        return /[^\d\s:.\u200e\u200f]/.test(full) ? shortFmt.format(at) : full;
      });
      hourCache.set(k, labels);
    }
    return labels[h]!;
  }
  const at = new Date(2000, 0, 1, h);
  const full = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  // anything past digits and separators is a day period ("PM", "μ.μ."): the hour alone reads better there
  return /[^\d\s:.\u200e\u200f]/.test(full) ? at.toLocaleTimeString(locale, { hour: "numeric" }) : full;
};

/** Where an event sits in local days: the first, and the one after the last. */
export function daySpan(e: Pick<CalEvent, "all_day" | "start_date" | "end_date" | "start" | "end">): [number, number] {
  if (e.all_day) return [fromIsoDay(e.start_date), fromIsoDay(e.end_date)];
  // ending at midnight doesn't touch the next day
  return [startOfDay(e.start), addDays(startOfDay(Math.max(e.start, e.end - 1)), 1)];
}
/** The day an event starts on, by its date when it's all day (its start is UTC midnight, the day before west of UTC). */
export const dayOf = (e: Pick<CalEvent, "all_day" | "start_date" | "end_date" | "start" | "end">) => daySpan(e)[0];
export const onDay = (e: CalEvent, day: number) => {
  const [s, t] = daySpan(e);
  return s <= day && t > day;
};

/** When, in words: "10:00 – 11:00", "All day", "Thu 4 – Sat 6 Dec"; with the day: "Thursday 4 December · 10:00 – 11:00". */
export function whenText(e: Pick<CalEvent, "all_day" | "start_date" | "end_date" | "start" | "end">, withDay = false) {
  if (e.all_day) {
    const [a, b] = daySpan(e);
    const last = addDays(b, -1);
    if (a >= last) return withDay ? `${longDay(a)} · All day` : "All day";
    return `${dayLabel(a)} – ${dayLabel(last)}`;
  }
  const span = sameDay(e.start, e.end - 1) ? `${time(e.start)} – ${time(e.end)}` : `${time(e.start)} – ${dayLabel(e.end)} ${time(e.end)}`;
  return withDay ? `${longDay(e.start)} · ${span}` : span;
}

/** What to call it: a free/busy calendar sends no title. */
export const title = (e: Pick<CalEvent, "summary" | "status">) => e.summary || (e.status === "cancelled" ? "Cancelled" : "Busy");
export const busyOnly = (e: CalEvent, cal?: Pick<Calendar, "access">) => cal?.access === "freeBusyReader" || (!e.summary && !e.attendees.length && !e.description);

/** Whether you answer this copy: only your primary calendar's (a meeting on a colleague's shared calendar is theirs). */
export const answerable = (e: Pick<CalEvent, "self_response">, cal?: Pick<Calendar, "kind">) => !!e.self_response && cal?.kind === "primary";

export const eventKey = (e: Pick<CalEvent, "account_id" | "calendar_id" | "id">) => `${e.account_id}\u0001${e.calendar_id}\u0001${e.id}`;
export const calendarKey = (c: { account_id: string; id: string }) => `${c.account_id}\u0001${c.id}`;
export const calendarOf = (map: Map<string, Calendar>, e: Pick<CalEvent, "account_id" | "calendar_id">) => map.get(calendarKey({ account_id: e.account_id, id: e.calendar_id }));
export const colorOf = (e: Pick<CalEvent, "color">, cal?: Pick<Calendar, "color">) => e.color || cal?.color || "#8e8e93";

/** A primary calendar is named by its address, which the account already shows: call it by the account's name. */
export const calName = (c: Pick<Calendar, "name" | "kind">, account?: Pick<Account, "email" | "name">) =>
  c.kind === "primary" && account && c.name.toLowerCase() === account.email.toLowerCase() ? account.name || "Calendar" : c.name;

export const KIND_LABEL: Record<Calendar["kind"], string> = {
  primary: "Your calendar", own: "Your calendar", shared: "Shared with you", subscribed: "Subscribed", holiday: "Holidays", birthdays: "Birthdays",
};

/** Why a calendar can't take new events, in words; "" when it can. */
export function viewOnlyReason(c: Pick<Calendar, "access" | "kind">) {
  if (c.access === "owner" || c.access === "writer") return "";
  if (c.kind === "subscribed") return "Subscribed by URL: it can only be changed where it comes from";
  if (c.access === "freeBusyReader") return "Shared as free/busy: you see when they're busy, not what";
  if (c.kind === "holiday" || c.kind === "birthdays") return "Google keeps this one";
  return "Shared with you to see, not to change";
}

export const RESPONSES: { value: Response; label: string }[] = [
  { value: "accepted", label: "Yes" },
  { value: "tentative", label: "Maybe" },
  { value: "declined", label: "No" },
];
export const RESPONSE_WORD: Record<Response, string> = { accepted: "Going", tentative: "Maybe", declined: "Not going", needsAction: "Not answered" };
/** What the pill says once you've answered. */
export const answeredText = (r: Response) => (r === "accepted" ? "You're going" : r === "tentative" ? "You said maybe" : "You said no");

/** A calendar's colour, see-through: the fill behind an event's title. */
export function tint(hex: string, alpha: number) {
  let h = hex.replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const n = Number.parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return `rgba(142,142,147,${alpha})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

// ---------- a day's timed events ----------

export type Placed = {
  e: CalEvent;
  top: number;
  height: number;
  /** The column it starts in and how many it spans, of `cols`. */
  col: number;
  span: number;
  cols: number;
  /** Where it sits across the day's width and how much of it it takes, as fractions of the width. */
  x: number;
  w: number;
};
/** Events that didn't fit beside the others: one tappable "+N" in the last column, over the time they take. */
export type More = { top: number; height: number; col: number; cols: number; x: number; w: number; events: CalEvent[]; /** Every event at that time, the shown ones too. */ all: CalEvent[] };

/**
 * Where a day's timed events sit, in points. Ones that overlap share the width in columns, each widening into the
 * columns to its right that nothing it overlaps is in. A short event still gets `minHeight` (room for its title and a
 * finger), and that height is what counts as overlapping, so back-to-back quarter hours sit side by side instead of on
 * top of each other. A day busier than `maxCols` side by side keeps `maxCols - 1` columns of events, and the rest
 * becomes a "+N" in the last column that lists them all (one left over alone at its time keeps its own place there): nothing gets so narrow it can't be read or tapped.
 */
export function layoutDay(day: number, events: CalEvent[], opts: { hour: number; minHeight?: number; maxCols?: number }): { placed: Placed[]; more: More[] } {
  const { hour, minHeight = 24 } = opts;
  const maxCols = Math.max(1, opts.maxCols ?? 4);
  const end = addDays(day, 1);
  type Seg = { e: CalEvent; top: number; bottom: number; height: number; col: number };
  const segs: Seg[] = events
    .filter((e) => !e.all_day && e.start < end && e.end > day)
    .map((e) => {
      const top = clockHours(Math.max(e.start, day), day) * hour;
      const height = Math.max(clockHours(Math.min(e.end, end), day) * hour - top, minHeight);
      return { e, top, height, bottom: top + height, col: 0 };
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom || a.e.summary.localeCompare(b.e.summary));
  const over = (a: { top: number; bottom: number }, b: { top: number; bottom: number }) => a.top < b.bottom && b.top < a.bottom;

  const placed: Placed[] = [];
  const more: More[] = [];
  const flush = (cluster: Seg[]) => {
    if (!cluster.length) return;
    const used = Math.max(...cluster.map((c) => c.col)) + 1;
    const cols = Math.min(used, maxCols);
    const hidden = used > maxCols ? cluster.filter((c) => c.col >= maxCols - 1) : [];
    const shown = cluster.filter((c) => !hidden.includes(c));
    // a column holding several events gets more of the width than one holding a single long one (a three-hour Busy
    // beside a stack of short meetings), never so little that a column can't show a word
    const count = Array.from({ length: cols }, (_, c) => shown.filter((s) => s.col === c).length + (c === cols - 1 ? hidden.length : 0));
    const weight = count.map((n) => (n > 1 ? 1.5 : 1));
    let frac = weight.map((w) => w / weight.reduce((a, b) => a + b, 0)).map((f) => Math.max(f, 0.75 / cols));
    frac = frac.map((f) => f / frac.reduce((a, b) => a + b, 0));
    const at = (c: number) => frac.slice(0, c).reduce((a, b) => a + b, 0);
    const across = (col: number, span: number) => ({ x: at(col), w: at(col + span) - at(col) });
    const taken = (col: number, s: Seg) => shown.some((o) => o.col === col && over(o, s)) || (col === cols - 1 && hidden.some((o) => over(o, s)));
    for (const s of shown) {
      let span = 1;
      while (s.col + span < cols && !taken(s.col + span, s)) span++;
      placed.push({ e: s.e, top: s.top, height: s.height, col: s.col, span, cols, ...across(s.col, span) });
    }
    // the hidden ones, as runs of time they fill, each a "+N"
    const runs: Seg[][] = [];
    for (const h of [...hidden].sort((a, b) => a.top - b.top)) {
      const run = runs.at(-1);
      if (run && h.top < Math.max(...run.map((r) => r.bottom))) run.push(h);
      else runs.push([h]);
    }
    for (const run of runs) {
      // one event alone at its time fits the last column itself: a "+1" would hide it for nothing
      if (run.length === 1) {
        placed.push({ e: run[0].e, top: run[0].top, height: run[0].height, col: cols - 1, span: 1, cols, ...across(cols - 1, 1) });
        continue;
      }
      const top = Math.min(...run.map((r) => r.top));
      const bottom = Math.max(...run.map((r) => r.bottom));
      const all = cluster.filter((c) => c.top < bottom && top < c.bottom).map((c) => c.e);
      more.push({ top, height: bottom - top, col: cols - 1, cols, ...across(cols - 1, 1), events: run.map((r) => r.e), all });
    }
  };

  let cluster: Seg[] = [];
  let clusterBottom = -Infinity;
  for (const s of segs) {
    if (s.top >= clusterBottom) {
      flush(cluster);
      cluster = [];
    }
    const ends: number[] = [];
    for (const c of cluster) ends[c.col] = Math.max(ends[c.col] ?? -Infinity, c.bottom);
    const free = ends.findIndex((b) => b <= s.top);
    s.col = free < 0 ? ends.length : free;
    cluster.push(s);
    clusterBottom = Math.max(cluster.length === 1 ? -Infinity : clusterBottom, s.bottom);
  }
  flush(cluster);
  return { placed, more };
}

/**
 * All-day (and multi-day) events over some days as bars, packed into as few rows as fit. Past `maxRows`, the last row
 * says "+N" on each day with more, and lists them.
 */
export type AllDayMore = { day: number; index: number; /** How many the "+N" stands for. */ count: number; /** All that day's all-day events. */ events: CalEvent[] };
export function layoutAllDay(days: number[], events: CalEvent[], maxRows = 2) {
  const from = days[0], to = addDays(days[days.length - 1], 1);
  const rows: number[][] = [];
  const all: { e: CalEvent; a: number; b: number; row: number }[] = [];
  const index = (ms: number) => {
    const i = days.findIndex((d) => d >= ms);
    return i < 0 ? days.length : i;
  };
  for (const e of events.filter((e) => e.all_day).sort((x, y) => daySpan(y)[1] - daySpan(y)[0] - (daySpan(x)[1] - daySpan(x)[0]) || x.summary.localeCompare(y.summary))) {
    const [s, t] = daySpan(e);
    if (t <= from || s >= to) continue;
    const a = index(Math.max(s, from)), b = index(Math.min(t, to));
    if (b <= a) continue;
    let row = rows.findIndex((r) => r.every((x) => x < a || x >= b));
    if (row < 0) row = rows.push([]) - 1;
    for (let i = a; i < b; i++) rows[row].push(i);
    all.push({ e, a, b, row });
  }
  if (rows.length <= maxRows) return { bars: all, rows: rows.length, more: [] as AllDayMore[] };
  const bars = all.filter((x) => x.row < maxRows - 1);
  const more = days.flatMap((d, i): AllDayMore[] => {
    const hidden = all.filter((x) => x.row >= maxRows - 1 && x.a <= i && x.b > i);
    return hidden.length ? [{ day: d, events: all.filter((x) => x.a <= i && x.b > i).map((x) => x.e), count: hidden.length, index: i }] : [];
  });
  return { bars, rows: maxRows, more };
}

/** The all-day bar on a day of the layout (by index) in a row, if any: what a long press there lifts. */
export function allDayAt<T extends { a: number; b: number; row: number }>(bars: T[], index: number, row: number): T | null {
  return bars.find((x) => x.row === row && x.a <= index && x.b > index) ?? null;
}

/**
 * How far an all-day bar's title slides along it, so it stays on screen as the days scroll: to the left edge of the
 * days on screen (`scrolled`, in the strip's points), but never so far that less than a day of the bar is left for it.
 */
export function titleShift(scrolled: number, left: number, width: number, day: number) {
  "worklet";
  return Math.min(Math.max(0, width - day), Math.max(0, scrolled - left));
}

/**
 * How many of an all-day layout's rows the days from index a to b (not b) use: the grid lays out the days either side
 * of the screen too, and a bar only there shouldn't leave an empty row over the days you see.
 */
export function rowsShown(l: ReturnType<typeof layoutAllDay>, a: number, b: number) {
  if (l.more.some((m) => m.index >= a && m.index < b)) return l.rows;
  return l.bars.reduce((n, x) => (x.a < b && x.b > a ? Math.max(n, x.row + 1) : n), 0);
}

/** The day the strip rests on at offset x, with days colW wide; null while it's between two. */
export function dayAt(x: number, colW: number) {
  "worklet";
  if (colW <= 0) return null;
  const i = Math.round(x / colW);
  return Math.abs(x - i * colW) < 0.5 ? i : null;
}

/**
 * A finger lets go of the strip at offset x with speed vx: the day it comes to rest on, when nothing will say so later,
 * or null when it glides on to a day (the glide's end settles it then). iOS's target may or may not be snapped to a
 * day yet when the event reads it (the snapping and the event are two delegates called in no set order), so the snap
 * is done here again, the way React Native's snapToInterval does it: from the target, or from where the finger let go
 * when a swipe is a day (no momentum past it), the next day edge the way it was going, the nearest one when it wasn't.
 * A target already on a day edge stays there. A flick that lands back where the strip already is gets no glide, so
 * no glide's end: it settles now.
 */
export function letGoAt(x: number, target: { x: number } | undefined, vx: number, colW: number, noMomentum = false) {
  "worklet";
  if (colW <= 0) return null;
  if (!target) return Math.abs(vx) < 0.01 ? Math.round(x / colW) : null;
  const f = (noMomentum ? x : target.x) / colW;
  const r = Math.round(f);
  // the hair's tolerance is for a target iOS already snapped; where the finger let go, React Native takes as it is
  const i = !noMomentum && Math.abs(f - r) < 1e-3 ? r : vx > 0 ? Math.ceil(f) : vx < 0 ? Math.floor(f) : r;
  return Math.abs(vx) < 0.01 || Math.abs(i * colW - x) < 0.5 ? i : null;
}

/**
 * How far a swipe goes from the day the strip's drawn days are centred on before they're drawn again round where it
 * is: a screenful, three days at least. A swipe draws the screen again that seldom, not at every day it crosses.
 */
export function stripMoves(at: number, centre: number, columns: number) {
  "worklet";
  return Math.abs(at - centre) >= Math.max(columns, 3);
}

/**
 * The days drawn round the day the strip is centred on, as indexes on a strip of `total` days (lo, not hi): the days
 * on screen, and either side as far as a swipe goes before they're drawn again (stripMoves) and a screenful more, so a
 * fling never outruns them into blank days.
 */
export function stripWindow(centre: number, columns: number, total: number) {
  const buf = Math.max(columns, 3) + columns;
  return { lo: Math.max(0, centre - buf), hi: Math.min(total, centre + columns + buf) };
}

/** Events in time order: by day, all-day ones first, then by start. */
export const byTime = (a: CalEvent, b: CalEvent) =>
  daySpan(a)[0] - daySpan(b)[0] || b.all_day - a.all_day || a.start - b.start || a.end - b.end || a.summary.localeCompare(b.summary);

/**
 * What the agenda's time column says for an event on one of its days, as iOS Calendar's list does: its times on a day it
 * starts and ends on, "starts" on the first of several days, "ends" on the last, and "All day" on a day it runs through.
 */
export function agendaWhen(e: Pick<CalEvent, "all_day" | "start_date" | "end_date" | "start" | "end">, day: number): { kind: "allDay" } | { kind: "times"; start: number; end: number } | { kind: "starts" | "ends"; at: number } {
  if (e.all_day) return { kind: "allDay" };
  const startsHere = e.start >= day;
  const endsHere = e.end <= addDays(day, 1);
  if (startsHere && endsHere) return { kind: "times", start: e.start, end: e.end };
  if (startsHere) return { kind: "starts", at: e.start };
  if (endsHere) return { kind: "ends", at: e.end };
  return { kind: "allDay" };
}

/** Where the hour grid scrolls to show a moment: an hour and a half of the day above it, as Calendar opens on now. */
export const scrollYFor = (at: number, hour: number) => Math.max(0, (clockHours(at, startOfDay(at)) - 1.5) * hour);

/** The agenda's days: each day from `from` to `to` that has something on it, and today even when it hasn't. */
export function agendaDays(from: number, to: number, events: CalEvent[], today: number) {
  const out: { day: number; events: CalEvent[] }[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) {
    const on = events.filter((e) => onDay(e, d)).sort(byTime);
    if (on.length || d === today) out.push({ day: d, events: on });
  }
  return out;
}

// ---------- guests ----------

/**
 * Invitees' text cut into entries, as a pasted list is: at a comma, semicolon or new line, and after a closing ">",
 * but not inside quotes or <…>, so `"Smith, Dana" <dana@x.io>` stays one.
 */
function guestPieces(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  let angle = false;
  for (const ch of text) {
    if (ch === '"' && !angle) quoted = !quoted;
    else if (ch === "<" && !quoted) angle = true;
    else if (ch === ">" && !quoted && angle) {
      angle = false;
      out.push(cur + ch);
      cur = "";
      continue;
    } else if (/[,;\n]/.test(ch) && !quoted && !angle) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((p) => p.trim()).filter(Boolean);
}

/**
 * What's typed in Invitees, as guests: each address in it (one typed, a pasted list, "Ana Lee <ana@x.io>") added once,
 * leaving out you and anyone already there. What isn't an address is left in the field to fix, in `wrong` as it was
 * typed: words side by side are one ("Dana Smith" is a name, not two bad addresses).
 */
export function typedGuests(text: string, have: string[], me: string[] = []): { add: DraftGuest[]; rest: string; wrong: string[] } {
  const taken = new Set([...have, ...me].map((x) => x.toLowerCase()));
  const add: DraftGuest[] = [];
  const wrong: string[] = [];
  for (const piece of guestPieces(text)) {
    // a named address is one entry; otherwise addresses can sit side by side with only spaces between
    const words = piece.includes("<") ? [piece] : piece.split(/\s+/);
    let loose: string[] = [];
    const flush = () => {
      if (loose.length) wrong.push(loose.join(" "));
      loose = [];
    };
    for (const w of words) {
      if (!isAddress(w)) {
        loose.push(w);
        continue;
      }
      flush();
      const a = parseAddress(w);
      if (taken.has(a.email)) continue;
      taken.add(a.email);
      add.push({ name: a.name, email: a.email });
    }
    flush();
  }
  return { add, rest: wrong.join(", "), wrong };
}

// ---------- alerts ----------

/** What a timed event's Alert offers, in minutes before, as Calendar does. */
export const TIMED_ALERTS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
/** An all-day event's, in minutes before its midnight: 1 day, 2 days and a week before, at 09:00. */
export const ALL_DAY_ALERTS = [900, 2340, 9540];
/** Calendar's limit, and Google's is 5: a sheet of alerts nobody reads. */
export const MAX_ALERTS = 2;

/** An event's own alerts, as minutes before (soonest last); null: it keeps its calendar's. A notification only: an email reminder isn't an alert. */
export function eventAlerts(r: CalEvent["reminders"]): number[] | null {
  if (!r || r.useDefault) return null;
  return (r.overrides ?? []).filter((o) => o.method === "popup").map((o) => o.minutes).sort((a, b) => b - a);
}

/** The alerts that will go off: its own, or its calendar's. Google's calendar alerts are for events with times, so an all-day one keeping them has none to show. */
export function alertsShown(alerts: number[] | null | undefined, cal: Pick<Calendar, "default_reminders"> | undefined, allDay: boolean): number[] {
  if (alerts) return alerts;
  if (allDay) return [];
  return (cal?.default_reminders ?? []).filter((o) => o.method === "popup").map((o) => o.minutes).sort((a, b) => b - a);
}

/** Google keeps five at most; the phone sets two, but an event made elsewhere can come with all five. */
const NTH = ["", "Second", "Third", "Fourth", "Fifth"];
/** An alert row's name, as Calendar's: "Alert", "Second Alert", and on for a synced event's others. */
export const alertLabel = (i: number) => (i ? `${NTH[i] ?? "Another"} Alert` : "Alert");

/** The reminders Google will have for these alerts: any email reminder it had stays; null: the calendar's own. */
export const remindersFor = (alerts: number[] | null, had?: CalEvent["reminders"]): NonNullable<CalEvent["reminders"]> =>
  alerts === null ? { useDefault: true } : { useDefault: false, overrides: [...(had?.overrides ?? []).filter((o) => o.method !== "popup"), ...alerts.map((minutes) => ({ method: "popup", minutes }))] };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** "15 minutes before", "1 hour before", "At time of event"; all day: "1 day before at 09:00". */
export function alertText(minutes: number, allDay: boolean) {
  if (allDay) {
    const days = Math.ceil(minutes / 1440);
    const at = time(atClock(startOfDay(Date.now()), days * 1440 - minutes));
    const before = days === 0 ? "On the day" : days % 7 === 0 ? `${plural(days / 7, "week")} before` : `${plural(days, "day")} before`;
    return `${before} at ${at}`;
  }
  if (minutes === 0) return "At time of event";
  if (minutes % 10080 === 0) return `${plural(minutes / 10080, "week")} before`;
  if (minutes % 1440 === 0) return `${plural(minutes / 1440, "day")} before`;
  if (minutes % 60 === 0) return `${plural(minutes / 60, "hour")} before`;
  if (minutes > 60) return `${plural(Math.floor(minutes / 60), "hour")} ${plural(minutes % 60, "minute")} before`;
  return `${plural(minutes, "minute")} before`;
}

// ---------- quick add ----------

/** A guest in the sheet: who, and (an event's guest already) their answer. */
export type DraftGuest = Person & { response?: Response };
export type Draft = {
  summary: string; location?: string; description?: string; allDay: boolean; start: number; end: number; /** All-day: the last day, inclusive. */ lastDay: number;
  accountId: string; calendarId: string;
  /** Who's invited, you aside. */
  guests?: DraftGuest[];
  /** Alerts in minutes before; null or absent: the calendar's own. */
  alerts?: number[] | null;
  /** How it repeats (an RRULE), "" for never; absent: a time of a series whose rule Tern doesn't have, left as it is. */
  repeat?: string;
};

/** The next half hour, an hour long, on the day you're looking at (at 9:00 on another day). */
export function nextSlot(day: number, now = Date.now()) {
  const base = sameDay(day, now) ? now : atClock(startOfDay(day), 9 * 60);
  const start = Math.ceil(base / 1800_000) * 1800_000;
  return { start, end: start + 3600_000 };
}

/**
 * What quick add sends: all-day events by their days (the last one inclusive, as the server takes them), the others by
 * their times in this phone's time zone. An end at or before the start is the next day's (23:00 – 00:30).
 */
export function newEvent(d: Draft, timeZone?: string): NewEvent {
  const base = {
    accountId: d.accountId, calendarId: d.calendarId, summary: d.summary.trim(),
    ...(d.location?.trim() && { location: d.location.trim() }), ...(d.description?.trim() && { description: d.description.trim() }),
    ...(d.guests?.length && { guests: d.guests.map(asGuest) }), ...(d.alerts && { alerts: d.alerts }), ...(d.repeat && { repeat: d.repeat }),
  };
  if (d.allDay) {
    const first = isoDay(d.start);
    const last = isoDay(Math.max(d.lastDay, d.start));
    return { ...base, allDay: true, startDate: first, endDate: last, start: startOfDay(d.start), end: addDays(startOfDay(Math.max(d.lastDay, d.start)), 1) };
  }
  let end = d.end;
  while (end <= d.start) end = addDays(end, 1);
  return { ...base, allDay: false, start: d.start, end, ...(timeZone && { timeZone }) };
}

/** Notes Google keeps as HTML (written in Google Calendar's editor): shown, not edited here, or they'd lose their links. */
export const richNotes = (description: string) => /<[a-z][^>]*>/i.test(description);

/** The edit sheet, filled in from an event. */
export function draftOf(e: CalEvent): Draft {
  const [first, after] = daySpan(e);
  return {
    summary: e.summary, location: e.location, description: richNotes(e.description) ? undefined : e.description, allDay: !!e.all_day,
    start: e.all_day ? first : e.start, end: e.all_day ? after : e.end, lastDay: e.all_day ? addDays(after, -1) : startOfDay(e.start),
    accountId: e.account_id, calendarId: e.calendar_id,
    guests: guestsOf(e).map((a) => ({ name: a.name, email: a.email, response: a.response })), alerts: eventAlerts(e.reminders),
    repeat: e.recurring_id ? (e.rrule ?? undefined) : "",
  };
}

/** A guest as sent: the name goes too, so Google shows it until the guest's own account names them. */
const asGuest = (g: DraftGuest) => (g.name ? { email: g.email, name: g.name } : { email: g.email });

/** The guests you invite or take off: everyone but you and the organizer (an event of yours: you). */
export const guestsOf = (e: Pick<CalEvent, "attendees">) => e.attendees.filter((a) => !a.self && !a.organizer);

const sameSet = (a: (string | number)[], b: (string | number)[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * What the edit sheet changed: only what differs is sent (Google tells guests of a change, so nothing unchanged goes),
 * and the event as it will look, to show at once. `edit` is empty when nothing changed.
 */
export function eventEdit(e: CalEvent, d: Draft, timeZone?: string): { edit: EventEdit; next: CalEvent } {
  const n = newEvent(d, timeZone);
  const edit: EventEdit = {};
  if (n.summary !== e.summary) edit.summary = n.summary;
  if ((n.location ?? "") !== e.location) edit.location = n.location ?? "";
  if (d.description !== undefined && (n.description ?? "") !== e.description.trim()) edit.description = n.description ?? "";
  const was = draftOf(e);
  const moved = n.allDay !== !!e.all_day || (n.allDay ? n.startDate !== e.start_date || addDays(fromIsoDay(n.endDate!), 1) !== fromIsoDay(e.end_date) : n.start !== was.start || n.end !== was.end);
  if (moved) Object.assign(edit, n.allDay ? { allDay: true, startDate: n.startDate, endDate: n.endDate } : { allDay: false, start: n.start, end: n.end, ...(timeZone && { timeZone }) });
  const guests = (d.guests ?? []).map((g) => g.email);
  if (!sameSet(guests, was.guests!.map((g) => g.email))) edit.guests = (d.guests ?? []).map(asGuest);
  const alerts = d.alerts ?? null;
  if (alerts === null ? was.alerts !== null : was.alerts === null || !sameSet(alerts, was.alerts!)) edit.alerts = alerts;
  if (d.repeat !== undefined && d.repeat !== was.repeat) edit.repeat = d.repeat;
  // the guests kept stay as they were (answers and notes too), you and the organizer with them; new ones haven't answered
  const attendees = edit.guests
    ? [...e.attendees.filter((a) => a.self || a.organizer || guests.includes(a.email)), ...(d.guests ?? []).filter((g) => !e.attendees.some((a) => a.email === g.email)).map((g): Attendee => ({ name: g.name, email: g.email, response: "needsAction" }))]
    : e.attendees;
  const reminders = edit.alerts !== undefined ? remindersFor(alerts, e.reminders) : e.reminders;
  const next: CalEvent = {
    ...e, summary: n.summary, location: n.location ?? "", description: edit.description ?? e.description, attendees, reminders,
    ...(edit.repeat !== undefined && { rrule: edit.repeat || null }),
    ...(moved && { all_day: n.allDay ? 1 : 0, start: n.start, end: n.end, start_date: n.allDay ? n.startDate! : "", end_date: n.allDay ? isoDay(addDays(fromIsoDay(n.endDate!), 1)) : "" }),
  };
  return { edit, next };
}

/** The calendar quick add starts on: the one picked last, else the primary one, else the first that takes events. */
export function defaultCalendar(cals: Calendar[], lastKey: string | null): Calendar | undefined {
  const writable = cals.filter((c) => c.writable);
  return writable.find((c) => calendarKey(c) === lastKey) ?? writable.find((c) => c.kind === "primary") ?? writable[0];
}

// ---------- answering ----------

/** The events with your answer on every time of the event's series, as the server will have it. */
export function withResponse(events: CalEvent[], event: Pick<CalEvent, "account_id" | "calendar_id" | "id" | "recurring_id">, response: Response, note?: string): CalEvent[] {
  const series = event.recurring_id ?? event.id;
  return events.map((e) =>
    e.account_id === event.account_id && e.calendar_id === event.calendar_id && (e.id === series || e.recurring_id === series)
      ? { ...e, self_response: response, attendees: e.attendees.map((a) => (a.self ? noted({ ...a, response }, note) : a)) }
      : e,
  );
}

/** A guest with the note sent with their answer: a new one, none (""), or (undefined) the one they had. */
export function noted<T extends { comment?: string }>(a: T, note: string | undefined): T {
  if (note === undefined) return a;
  const { comment: _, ...rest } = a;
  return (note.trim() ? { ...rest, comment: note.trim() } : rest) as T;
}

/** Your note on an event, as you sent it with your answer: "" when there's none. */
export const myNote = (e: Pick<CalEvent, "attendees"> | null | undefined) => e?.attendees.find((a) => a.self)?.comment ?? "";

/** What the toast says once a note's gone with an answer. */
export const notedText = (note: string, who?: string) => (note.trim() ? (who ? `Note sent to ${who}` : "Note sent") : "Note removed");

// ---------- what's on screen, kept across folding and unfolding ----------

export type CalMode = "agenda" | "days";
type CalState = {
  /** The first day the grid shows (folded and unfolded alike, so a fold keeps it), and the day the agenda starts on. */
  anchor: number;
  mode: CalMode;
  /** How many days the grid shows, and how tall its hours are, folded and unfolded: kept on the phone (useCalendar.ts). */
  columns: Record<Posture, number>;
  hour: Record<Posture, number>;
  /** How many days are on screen now, for a jump to know whether its day already is. */
  shown: number;
  /** The events the sheet shows: one event, or a busy hour's list. */
  sheet: CalEvent[] | null;
  /** The event the edit sheet changes; none: it adds one. */
  editing: CalEvent | null;
  /** The day quick add starts on, and its times (a tap on the grid). */
  draft: { start: number; end: number; allDay?: boolean } | null;
  /** A moment the hour grid scrolls to show: now, from Today, or an event just added. `n` counts asks for the same time. */
  reveal: { at: number; n: number } | null;
  setAnchor: (ms: number) => void;
  /** Bring a moment's day on screen (where it is, if it already is) and scroll the grid to it. */
  revealAt: (ms: number) => void;
  /** Bring a day on screen, where it is if it already is. */
  showDay: (ms: number) => void;
  setMode: (m: CalMode) => void;
  /** How many days, and (a pinch) the first day with them: one change, so the grid redraws once, already in place. */
  setColumns: (p: Posture, n: number, anchor?: number) => void;
  setHour: (p: Posture, h: number) => void;
  setShown: (n: number) => void;
  setSheet: (e: CalEvent[] | null) => void;
  setDraft: (d: CalState["draft"]) => void;
  setEditing: (e: CalEvent | null) => void;
  /** Back to today, with nothing open: signing out leaves nothing of the last pairing on screen. */
  reset: () => void;
  /** When the calendar was last looked at, or sent to a day (See in Calendar): how long it's been away. */
  seen: number;
  setSeen: (ms: number) => void;
  /** Coming back to the calendar (opened, or the app brought back) at `now`: on today if it's been away a while. */
  cameBack: (now: number) => void;
};

/**
 * The calendar before there's any account to show (a Tern just set up): it says so, as the inbox does, rather than an
 * empty grid of days you can't add to. Null while the accounts are still loading, or once there's one.
 */
export function noCalendarYet(accounts: readonly unknown[] | undefined): { icon: "calendar.badge.plus"; title: string; line: string } | null {
  if (!accounts || accounts.length) return null;
  return { icon: "calendar.badge.plus", title: "No Accounts Yet", line: "Add a Google account in Tern on your computer, and its calendar shows up here." };
}

/** Away for longer than this, the calendar opens on today again, as Calendar does: a place kept that long is stale. */
export const AWAY_MS = 60 * 60_000;
/** Whether the calendar, last looked at `seen`, should come back on today at `now`: away an hour, or into a new day. */
export const backToToday = (seen: number, now: number) => now - seen > AWAY_MS || startOfDay(now) !== startOfDay(seen);
const calStart = () => ({ anchor: startOfDay(Date.now()), mode: "days" as CalMode, sheet: null, draft: null, editing: null, reveal: null, seen: Date.now() });
export const useCal = create<CalState>((set, get) => ({
  ...calStart(),
  columns: { ...DEFAULT_COLUMNS },
  hour: { compact: DEFAULT_HOUR, regular: DEFAULT_HOUR },
  shown: 1,
  // a day asked for is fresh: the calendar opening onto it doesn't take it back to today
  setAnchor: (ms) => set({ anchor: startOfDay(ms), seen: Date.now() }),
  revealAt: (ms) => set((s) => ({ anchor: s.mode === "days" ? firstShown(ms, s.anchor, s.shown) : startOfDay(ms), reveal: { at: ms, n: (s.reveal?.n ?? 0) + 1 }, seen: Date.now() })),
  showDay: (ms) => set((s) => ({ anchor: s.mode === "days" ? firstShown(ms, s.anchor, s.shown) : startOfDay(ms), seen: Date.now() })),
  setSeen: (seen) => set({ seen }),
  // today's day on screen (where it is, if it already is) and the hours scrolled to now, the red line in view
  cameBack: (now) => {
    if (backToToday(get().seen, now)) get().revealAt(now);
    else set({ seen: now });
  },
  setMode: (mode) => set({ mode }),
  setColumns: (p, n, anchor) => set((s) => ({ columns: { ...s.columns, [p]: nearestColumns(n) }, ...(anchor !== undefined && { anchor: startOfDay(anchor) }) })),
  setHour: (p, h) => set((s) => ({ hour: { ...s.hour, [p]: Math.min(HOUR_MAX, Math.max(HOUR_MIN, h)) } })),
  setShown: (shown) => set({ shown }),
  setSheet: (sheet) => set({ sheet }),
  setDraft: (draft) => set({ draft, editing: null }),
  setEditing: (editing) => set({ editing }),
  // the columns and hour height are the person's choice, not the pairing's: they stay
  reset: () => set(calStart()),
}));

// ---------- the event's words ----------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Google sends descriptions as text or as a little HTML; show it as text, its links kept as their addresses. */
export function plain(s: string) {
  if (!/<[a-z][\s\S]*>/i.test(s)) return s.trim();
  return s
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, text: string) => (text.replace(/<[^>]+>/g, "").trim() === href || !text.trim() ? href : `${text} (${href})`))
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, n: string) =>
      n[0] === "#" ? String.fromCodePoint(n[1].toLowerCase() === "x" ? Number.parseInt(n.slice(2), 16) : Number(n.slice(1))) : (ENTITIES[n.toLowerCase()] ?? m))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Text cut into its plain runs and its web addresses, so a description's links (a Zoom, a doc) can be tapped. */
export function linkParts(s: string): { text: string; url?: string }[] {
  const out: { text: string; url?: string }[] = [];
  let last = 0;
  for (const m of s.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"()]+(?:\([^\s<>"()]*\)[^\s<>"()]*)*/gi)) {
    // a sentence's full stop or comma after an address isn't part of it
    const text = m[0].replace(/[.,;:!?'’]+$/, "");
    const at = m.index;
    if (at > last) out.push({ text: s.slice(last, at) });
    out.push({ text, url: /^www\./i.test(text) ? `https://${text}` : text });
    last = at + text.length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

/** "3 yes, 1 maybe, 2 awaiting": how the guests have answered. */
export function guestTally(guests: Pick<Attendee, "response">[]) {
  const n = (r: Response) => guests.filter((g) => g.response === r).length;
  return [n("accepted") && `${n("accepted")} yes`, n("tentative") && `${n("tentative")} maybe`, n("declined") && `${n("declined")} no`, n("needsAction") && `${n("needsAction")} awaiting`]
    .filter(Boolean)
    .join(", ");
}

/** An invite as an event: the calendar's copy when Tern has it, else what the invite says. */
export const inviteEvent = (inv: Pick<Invite, "event" | "ics" | "response">): CalEvent =>
  inv.event ?? {
    account_id: "", calendar_id: "", id: inv.ics.uid, ical_uid: inv.ics.uid, recurring_id: null, summary: inv.ics.summary, description: inv.ics.description,
    location: inv.ics.location, start: inv.ics.start, end: inv.ics.end, all_day: inv.ics.all_day ? 1 : 0, start_date: inv.ics.start_date, end_date: inv.ics.end_date,
    status: inv.ics.status.toLowerCase(), busy: 1, organizer: inv.ics.organizer, self_response: inv.response, attendees: inv.ics.attendees, link: "", meet: "",
    color: null, updated: 0, rrule: inv.ics.rrule || null,
  };

export const inviteCancelled = (inv: Pick<Invite, "ics">) => inv.ics.method === "CANCEL" || inv.ics.status === "CANCELLED";

/** "Overlaps Standup 10:00–10:15, 1:1 11:00–11:30 and 2 more": what else is on then, other accounts' named. */
export function overlapsText(conflicts: CalEvent[], account: string, emailOf: (id: string) => string | undefined) {
  const shown = conflicts.slice(0, 3).map((c) => {
    const other = c.account_id !== account ? emailOf(c.account_id) : undefined;
    return `${c.summary || "busy time"} ${c.all_day ? "all day" : `${time(c.start)}–${time(c.end)}`}${other ? ` (${other})` : ""}`;
  });
  const rest = conflicts.length - shown.length;
  const list = rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0];
  return `Overlaps ${list}`;
}

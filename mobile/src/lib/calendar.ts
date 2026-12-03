import { create } from "zustand";
import type { Account, Attendee, CalEvent, Calendar, Invite, NewEvent, Response } from "./types";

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
const weekend = (ms: number) => [0, 6].includes(new Date(ms).getDay());

/**
 * The days the unfolded grid shows around a day: its work week (Monday to Friday), or for a Saturday or Sunday,
 * Thursday to Monday, so the weekend sits in the middle. The day itself is always among them, so folding to the day
 * view and unfolding again shows the same dates.
 */
export function gridDays(anchor: number, count = 5): number[] {
  const day = startOfDay(anchor);
  const first = weekend(day) ? addDays(startOfWeek(day), 3) : startOfWeek(day);
  return Array.from({ length: count }, (_, i) => addDays(first, i));
}

// ---------- words ----------

export const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export const dayLabel = (ms: number, o: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) =>
  new Date(ms).toLocaleDateString(undefined, o);
export const longDay = (ms: number) => dayLabel(ms, { weekday: "long", day: "numeric", month: "long" });
/** An hour of the grid's gutter, as the clock reads: "9 AM", "09:00". */
/** "4 PM" on a 12-hour clock; "16:00" on a 24-hour one, as Calendar writes it (not a bare "16"). */
export const hourLabel = (h: number, locale?: string) => {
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

// ---------- quick add ----------

export type Draft = { summary: string; location?: string; allDay: boolean; start: number; end: number; /** All-day: the last day, inclusive. */ lastDay: number; accountId: string; calendarId: string };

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
  const base = { accountId: d.accountId, calendarId: d.calendarId, summary: d.summary.trim(), ...(d.location?.trim() && { location: d.location.trim() }) };
  if (d.allDay) {
    const first = isoDay(d.start);
    const last = isoDay(Math.max(d.lastDay, d.start));
    return { ...base, allDay: true, startDate: first, endDate: last, start: startOfDay(d.start), end: addDays(startOfDay(Math.max(d.lastDay, d.start)), 1) };
  }
  let end = d.end;
  while (end <= d.start) end = addDays(end, 1);
  return { ...base, allDay: false, start: d.start, end, ...(timeZone && { timeZone }) };
}

/** The calendar quick add starts on: the one picked last, else the primary one, else the first that takes events. */
export function defaultCalendar(cals: Calendar[], lastKey: string | null): Calendar | undefined {
  const writable = cals.filter((c) => c.writable);
  return writable.find((c) => calendarKey(c) === lastKey) ?? writable.find((c) => c.kind === "primary") ?? writable[0];
}

// ---------- answering ----------

/** The events with your answer on every time of the event's series, as the server will have it. */
export function withResponse(events: CalEvent[], event: Pick<CalEvent, "account_id" | "calendar_id" | "id" | "recurring_id">, response: Response): CalEvent[] {
  const series = event.recurring_id ?? event.id;
  return events.map((e) =>
    e.account_id === event.account_id && e.calendar_id === event.calendar_id && (e.id === series || e.recurring_id === series)
      ? { ...e, self_response: response, attendees: e.attendees.map((a) => (a.self ? { ...a, response } : a)) }
      : e,
  );
}

// ---------- what's on screen, kept across folding and unfolding ----------

export type CalMode = "agenda" | "days";
type CalState = {
  /** The day you're on: the folded day view's, and always one of the unfolded grid's. */
  anchor: number;
  mode: CalMode;
  /** The events the sheet shows: one event, or a busy hour's list. */
  sheet: CalEvent[] | null;
  /** The day quick add starts on, and its times (a tap on the grid). */
  draft: { start: number; end: number; allDay?: boolean } | null;
  /** A moment the hour grid scrolls to show: now, from Today, or an event just added. `n` counts asks for the same time. */
  reveal: { at: number; n: number } | null;
  setAnchor: (ms: number) => void;
  /** Go to a moment's day and scroll the grid to it. */
  revealAt: (ms: number) => void;
  setMode: (m: CalMode) => void;
  setSheet: (e: CalEvent[] | null) => void;
  setDraft: (d: CalState["draft"]) => void;
  /** Back to today, with nothing open: signing out leaves nothing of the last pairing on screen. */
  reset: () => void;
};
const calStart = () => ({ anchor: startOfDay(Date.now()), mode: "days" as CalMode, sheet: null, draft: null, reveal: null });
export const useCal = create<CalState>((set) => ({
  ...calStart(),
  setAnchor: (ms) => set({ anchor: startOfDay(ms) }),
  revealAt: (ms) => set((s) => ({ anchor: startOfDay(ms), reveal: { at: ms, n: (s.reveal?.n ?? 0) + 1 } })),
  setMode: (mode) => set({ mode }),
  setSheet: (sheet) => set({ sheet }),
  setDraft: (draft) => set({ draft }),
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
    color: null, updated: 0,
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

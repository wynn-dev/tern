import { addDays, atClock, calendarKey, calendarOf, dayIndex, dayLabel, daySpan, startOfDay, time } from "./calendar";
import type { Selection } from "./compose";
import type { Account, Calendar, CalEvent } from "./types";

// A weekday is just a starting point for the picker. Never choose a time or modify mail from the hint.
const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export function suggestedDay(text: string, now: number) {
  const today = startOfDay(now);
  const days = new Set(text.toLowerCase().match(/\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g));
  if (days.size !== 1) return today;
  const offset = (weekdays.indexOf([...days][0]) - new Date(today).getDay() + 7) % 7;
  return addDays(today, offset || (now >= atClock(today, 17 * 60 + 30) ? 7 : 0));
}

export const OFFER_DAYS = 14;

/** A whole number of day targets even on the narrower pane or at accessibility sizes. */
export function dateStrip(width: number, fontScale: number, selected: number) {
  const min = Math.max(48, 44 * Math.min(fontScale, 1.5));
  const count = Math.max(1, Math.min(OFFER_DAYS, Math.floor(width / min)));
  const size = width ? width / count : min;
  const first = Math.max(0, Math.min(OFFER_DAYS - count, selected - Math.floor(count / 2)));
  return { size, offset: width ? size * first : 0 };
}

// Only visible calendars you own. A colleague’s on-call rotation or free/busy calendar
// may be on the grid, but those aren’t your commitments. Keys include the account, even for the same calendar id.
const included = (c: Calendar) => c.shown && (c.kind === "primary" || c.kind === "own");
export function ownEvents(calendars: Calendar[], events: CalEvent[]) {
  const map = new Map(calendars.filter(included).map((c) => [calendarKey(c), c]));
  return events.filter((event) => {
    if (!calendarOf(map, event)) return false;
    if (event.busy === 0 || event.status === "cancelled" || event.self_response === "declined") return false;
    const [start, end] = event.all_day ? daySpan(event) : [event.start, event.end];
    if (event.busy !== 1 || !Number.isFinite(start) || !Number.isFinite(end) || end < start) throw new Error("Incomplete calendar event");
    return true;
  });
}

/** Exclusions are deliberate and shown before insertion. An absent account, grant flag, primary record or
 * sync timestamp is not an exclusion. Never treat missing data as a free day. */
export function calendarScope(accounts: Account[], calendars: Calendar[], sender: string, now: number, previous: Calendar[] = []) {
  const blocked = (error: string) => ({ error, note: "", key: "", checked: [] as Calendar[] });
  const from = accounts.find((a) => a.id === sender);
  if (!from?.calendar || typeof from.calendar.granted !== "boolean") return blocked("Calendar access is unknown. Refresh Calendar first.");
  if (!from.calendar.granted) return blocked(`Allow calendar access for ${from.email} in Tern on your computer.`);
  const checked: Calendar[] = [];
  const excluded: string[] = [];
  const personal = calendars.filter((cal) => cal.kind === "own" || cal.kind === "primary");
  const known = new Set(personal.map(calendarKey));
  if (previous.some((cal) => included(cal) && !known.has(calendarKey(cal))) || personal.some((cal) =>
    (cal.shown !== 0 && cal.shown !== 1) || !accounts.some((account) => account.id === cal.account_id && (!cal.shown || account.calendar?.granted)))) {
    return blocked("Some calendars are missing. Refresh Calendar first.");
  }
  for (const a of accounts) {
    if (!a.calendar || typeof a.calendar.granted !== "boolean") return blocked("Calendar access is unknown. Refresh Calendar first.");
    const own = personal.filter((cal) => cal.account_id === a.id);
    for (const cal of own) if (!cal.shown) {
      const name = cal.kind === "primary" ? a.email : `${cal.name || "Unnamed calendar"} (${a.email})`;
      excluded.push(`${name} (hidden)`);
    }
    if (!a.calendar.granted) {
      excluded.push(`${a.email} (mail only)`);
      continue;
    }
    const primary = own.find((c) => c.kind === "primary");
    if (!primary) return blocked("Some calendars are missing. Refresh Calendar first.");
    if (!primary.shown && a.id === sender) return blocked(`Show the primary calendar for ${a.email} in Calendar first.`);
    const visible = own.filter(included);
    if (!visible.length) continue;
    if (!a.connected || a.calendar.status !== "idle" || a.calendar.error) return blocked(`Can’t check ${a.email} until it finishes syncing.`);
    // Calendars without a sync token can go 15 minutes between full fetches.
    if (visible.some((c) => c.error || !c.synced_at || !Number.isFinite(c.synced_at) || now - c.synced_at > 20 * 60_000 || c.synced_at > now + 60_000)) {
      return blocked("Calendar data is out of date. Refresh Calendar before choosing a time.");
    }
    checked.push(...visible);
  }
  const note = `${checked.length} checked · Visible calendars you own only${excluded.length ? `\nNot checked: ${excluded.join(", ")}` : ""}`;
  // The second read can succeed but include a different set. Make that a new choice, not a silent insertion.
  const key = JSON.stringify([sender, checked.map(calendarKey).sort(), excluded.sort()]);
  return { error: null, checked, key, note };
}

export const HALF_HOUR = 30 * 60_000;
/** Half-hour starts during local working hours, strictly after now. */
export function openings(day: number, events: CalEvent[], now: number) {
  const slots: number[] = [];
  const busy = events.filter((e) => e.busy !== 0 && e.status !== "cancelled" && e.self_response !== "declined")
    .map((e) => e.all_day ? daySpan(e) : [e.start, e.end]);
  for (let t = atClock(day, 9 * 60); t + HALF_HOUR <= atClock(day, 18 * 60); t += HALF_HOUR) {
    if (t <= now || busy.some(([a, b]) => !Number.isFinite(a) || !Number.isFinite(b) || (a < t + HALF_HOUR && b > t))) continue;
    slots.push(t);
  }
  return slots;
}

/** An unambiguous offset at the proposed date, not today's (the clocks may change between them). */
export function zoneAt(start: number) {
  const offset = -new Date(start).getTimezoneOffset();
  if (!offset) return "UTC";
  const mins = Math.abs(offset) % 60;
  return `UTC${offset > 0 ? "+" : "-"}${Math.floor(Math.abs(offset) / 60)}${mins ? `:${String(mins).padStart(2, "0")}` : ""}`;
}

export function timeText(start: number, now = Date.now()) {
  const days = dayIndex(startOfDay(now), start);
  const day = dayLabel(start, days >= 0 && days < 7 ? { weekday: "long" } : { weekday: "long", day: "numeric", month: "short" });
  return `${day} at ${time(start)} (${zoneAt(start)})`;
}

export function insertTime(body: string, selection: Selection, slot: number) {
  const before = body.slice(0, selection.start);
  const after = body.slice(selection.end);
  const prefix = before && !/[\s(“]$/.test(before) ? " " : "";
  const suffix = after && !/^[\s.,;:!?)”]/.test(after) ? " " : "";
  const through = before + prefix + timeText(slot);
  return { slot, text: through + suffix + after, selection: { start: through.length, end: through.length }, before: { text: body, selection } };
}

export function editAroundTime(inserted: ReturnType<typeof insertTime>, text: string) {
  const { before } = inserted;
  const { start, end } = before.selection;
  const through = inserted.text.length - (before.text.length - end);
  if (text.startsWith(inserted.text.slice(0, through))) {
    return { ...inserted, text, before: { ...before, text: before.text.slice(0, end) + text.slice(through) } };
  }
  if (!text.endsWith(inserted.text.slice(start))) return null;
  const shift = text.length - inserted.text.length;
  return { ...inserted, text, before: {
    text: text.slice(0, start + shift) + before.text.slice(start),
    selection: { start: start + shift, end: end + shift },
  } };
}

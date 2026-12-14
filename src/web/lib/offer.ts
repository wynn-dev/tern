import type { Account } from "./api";
import { addDays, atClock, calendarKey, dayLabel, daysBetween, daySpan, time, type Calendar, type CalEvent } from "./calendar";

// Only the dates on the screen, well inside the calendar sync horizon. Start times are
// wall times here, not elapsed hours since midnight (which changes on a DST weekend).
export const HALF_HOUR = 30 * 60_000;
export const FIRST_HOUR = 9;
export const ROWS = (18 - FIRST_HOUR) * 2;
export const slotStart = (first: number, col: number, row: number) => atClock(addDays(first, col), FIRST_HOUR * 60 + row * 30);
export const MAX_AGE = 20 * 60_000;

// A starting column only, never a promise or an action. Ignore quoted replies and
// leave ambiguous requests (Tuesday or Wednesday) on today for the user to choose.
export function suggestedColumn(today: number, subject: string, text: string) {
  const latest = text.split(/^(?:>|On .+ wrote:|--+ ?Original Message)/im, 1)[0];
  const words = new Set(`${subject} ${latest}`.toLocaleLowerCase().match(/\p{L}+/gu));
  const matches = [];
  for (let col = 0; col < 7; col++) {
    const day = addDays(today, col);
    const full = dayLabel(day, { weekday: "long" }).toLocaleLowerCase();
    const english = new Date(day).toLocaleDateString("en-US", { weekday: "long" }).toLowerCase();
    if (words.has(full) || words.has(english) || words.has(english.slice(0, 3))) matches.push(col);
  }
  return matches.length === 1 ? matches[0] : 0;
}

// A colleague’s on-call shift on a shared calendar isn't your appointment. As in
// Calendar, calendars that aren't shown aren't returned by the events endpoint.
const personal = (c: Calendar) => c.kind === "primary" || c.kind === "own";
export function coverage(accounts: Account[], calendars: Calendar[], sender: string, now: number, previous: Calendar[] = []) {
  const unknown = "Calendar data is incomplete. Check your calendars before offering a time.";
  const from = accounts.find((a) => a.id === sender);
  if (!from || accounts.some((a) => typeof a.calendar?.granted !== "boolean")) return { problem: unknown };
  if (!from.calendar?.granted) return { problem: `No calendar access for ${from.email}.`, needsAccess: true };

  const granted = accounts.filter((a) => a.calendar?.granted);
  const own = calendars.filter(personal);
  // Only an explicit off switch is an exclusion. A missing row, missing flag or
  // previously included calendar that disappeared is not evidence of free time.
  const known = new Set(own.map(calendarKey));
  if (own.some((c) => (c.shown !== 0 && c.shown !== 1) || !accounts.some((a) => a.id === c.account_id)) ||
    previous.some((c) => personal(c) && c.shown && !known.has(calendarKey(c)))) return { problem: unknown };
  const absent = granted.find((a) => !own.some((c) => c.account_id === a.id && c.kind === "primary"));
  if (absent) return { problem: `The primary calendar for ${absent.email} is missing. Check Calendar first.` };
  const shown = own.filter((c) => c.shown);
  if (!shown.some((c) => c.account_id === sender && c.kind === "primary")) {
    return { problem: `Show the primary calendar for ${from.email} in Calendar first.` };
  }
  const incomplete = granted.some((a) => shown.some((c) => c.account_id === a.id) &&
    (!a.connected || a.calendar?.error || a.calendar?.status !== "idle"));
  const stale = shown.some((c) => c.error || !c.synced_at || !Number.isFinite(c.synced_at) || now - c.synced_at > MAX_AGE ||
    c.synced_at > now + 60_000 || !granted.some((a) => a.id === c.account_id));
  if (incomplete || stale) return { problem: "Calendar isn’t up to date. Check sync in Calendar before offering a time." };

  const hidden = own.filter((c) => !c.shown).map((c) => {
    const email = accounts.find((a) => a.id === c.account_id)?.email;
    return c.kind === "primary" ? email : `${c.name || "Unnamed calendar"} (${email})`;
  });
  const mailOnly = accounts.filter((a) => !a.calendar?.granted).map((a) => a.email);
  const omissions = [
    hidden.length && `${hidden.join(", ")} (hidden)`,
    mailOnly.length && `${mailOnly.join(", ")} (mail only)`,
  ].filter(Boolean);
  return { scope: `${shown.length} checked`, omissions: omissions.join(" · "), keys: JSON.stringify(shown.map(calendarKey).sort()) };
}

/** Deliberately discard the event itself, including titles, participants, colours and locations. */
export function busyRanges(events: CalEvent[], calendars: Calendar[]): [number, number][] {
  const included = new Set(calendars.filter((c) => personal(c) && c.shown).map(calendarKey));
  const ranges: [number, number][] = [];
  for (const e of events) {
    if (!included.has(calendarKey({ account_id: e.account_id, id: e.calendar_id })) ||
      e.busy === 0 || e.self_response === "declined" || e.status === "cancelled") continue;
    const [start, end] = e.all_day ? daySpan(e) : [e.start, e.end];
    if (e.busy !== 1 || !Number.isFinite(start) || !Number.isFinite(end) || end < start) {
      throw new Error("Incomplete calendar event");
    }
    ranges.push([start, end]);
  }
  return ranges;
}

export function slotState(start: number, now: number, ranges: [number, number][]) {
  if (start <= now) return "Past";
  if (ranges.some(([a, b]) => a < start + HALF_HOUR && b > start)) return "Busy";
  return "No conflict shown";
}

/** Plain editable text. Use the actual UTC offset on the offered date, not today's or an ambiguous abbreviation. */
export function offerText(start: number, now = Date.now()) {
  const minutes = -new Date(start).getTimezoneOffset();
  const hours = Math.floor(Math.abs(minutes) / 60);
  const part = Math.abs(minutes) % 60;
  const offset = minutes === 0 ? "UTC" : `UTC${minutes < 0 ? "−" : "+"}${hours}${part ? `:${String(part).padStart(2, "0")}` : ""}`;
  // In the second week the weekday alone would point to two different dates.
  const date = daysBetween(now, start) > 6
    ? dayLabel(start, { weekday: "long", month: "short", day: "numeric" })
    : dayLabel(start, { weekday: "long" });
  return `${date} at ${time(start)} (${offset})`;
}

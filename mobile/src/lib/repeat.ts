import { addDays, dayOf, fromIsoDay, isoDay, startOfDay } from "./calendar";
import type { CalEvent } from "./types";

/**
 * Repeating events' rules (RRULE, without "RRULE:", as Google keeps them): in words for the event's sheet ("Every
 * weekday, until 5 March"), and Repeat's choices for New and Edit Event, which change how often and keep the end.
 */

type Parts = Map<string, string>;
const partsOf = (rule: string): Parts =>
  new Map(
    rule
      .replace(/^RRULE:/i, "")
      .split(";")
      .filter((p) => p.includes("="))
      .map((p) => [p.slice(0, p.indexOf("=")).toUpperCase(), p.slice(p.indexOf("=") + 1).toUpperCase()] as [string, string]),
  );
const ruleOf = (p: Parts) => [...p].map(([k, v]) => `${k}=${v}`).join(";");

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR"];
/** A weekday's name in the phone's language: 2024-01-07 was a Sunday. */
const dayName = (code: string, width: "short" | "long") =>
  new Date(Date.UTC(2024, 0, 7 + DAYS.indexOf(code))).toLocaleDateString(undefined, { weekday: width, timeZone: "UTC" });
const monthName = (m: number) => new Date(Date.UTC(2024, m - 1, 1)).toLocaleDateString(undefined, { month: "long", timeZone: "UTC" });
const ordinal = (n: number) => (n === -1 ? "last" : `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`);

/** The day an UNTIL lets the series last happen on (a local midnight): a time before the event's clock time ends it the day before. */
export function untilDay(until: string, start: number, allDay: boolean): number | null {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(until);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (h === undefined || allDay) return fromIsoDay(`${y}-${mo}-${d}`);
  const at = z ? Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) : new Date(+y, +mo - 1, +d, +h, +mi, +s).getTime();
  const clock = (ms: number) => new Date(ms).getHours() * 60 + new Date(ms).getMinutes();
  return clock(at) < clock(start) ? addDays(startOfDay(at), -1) : startOfDay(at);
}

/** How a series ends: never, on a day (a local midnight), or after so many times. */
export type RepeatEnd = { never: true } | { day: number } | { count: number };
export function repeatEnd(rule: string, start: number, allDay: boolean): RepeatEnd {
  const p = partsOf(rule);
  const day = p.get("UNTIL") ? untilDay(p.get("UNTIL")!, start, allDay) : null;
  if (day !== null) return { day };
  if (p.get("COUNT")) return { count: Number(p.get("COUNT")) };
  return { never: true };
}

/** "5 March", with its year when that isn't this one. */
const endDayText = (day: number, now: number) =>
  new Date(day).toLocaleDateString(undefined, { day: "numeric", month: "long", ...(new Date(day).getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });

/**
 * A rule in words, as Calendar says it: "Every weekday", "Every 2 weeks on Tue, Thu", "Monthly on the 3rd Friday",
 * "Every year, until 5 March 2027". Null for what Tern can't put in words (hourly, by week number…): the sheet says
 * only that it repeats. `start` is the event's first time here (an all-day one's, its day's local midnight).
 */
export function repeatText(rule: string, start: number, allDay: boolean, now = Date.now()): string | null {
  const p = partsOf(rule);
  const freq = p.get("FREQ");
  const n = Number(p.get("INTERVAL") ?? 1);
  if (![...p.keys()].every((k) => ["FREQ", "INTERVAL", "UNTIL", "COUNT", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"].includes(k)) || !(n >= 1)) return null;
  const byDay = (p.get("BYDAY") ?? "").split(",").filter(Boolean);
  const plain = byDay.every((d) => DAYS.includes(d));
  const setPos = Number(p.get("BYSETPOS") ?? 0);
  const first = new Date(start);
  const startDay = first.getDay();
  const every = (one: string, many: string) => (n === 1 ? `Every ${one}` : `Every ${n} ${many}`);
  const weekdays = plain && byDay.length === 5 && WEEKDAYS.every((d) => byDay.includes(d));
  let text: string | null = null;
  if (freq === "DAILY" && !p.has("BYMONTHDAY") && !p.has("BYMONTH")) {
    if (!byDay.length) text = every("day", "days");
    else if (weekdays && n === 1) text = "Every weekday";
  } else if (freq === "WEEKLY" && plain && !p.has("BYMONTHDAY") && !p.has("BYMONTH")) {
    // Monday first, as the calendar's weeks are
    const days = [...byDay].sort((a, b) => ((DAYS.indexOf(a) + 6) % 7) - ((DAYS.indexOf(b) + 6) % 7));
    if (weekdays && n === 1) text = "Every weekday";
    else if (!days.length || (days.length === 1 && DAYS.indexOf(days[0]) === startDay)) text = every("week", "weeks");
    else text = `${every("week", "weeks")} on ${days.length === 1 ? dayName(days[0], "long") : days.map((d) => dayName(d, "short")).join(", ")}`;
  } else if ((freq === "MONTHLY" || freq === "YEARLY") && !(freq === "MONTHLY" && p.has("BYMONTH"))) {
    // the nth weekday of the month ("3FR", or "FR" with BYSETPOS=3), or a day of it
    const nth = byDay.length === 1 ? /^([+-]?\d)([A-Z]{2})$/.exec(byDay[0]) ?? (setPos && plain ? [byDay[0], String(setPos), byDay[0]] : null) : null;
    const dom = p.has("BYMONTHDAY") ? Number(p.get("BYMONTHDAY")) : null;
    const startDate = first.getDate();
    const month = p.has("BYMONTH") ? Number(p.get("BYMONTH")) : null;
    const on = nth && Math.abs(Number(nth[1])) <= 5 && Number(nth[1]) !== 0 ? `the ${ordinal(Number(nth[1]))} ${dayName(nth[2], "long")}` : dom && dom !== startDate && dom > 0 ? `the ${ordinal(dom)}` : null;
    if (byDay.length && !on) return null;
    if (freq === "MONTHLY") text = on ? `${n === 1 ? "Monthly" : every("month", "months")} on ${on}` : every("month", "months");
    else text = on && month ? `${n === 1 ? "Yearly" : every("year", "years")} on ${on} of ${monthName(month)}` : on ? null : every("year", "years");
  }
  if (!text) return null;
  const end = repeatEnd(rule, start, allDay);
  if ("day" in end) return `${text}, until ${endDayText(end.day, now)}`;
  if ("count" in end) return `${text}, ${end.count === 1 ? "once" : `${end.count} times`}`;
  return text;
}

/** What the event's sheet says of a repeating event: its rule in words, else (a rule Tern lacks or can't say) that it repeats. */
export const eventRepeatText = (e: Pick<CalEvent, "rrule" | "all_day" | "start" | "end" | "start_date" | "end_date">, now = Date.now()) =>
  (e.rrule && repeatText(e.rrule, e.all_day ? dayOf(e) : e.start, !!e.all_day, now)) || "Repeats";

// ---------- Repeat in New and Edit Event ----------

/** Repeat's choices, as Calendar has them. */
export const REPEATS = [
  { label: "Never", rule: "" },
  { label: "Every Day", rule: "FREQ=DAILY" },
  { label: "Every Week", rule: "FREQ=WEEKLY" },
  { label: "Every 2 Weeks", rule: "FREQ=WEEKLY;INTERVAL=2" },
  { label: "Every Month", rule: "FREQ=MONTHLY" },
  { label: "Every Year", rule: "FREQ=YEARLY" },
] as const;

/** Which of Repeat's choices a rule is (its end aside); null for one set in Google Calendar that's more than that ("Every weekday"). */
export function repeatChoice(rule: string, start: number): (typeof REPEATS)[number] | null {
  if (!rule) return REPEATS[0];
  const p = partsOf(rule);
  for (const k of ["UNTIL", "COUNT", "WKST"]) p.delete(k);
  if (p.get("INTERVAL") === "1") p.delete("INTERVAL");
  const d = new Date(start);
  // the day it falls on anyway: a weekly rule on the event's own weekday, a monthly one on its own date
  if (p.get("FREQ") === "WEEKLY" && p.get("BYDAY") === DAYS[d.getDay()]) p.delete("BYDAY");
  if (p.get("FREQ") === "MONTHLY" && Number(p.get("BYMONTHDAY")) === d.getDate()) p.delete("BYMONTHDAY");
  return REPEATS.find((r) => r.rule === ruleOf(p)) ?? null;
}

/** Another choice of how often, the end kept; Never drops it. */
export function withChoice(rule: string, choice: string): string {
  if (!choice) return "";
  const end = [...partsOf(rule)].filter(([k]) => k === "UNTIL" || k === "COUNT");
  return ruleOf(new Map([...partsOf(choice), ...end]));
}

/**
 * The rule ending on this day (a local midnight), or never (null). The day takes in all of itself: an all-day event's
 * UNTIL is the date; a timed one's, the day's last second here, in UTC, as Google Calendar writes it.
 */
export function withEnd(rule: string, day: number | null, allDay: boolean): string {
  const p = partsOf(rule);
  p.delete("UNTIL");
  p.delete("COUNT");
  if (day !== null) p.set("UNTIL", allDay ? isoDay(day).replace(/-/g, "") : new Date(addDays(startOfDay(day), 1) - 1000).toISOString().replace(/[-:]|\.\d+/g, ""));
  return ruleOf(p);
}

/** End Repeat's first day when picked: a month on for a daily or weekly event, a year for the others. */
export const defaultEnd = (rule: string, start: number) => {
  const d = new Date(startOfDay(start));
  if (/FREQ=(DAILY|WEEKLY)/.test(rule)) d.setMonth(d.getMonth() + 1);
  else d.setFullYear(d.getFullYear() + 1);
  return d.getTime();
};

/** A rule still ending on or after the event's day when its start moves past the end (Google won't take one before). */
export function endNotBefore(rule: string, start: number, allDay: boolean): string {
  const end = repeatEnd(rule, start, allDay);
  return "day" in end && end.day < startOfDay(start) ? withEnd(rule, startOfDay(start), allDay) : rule;
}

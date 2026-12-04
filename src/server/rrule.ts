/**
 * Repeating events' rules (RFC 5545 RRULE), as far as Tern needs them: checking one the phone's Repeat sends, and (for
 * the demo, which has no Google to expand them) the times a rule gives.
 */

const DAY = 86400_000;
const KEYS = new Set(["FREQ", "INTERVAL", "UNTIL", "COUNT", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"]);

/** A rule's parts by name ("FREQ" → "WEEKLY"), with or without its "RRULE:". */
export function ruleParts(rule: string): Map<string, string> {
  return new Map(
    rule
      .replace(/^RRULE:/i, "")
      .split(";")
      .filter(Boolean)
      .map((p) => {
        const i = p.indexOf("=");
        return [p.slice(0, i).toUpperCase(), p.slice(i + 1).toUpperCase()] as [string, string];
      }),
  );
}

/**
 * The last moment a rule's UNTIL lets a time start at. A date alone takes in its whole day: for an all-day event (whose
 * days are UTC midnights here) to its UTC end, else (`slack`) to its end in the zone furthest ahead.
 */
export function untilMs(until: string | undefined, slack = 14 * 3600_000) {
  if (!until) return Infinity;
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)Z?)?$/.exec(until);
  if (!m) return NaN;
  const [, y, mo, d, h, mi, s] = m;
  return h === undefined ? Date.UTC(+y, +mo - 1, +d) + DAY + slack - 1 : Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
}

/** Why a rule asked for won't do, or null: Tern's Repeat writes a frequency, an interval and an end, Google's own may say more. */
export function ruleProblem(rule: string): string | null {
  if (rule.length > 300) return "That repeat rule is too long";
  const raw = rule.replace(/^RRULE:/i, "").split(";").filter(Boolean);
  if (raw.some((p) => !/^[A-Za-z]+=[A-Za-z0-9,+\-]+$/.test(p))) return "That isn't a repeat rule";
  const parts = ruleParts(rule);
  if (parts.size !== raw.length || [...parts.keys()].some((k) => !KEYS.has(k))) return "That isn't a repeat rule";
  if (!/^(DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(parts.get("FREQ") ?? "")) return "An event repeats every day, week, month or year";
  const interval = parts.get("INTERVAL");
  if (interval !== undefined && !(/^\d{1,3}$/.test(interval) && +interval >= 1)) return "Repeat every 1 to 999 times";
  const count = parts.get("COUNT");
  if (count !== undefined && !(/^\d{1,4}$/.test(count) && +count >= 1)) return "Repeat at least once";
  const until = parts.get("UNTIL");
  if (until !== undefined && Number.isNaN(untilMs(until))) return "The repeat's end isn't a date";
  if (until !== undefined && count !== undefined) return "A repeat ends on a date or after a number of times, not both";
  return null;
}

// ---------- the times a rule gives (the demo's) ----------

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** A wall-clock date and minute of the day in a time zone; the date as its UTC midnight. */
function wall(ms: number, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(ms)
      .map((x) => [x.type, Number(x.value)]),
  );
  return { date: Date.UTC(p.year, p.month - 1, p.day), minutes: p.hour * 60 + p.minute, offset: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000 };
}

/** The instant of a wall-clock date and minute in a time zone (a minute a clock skips lands an hour on). */
function instant(date: number, minutes: number, timeZone: string) {
  const guess = date + minutes * 60_000;
  const t = guess - wall(guess, timeZone).offset;
  return guess - wall(t, timeZone).offset;
}

/** The dates (UTC midnights) in a month with this weekday, the nth of them (from the end when negative). */
function nthWeekday(year: number, month: number, weekday: number, n: number): number | null {
  const days: number[] = [];
  for (let d = Date.UTC(year, month, 1); new Date(d).getUTCMonth() === ((month % 12) + 12) % 12; d += DAY) if (new Date(d).getUTCDay() === weekday) days.push(d);
  return (n > 0 ? days[n - 1] : days[days.length + n]) ?? null;
}

/**
 * The times a rule gives an event first at `first`, up to `to` (at most `max`), each with the first one's length and
 * clock time in its time zone. FREQ, INTERVAL, UNTIL, COUNT, a week's BYDAY, a month's BYMONTHDAY or nth BYDAY ("3TH").
 */
export function expandRule(rule: string, first: { start: number; end: number; allDay: boolean }, opts: { to: number; timeZone: string; max?: number }) {
  const p = ruleParts(rule);
  const freq = p.get("FREQ");
  const interval = Number(p.get("INTERVAL") ?? 1);
  const count = Number(p.get("COUNT") ?? Infinity);
  const until = untilMs(p.get("UNTIL"), first.allDay ? 0 : undefined);
  const max = Math.min(opts.max ?? 500, count);
  const zone = first.allDay ? "UTC" : opts.timeZone;
  const { date: d0, minutes } = wall(first.start, zone);
  const length = first.end - first.start;
  const days = (p.get("BYDAY") ?? "").split(",").filter(Boolean);
  const out: { start: number; end: number }[] = [];
  const add = (date: number) => {
    if (date < d0) return true;
    const start = first.allDay ? date : instant(date, minutes, zone);
    if (start > until || start >= opts.to || out.length >= max) return false;
    out.push({ start, end: start + length });
    return true;
  };
  const day0 = new Date(d0);
  for (let i = 0; out.length < max && i < 5000; i++) {
    let dates: number[] = [];
    if (freq === "DAILY") dates = [d0 + i * interval * DAY];
    else if (freq === "WEEKLY") {
      // the week from its Monday (Google's WKST), the days named, else the first one's
      const monday = d0 - ((day0.getUTCDay() + 6) % 7) * DAY + i * interval * 7 * DAY;
      const wanted = days.length ? days.map((x) => DAYS.indexOf(x.slice(-2))) : [day0.getUTCDay()];
      dates = [0, 1, 2, 3, 4, 5, 6].map((k) => monday + k * DAY).filter((d) => wanted.includes(new Date(d).getUTCDay()));
    } else if (freq === "MONTHLY" || freq === "YEARLY") {
      const months = freq === "MONTHLY" ? i * interval : i * interval * 12;
      const y = day0.getUTCFullYear() + Math.floor((day0.getUTCMonth() + months) / 12);
      const m = (day0.getUTCMonth() + months) % 12;
      const nth = /^([+-]?\d)([A-Z]{2})$/.exec(days[0] ?? "");
      const setPos = Number(p.get("BYSETPOS") ?? 0);
      if (nth) dates = [nthWeekday(y, m, DAYS.indexOf(nth[2]), Number(nth[1]))].filter((d): d is number => d !== null);
      else if (days.length === 1 && setPos) dates = [nthWeekday(y, m, DAYS.indexOf(days[0]), setPos)].filter((d): d is number => d !== null);
      else {
        const dom = Number(p.get("BYMONTHDAY") ?? day0.getUTCDate());
        const d = Date.UTC(y, m, dom);
        // a month without that day (the 31st) has no time, as in Google Calendar
        dates = new Date(d).getUTCMonth() === m ? [d] : [];
      }
    } else break;
    if (!dates.every(add)) break;
  }
  return out;
}

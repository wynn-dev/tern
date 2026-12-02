/**
 * Just enough iCalendar (RFC 5545) to read the invite in a mail: the VEVENT's time, place, organizer and guests.
 * Google, Outlook and iCloud invites all carry one in a text/calendar part.
 */
import type { Attendee, Person, Response } from "./calendar-db";

export type IcsEvent = {
  /** REQUEST (an invite or an update), CANCEL, REPLY (someone answered), PUBLISH. */
  method: string;
  uid: string;
  sequence: number;
  summary: string;
  description: string;
  location: string;
  start: number;
  end: number;
  all_day: boolean;
  start_date: string;
  end_date: string;
  organizer: Person | null;
  attendees: Attendee[];
  /** The repeat rule, as sent (FREQ=WEEKLY;BYDAY=MO), when it repeats. */
  rrule: string;
  status: string;
};

type Prop = { name: string; params: Record<string, string>; value: string };

function props(text: string): Prop[] {
  // a line that starts with a space or tab continues the one before
  const lines = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const out: Prop[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    // the value starts at the first colon outside a quoted parameter
    let quote = false, at = -1;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') quote = !quote;
      else if (line[i] === ":" && !quote) {
        at = i;
        break;
      }
    }
    if (at < 0) continue;
    const [name, ...ps] = splitParams(line.slice(0, at));
    const params: Record<string, string> = {};
    for (const p of ps) {
      const eq = p.indexOf("=");
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
    }
    out.push({ name: name.toUpperCase(), params, value: line.slice(at + 1) });
  }
  return out;
}

function splitParams(s: string) {
  const out: string[] = [];
  let cur = "", quote = false;
  for (const ch of s) {
    if (ch === '"') quote = !quote;
    if (ch === ";" && !quote) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

const unescape = (v: string) => v.replace(/\\([nN,;\\])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));

const PARTSTAT: Record<string, Response> = { "NEEDS-ACTION": "needsAction", ACCEPTED: "accepted", TENTATIVE: "tentative", DECLINED: "declined" };

const mailto = (v: string) => v.replace(/^mailto:/i, "").trim().toLowerCase();

/** Outlook names Windows time zones; Intl knows them by their IANA names. The common ones. */
const WINDOWS_ZONES: Record<string, string> = {
  "W. Europe Standard Time": "Europe/Berlin", "Romance Standard Time": "Europe/Paris", "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw", "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik",
  "E. Europe Standard Time": "Europe/Chisinau", "FLE Standard Time": "Europe/Kiev", "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow", "Turkey Standard Time": "Europe/Istanbul", "Israel Standard Time": "Asia/Jerusalem",
  "Eastern Standard Time": "America/New_York", "Central Standard Time": "America/Chicago", "Mountain Standard Time": "America/Denver",
  "US Mountain Standard Time": "America/Phoenix", "Pacific Standard Time": "America/Los_Angeles", "Alaskan Standard Time": "America/Anchorage",
  "Hawaiian Standard Time": "Pacific/Honolulu", "Atlantic Standard Time": "America/Halifax", "Canada Central Standard Time": "America/Regina",
  "E. South America Standard Time": "America/Sao_Paulo", "Argentina Standard Time": "America/Buenos_Aires", "SA Pacific Standard Time": "America/Bogota",
  "Central America Standard Time": "America/Guatemala", "Mexico Standard Time": "America/Mexico_City", "India Standard Time": "Asia/Kolkata",
  "China Standard Time": "Asia/Shanghai", "Tokyo Standard Time": "Asia/Tokyo", "Korea Standard Time": "Asia/Seoul", "Singapore Standard Time": "Asia/Singapore",
  "Arabian Standard Time": "Asia/Dubai", "AUS Eastern Standard Time": "Australia/Sydney", "E. Australia Standard Time": "Australia/Brisbane",
  "W. Australia Standard Time": "Australia/Perth", "New Zealand Standard Time": "Pacific/Auckland", "South Africa Standard Time": "Africa/Johannesburg",
  "UTC": "UTC", "Coordinated Universal Time": "UTC",
};

/** How far `tz`'s wall clock is ahead of UTC at `ms`; undefined for a zone Intl doesn't know. */
function offset(ms: number, tz: string): number | undefined {
  let f: Intl.DateTimeFormat;
  try {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
  } catch {
    return undefined;
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** A wall-clock time in `tz` as an instant. */
export function zonedTime(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): number | undefined {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const o1 = offset(guess, tz);
  if (o1 === undefined) return undefined;
  // once more at the instant found, for a wall time near a DST change
  return guess - (offset(guess - o1, tz) ?? o1);
}

/** A VTIMEZONE's standard offset ("+0100"), for a zone neither Intl nor the table knows: right outside summer time. */
function standardOffset(text: string, tzid: string): number | undefined {
  const block = new RegExp(`BEGIN:VTIMEZONE[\\s\\S]*?TZID:${tzid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*?END:VTIMEZONE`).exec(text)?.[0];
  const m = block && /BEGIN:STANDARD[\s\S]*?TZOFFSETTO:([+-])(\d\d)(\d\d)/.exec(block);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 3600_000 + Number(m[3]) * 60_000) : undefined;
}

type When = { ms: number; date: string; allDay: boolean };

function when(p: Prop | undefined, text: string, fallbackTz?: string): When | undefined {
  if (!p) return;
  const v = p.value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v);
  if (!m) return;
  const [, y, mo, d, h, mi, s, z] = m;
  const date = `${y}-${mo}-${d}`;
  if (h === undefined || p.params.VALUE === "DATE") return { ms: Date.UTC(+y, +mo - 1, +d), date, allDay: true };
  if (z) return { ms: Date.UTC(+y, +mo - 1, +d, +h, +mi, +s), date, allDay: false };
  const tzid = p.params.TZID ?? fallbackTz;
  const tz = tzid ? (WINDOWS_ZONES[tzid] ?? tzid.replace(/^\/[^/]+\//, "")) : undefined;
  const ms = tz ? zonedTime(+y, +mo, +d, +h, +mi, +s, tz) : undefined;
  if (ms !== undefined) return { ms, date, allDay: false };
  const std = tzid ? standardOffset(text, tzid) : undefined;
  // floating time, or a zone nobody knows: read it as UTC, shifted by the zone's standard offset when it gave one
  return { ms: Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) - (std ?? 0), date, allDay: false };
}

/** An ISO 8601 duration (PT1H30M, P1D) in ms. */
function duration(v: string | undefined) {
  const m = v && /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return undefined;
  const [, sign, w, d, h, mi, s] = m;
  const ms = ((+(w ?? 0) * 7 + +(d ?? 0)) * 86400 + +(h ?? 0) * 3600 + +(mi ?? 0) * 60 + +(s ?? 0)) * 1000;
  return sign === "-" ? -ms : ms;
}

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The event in an invite: the series itself, not one of its changed instances (RECURRENCE-ID). */
export function parseIcs(text: string, fallbackTz?: string): IcsEvent | null {
  const all = props(text);
  const method = all.find((p) => p.name === "METHOD")?.value.trim().toUpperCase() ?? "PUBLISH";
  const events: Prop[][] = [];
  let cur: Prop[] | null = null, depth = 0;
  for (const p of all) {
    if (p.name === "BEGIN" && p.value.toUpperCase() === "VEVENT") cur = [];
    else if (p.name === "END" && p.value.toUpperCase() === "VEVENT" && cur) {
      events.push(cur);
      cur = null;
    } else if (cur) {
      // an alarm inside the event has properties of its own
      if (p.name === "BEGIN") depth++;
      else if (p.name === "END") depth--;
      else if (!depth) cur.push(p);
    }
  }
  const ev = events.find((e) => !e.some((p) => p.name === "RECURRENCE-ID")) ?? events[0];
  if (!ev) return null;
  const get = (n: string) => ev.find((p) => p.name === n);
  const start = when(get("DTSTART"), text, fallbackTz);
  if (!start) return null;
  let end = when(get("DTEND"), text, fallbackTz);
  if (!end) {
    const d = duration(get("DURATION")?.value) ?? (start.allDay ? 86400_000 : 0);
    end = { ms: start.ms + d, date: isoDate(start.ms + d), allDay: start.allDay };
  }
  const organizer = get("ORGANIZER");
  return {
    method,
    uid: get("UID")?.value.trim() ?? "",
    sequence: Number(get("SEQUENCE")?.value ?? 0) || 0,
    summary: unescape(get("SUMMARY")?.value ?? ""),
    description: unescape(get("DESCRIPTION")?.value ?? ""),
    location: unescape(get("LOCATION")?.value ?? ""),
    start: start.ms,
    end: end.ms,
    all_day: start.allDay,
    start_date: start.allDay ? start.date : "",
    end_date: start.allDay ? end.date : "",
    organizer: organizer ? { name: unescape(organizer.params.CN ?? ""), email: mailto(organizer.value) } : null,
    attendees: ev
      .filter((p) => p.name === "ATTENDEE")
      .map((p) => ({
        name: unescape(p.params.CN ?? ""),
        email: mailto(p.value),
        response: PARTSTAT[(p.params.PARTSTAT ?? "NEEDS-ACTION").toUpperCase()] ?? "needsAction",
        ...(p.params.ROLE === "OPT-PARTICIPANT" && { optional: true }),
      })),
    rrule: get("RRULE")?.value ?? "",
    status: (get("STATUS")?.value ?? (method === "CANCEL" ? "CANCELLED" : "CONFIRMED")).toUpperCase(),
  };
}

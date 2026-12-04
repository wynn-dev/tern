import { type GEvent, fromGoogle } from "./calendar";
import { applyEvents, type CalendarInput, type Response, saveInvite, setCalendarAccount, setCalendarShown, setSeries, upsertCalendar } from "./calendar-db";
import { type Account, updateAccount } from "./db";
import { CALENDAR_SCOPES } from "./gmail";
import { expandRule } from "./rrule";

/**
 * The demo's calendars, around this week: each account's own, a subscribed iCloud feed (…@import.calendar.google.com),
 * a team calendar shared to read, a partner's shared as free/busy only, Dutch holidays, and the planning invite in the
 * work inbox, answerable, clashing with the dentist on the personal calendar. The studio account hasn't given Tern its
 * calendar, so the calendar asks.
 */

const H = 3600_000;

/**
 * The demo lives in Amsterdam, as its calendars say (time_zone below): its days and hours are Amsterdam's whatever
 * zone the server runs in, so the invite's mail, its card and the calendar agree on a phone there. A server in UTC
 * put the 10:00 meeting at 11:00 on the card while the mail still said 10:00.
 */
export const DEMO_TZ = "Europe/Amsterdam";
const fields = new Intl.DateTimeFormat("en-US", { timeZone: DEMO_TZ, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
/** The demo zone's wall clock at `ms`, as if it were UTC. */
const wallOf = (ms: number) => {
  const p = Object.fromEntries(fields.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
};
/** The moment the demo zone's clock reads this wall time (a UTC-coded wall time). */
const atWall = (wall: number) => {
  const guess = wall - (wallOf(wall) - wall);
  return wall - (wallOf(guess) - guess);
};
/** `day` (any moment of it) at h:m in the demo zone. */
const local = (day: number, h: number, m = 0) => {
  const d = new Date(wallOf(day));
  return atWall(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m));
};
/** Midnight `n` days after `ms`'s day, in the demo zone. */
const addDays = (ms: number, n: number) => {
  const d = new Date(wallOf(ms));
  return atWall(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));
};
const iso = (ms: number) => new Date(wallOf(ms)).toISOString().slice(0, 10);
/** 0 is Sunday, in the demo zone. */
const weekday = (ms: number) => new Date(wallOf(ms)).getUTCDay();
const monday = (now: number) => addDays(now, -((weekday(now) + 6) % 7));

/** The invite in the demo inbox is for the next working day, 10:00–11:00 in Amsterdam. */
export function demoInviteTime(now = Date.now()) {
  let day = addDays(now, 1);
  while ([0, 6].includes(weekday(day))) day = addDays(day, 1);
  return { start: local(day, 10), end: local(day, 11) };
}

/**
 * The invite's time as its mail words it, in the demo zone, from the time itself: Google's mail names the zone, so a
 * phone elsewhere still reads it right beside the card, which shows the phone's own time.
 */
export function demoInviteWords(t: { start: number; end: number }, f: "short" | "long" | "summary") {
  const date = new Intl.DateTimeFormat("en-GB", { timeZone: DEMO_TZ, ...(f === "short" ? { weekday: "short", day: "numeric", month: "short" } : { weekday: "long", day: "numeric", month: "long" }) } as const).format(t.start);
  const time = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone: DEMO_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
  const zone = new Intl.DateTimeFormat("en-GB", { timeZone: DEMO_TZ, timeZoneName: f === "short" ? "short" : "long" }).formatToParts(t.start).find((p) => p.type === "timeZoneName")?.value;
  if (f === "short") return `${date} ${time(t.start)} (${zone})`;
  // the summary, as Tern's AI writes one, in a phone's words: no zone
  return f === "summary" ? `${date} ${time(t.start)}–${time(t.end)}` : `${date} · ${time(t.start)} – ${time(t.end)} (${zone} - Amsterdam)`;
}

const PLAN_UID = "7kq0c4planning@google.com";

export function seedDemoCalendar(accounts: Account[], inviteMessageId: string | undefined, now = Date.now()) {
  const [personal, work] = accounts;
  const granted = ["https://www.googleapis.com/auth/gmail.modify", ...CALENDAR_SCOPES].join(" ");
  for (const a of [personal, work]) {
    updateAccount(a.id, { scopes: granted });
    setCalendarAccount(a.id, { status: "idle", error: null, synced_at: now });
  }
  const W = monday(now);
  const at = (i: number, h: number, m = 0) => ({ dateTime: new Date(local(addDays(W, i), h, m)).toISOString() });
  const day = (i: number) => ({ date: iso(addDays(W, i)) });
  const me = (a: Account, responseStatus: Response = "accepted") => ({ email: a.email, displayName: a.name, self: true, responseStatus });
  const priya = { email: "priya@northwind.io", displayName: "Priya Natarajan", organizer: true, responseStatus: "accepted" as Response };
  const dana = { email: "dana@northwind.io", displayName: "Dana Kim", responseStatus: "accepted" as Response };
  const team = [priya, dana, { email: "marco@northwind.io", displayName: "Marco Bianchi", responseStatus: "tentative" as Response, comment: "In Milan that week, will dial in if I can" }, { email: "li@northwind.io", displayName: "Li Wei", responseStatus: "needsAction" as Response }];

  // each series' rule, by its id, as Google lists it with the series
  const rules = new Map<string, string>([["standup", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"], ["yoga", "FREQ=WEEKLY;BYDAY=MO,WE"]]);
  const cal = (a: Account, c: Omit<CalendarInput, "account_id" | "description" | "time_zone" | "selected"> & { selected?: boolean; description?: string }, events: GEvent[]) => {
    upsertCalendar({ account_id: a.id, description: "", time_zone: "Europe/Amsterdam", selected: true, ...c });
    if (c.selected === false) setCalendarShown(a.id, c.id, false);
    applyEvents(a.id, c.id, events.flatMap((g) => fromGoogle(a.id, c.id, { status: "confirmed", iCalUID: `${g.id}@google.com`, ...g }) ?? []), []);
    for (const id of new Set(events.flatMap((g) => g.recurringEventId ?? []))) if (rules.has(id)) setSeries(a.id, c.id, id, [`RRULE:${rules.get(id)}`]);
  };
  /** A series' times from its rule, its first at `first`, as far ahead as a synced calendar holds them. */
  const series = (id: string, rule: string, first: { start: number; end: number; allDay?: boolean }, g: Omit<GEvent, "id" | "start" | "end">): GEvent[] => {
    rules.set(id, rule);
    const when = (ms: number) => (first.allDay ? { date: new Date(ms).toISOString().slice(0, 10) } : { dateTime: new Date(ms).toISOString(), timeZone: DEMO_TZ });
    return expandRule(rule, { ...first, allDay: !!first.allDay }, { to: now + 365 * 24 * H, timeZone: DEMO_TZ }).map((t) => ({
      ...g, id: `${id}_${new Date(t.start).toISOString().replace(/[-:]|\.\d+/g, "")}`, recurringEventId: id, iCalUID: `${id}@google.com`, start: when(t.start), end: when(t.end),
    }));
  };
  /** The UNTIL that ends a series on this day (any moment of it), in the demo zone, as Google Calendar writes one. */
  const until = (day: number) => new Date(local(day, 23, 59) + 59_000).toISOString().replace(/[-:]|\.\d+/g, "");

  // ---------- work ----------
  const standups: GEvent[] = [];
  for (let w = -1; w <= 2; w++)
    for (let i = 0; i < 5; i++)
      standups.push({
        id: `standup_${iso(addDays(W, w * 7 + i)).replace(/-/g, "")}`, recurringEventId: "standup", iCalUID: "standup@google.com", summary: "Standup",
        start: at(w * 7 + i, 9, 30), end: at(w * 7 + i, 9, 45), organizer: { email: dana.email, displayName: dana.displayName },
        attendees: [{ ...dana, organizer: true }, me(work), team[2]], hangoutLink: "https://meet.google.com/dmo-stnd-upx",
      });
  const plan = demoInviteTime(now);
  // every other week on Tuesday and Thursday, until early in the third month
  const review = series("review", `FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;UNTIL=${until(addDays(W, 9 * 7 + 3))}`, { start: local(addDays(W, -6), 11, 30), end: local(addDays(W, -6), 12, 15) }, {
    summary: "Design review", location: "Room 4.2", organizer: { email: work.email, self: true }, attendees: [{ ...me(work), organizer: true }, { email: priya.email, displayName: priya.displayName, responseStatus: "accepted" as Response }, { email: "eva@northwind.io", displayName: "Eva Lindqvist", responseStatus: "accepted" as Response }],
  });
  cal(work, { id: work.email, name: work.email, color: "#4986e7", access: "owner", kind: "primary", position: 0, default_reminders: [{ method: "popup", minutes: 10 }] }, [
    ...standups,
    ...review,
    {
      id: "plan", iCalUID: PLAN_UID, summary: "Search infra planning", start: { dateTime: new Date(plan.start).toISOString() }, end: { dateTime: new Date(plan.end).toISOString() },
      organizer: { email: priya.email, displayName: priya.displayName }, attendees: [...team, me(work, "needsAction")], location: "Room 4.2",
      hangoutLink: "https://meet.google.com/dmo-plan-ing", description: "Agenda\n1. Index sharding: where we landed\n2. Q1 capacity\n3. On-call rotation for the new cluster\n\nNotes: https://docs.northwind.io/search/planning-q1",
    },
    { id: "oneone", summary: "Dana / Sam", start: at(1, 14), end: at(1, 14, 30), attendees: [{ ...dana, organizer: true }, me(work)], hangoutLink: "https://meet.google.com/dmo-one-one" },
    { id: "latency", summary: "Latency review", location: "Room 4.2", start: at(2, 11), end: at(2, 12), attendees: [priya, dana, me(work)] },
    { id: "focus", summary: "Focus: index sharding", start: at(2, 13, 30), end: at(2, 15, 30), transparency: "transparent" },
    { id: "vendor", summary: "Vendor sync: Elastic", start: at(3, 16), end: at(3, 16, 45), attendees: [{ email: "am@elastic.co", displayName: "Jonas Berg", organizer: true, responseStatus: "accepted" as Response }, me(work, "declined")] },
    { id: "crit", summary: "Design crit", start: at(4, 15), end: at(4, 16), attendees: [{ email: "eva@northwind.io", displayName: "Eva Lindqvist", organizer: true, responseStatus: "accepted" as Response }, me(work, "tentative")] },
    { id: "qplan", summary: "Quarterly planning", location: "Big room", start: at(7, 10), end: at(7, 12), attendees: [priya, me(work)] },
    { id: "offsite", summary: "Offsite prep", start: at(9, 14), end: at(9, 15), attendees: [priya, dana, me(work)] },
  ]);
  cal(work, { id: "q2h3k9d8s7f6a5@import.calendar.google.com", name: "Climbing (iCloud)", color: "#42d692", access: "reader", kind: "subscribed", position: 1, description: "webcal://p52-caldav.icloud.com/published/2/…" }, [
    { id: "boulder", summary: "Bouldering", location: "Monk Amsterdam", start: at(1, 19), end: at(1, 21) },
    { id: "lead", summary: "Lead session", location: "Klimmuur Centraal", start: at(3, 19, 30), end: at(3, 21, 30) },
    { id: "outdoor", summary: "Outdoor day", location: "Freyr", start: at(5, 9), end: at(5, 17) },
    { id: "boulder2", summary: "Bouldering", location: "Monk Amsterdam", start: at(8, 19), end: at(8, 21) },
  ]);
  cal(work, { id: "northwind.io_oncall7f@group.calendar.google.com", name: "Search on-call", color: "#fa573c", access: "reader", kind: "shared", position: 2 }, [
    { id: "oc1", summary: "On call: Sam", start: day(0), end: day(3) },
    { id: "oc2", summary: "On call: Dana", start: day(3), end: day(7) },
    { id: "oc3", summary: "On call: Marco", start: day(7), end: day(10) },
  ]);

  // ---------- personal ----------
  const dentist = { start: plan.start + 0.5 * H, end: plan.start + 1.25 * H };
  // a series of your own (Monday and Wednesday mornings): edit or delete this time, or this one and every later one
  const yoga: GEvent[] = [];
  for (let w = -1; w <= 3; w++)
    for (const i of [0, 2])
      yoga.push({
        id: `yoga_${iso(addDays(W, w * 7 + i)).replace(/-/g, "")}`, recurringEventId: "yoga", iCalUID: "yoga@google.com", summary: "Yoga",
        location: "De Nieuwe Yogaschool", start: at(w * 7 + i, 7, 30), end: at(w * 7 + i, 8, 30),
      });
  // the month's third Thursday, from this month's
  let thursday = addDays(W, 1 - Number(iso(W).slice(8)));
  while (weekday(thursday) !== 4) thursday = addDays(thursday, 1);
  const third = addDays(thursday, 14);
  const club = series("bookclub", "FREQ=MONTHLY;BYDAY=3TH", { start: local(third, 19, 30), end: local(third, 21, 30) }, { summary: "Book club", location: "Boekhandel Pantheon" });
  cal(personal, { id: personal.email, name: personal.email, color: "#9a9cff", access: "owner", kind: "primary", position: 0, default_reminders: [{ method: "popup", minutes: 30 }] }, [
    ...yoga,
    ...club,
    { id: "dentist", summary: "Dentist", location: "Tandartspraktijk Jordaan", start: { dateTime: new Date(dentist.start).toISOString() }, end: { dateTime: new Date(dentist.end).toISOString() } },
    { id: "dinner", summary: "Dinner at Ana's", location: "Ana's place", start: at(4, 19, 30), end: at(4, 22) },
    { id: "run", summary: "Run club", location: "Vondelpark", start: at(5, 8, 30), end: at(5, 9, 30) },
    { id: "brunch", summary: "Brunch with Noor & Ana", start: at(6, 11), end: at(6, 13) },
    // overnight: the agenda says when it starts on Friday and when it ends on Saturday
    { id: "nighttrain", summary: "Night train to Vienna", location: "Amsterdam Centraal, platform 14b", start: at(4, 22, 45), end: at(5, 9, 30) },
    { id: "lisbon", summary: "Flight to Lisbon", location: "AMS → LIS, TP 671", start: at(10, 7, 15), end: at(10, 10, 5) },
  ]);
  cal(personal, { id: "fam8s0d7f6g5h4@group.calendar.google.com", name: "Family", color: "#f691b2", access: "writer", kind: "shared", position: 1 }, [
    ...series("mom", "FREQ=YEARLY", { start: Date.parse(`${iso(addDays(W, 6))}T00:00:00Z`), end: Date.parse(`${iso(addDays(W, 7))}T00:00:00Z`), allDay: true }, { summary: "Mom's birthday", transparency: "transparent" }),
    { id: "noor", summary: "Pick up Noor", start: at(4, 16, 30), end: at(4, 17) },
  ]);
  const y = Number(iso(now).slice(0, 4));
  cal(personal, { id: "en.dutch#holiday@group.v.calendar.google.com", name: "Holidays in the Netherlands", color: "#16a765", access: "reader", kind: "holiday", position: 2 }, [
    [`${y}-12-05`, "Sinterklaas"], [`${y}-12-25`, "Christmas Day"], [`${y}-12-26`, "Boxing Day"], [`${y + 1}-01-01`, "New Year's Day"], [`${y + 1}-04-27`, "King's Day"],
  ].map(([d, summary], i) => ({ id: `hol${i}`, summary, start: { date: d }, end: { date: iso(addDays(atWall(Date.parse(`${d}T12:00Z`)), 1)) }, transparency: "transparent" })));
  // shared as free/busy only: Google sends times and nothing else
  cal(personal, { id: "jordan.lee@gmail.com", name: "Jordan Lee", color: "#ffad46", access: "freeBusyReader", kind: "shared", position: 3 }, [
    { id: "jb1", start: at(2, 12), end: at(2, 13) },
    { id: "jb2", start: at(3, 15), end: at(3, 16, 30) },
    { id: "jb3", start: at(4, 9), end: at(4, 12) },
  ]);
  cal(personal, { id: "ana.travel9@group.calendar.google.com", name: "Ana's travel", color: "#cd74e6", access: "reader", kind: "shared", position: 4, selected: false }, [
    { id: "ana1", summary: "Ana in Lisbon", start: day(9), end: day(13) },
  ]);

  // the invite in the work inbox, as Google sends it
  if (inviteMessageId) saveInvite(work.id, inviteMessageId, inviteIcs(plan, work));
}

function inviteIcs(t: { start: number; end: number }, me: Account) {
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, "");
  return [
    "BEGIN:VCALENDAR", "PRODID:-//Google Inc//Google Calendar 70.9054//EN", "VERSION:2.0", "CALSCALE:GREGORIAN", "METHOD:REQUEST", "BEGIN:VEVENT",
    `DTSTART:${stamp(t.start)}`, `DTEND:${stamp(t.end)}`, "ORGANIZER;CN=Priya Natarajan:mailto:priya@northwind.io", `UID:${PLAN_UID}`,
    "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Priya Natarajan:mailto:priya@northwind.io",
    "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Dana Kim:mailto:dana@northwind.io",
    "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=TENTATIVE;CN=Marco Bianchi:mailto:marco@northwind.io",
    "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;CN=Li Wei:mailto:li@northwind.io",
    `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;CN=${me.name}:mailto:${me.email}`,
    "SUMMARY:Search infra planning", "LOCATION:Room 4.2", "SEQUENCE:0", "STATUS:CONFIRMED", "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
}

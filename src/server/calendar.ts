import {
  type Access, type Attendee, type CalEvent, type Calendar, type CalendarKind, type Reminder, type Reminders, type Response,
  applyEvents, calendarAccount, eventsBetween, eventsBySeries, eventsByUid, getCalendar, getEvent, getInviteRow, keepCalendars, listCalendars,
  replaceEvents, ruleOf, saveInvite, seriesRules, seriesWithoutRules, setCalendarAccount, setCalendarSync, setSelfResponse, setSeries, upsertCalendar, deleteCalendar,
} from "./calendar-db";
import { getAccount, listAccounts, threadMessages, updateAccount, type Message } from "./db";
import { events } from "./events";
import { b64url, type GmailMessage, type GmailPart } from "./mime";
import { calendarGranted, gmail, GmailError, googleApi, inBackground, type Quota, service } from "./gmail";
import { type IcsEvent, parseIcs } from "./ics";
import { expandRule, ruleProblem, untilMs } from "./rrule";

/**
 * The Calendar API's per-user limit is a few hundred queries a minute, with each call costing one. Tern keeps to 300,
 * with a few in hand for what you do (an answer to an invite, a new event). minuteMs is there for tests.
 */
export const calendarQuota: Quota = { unitsPerMinute: 300, burst: 20, minuteMs: 60_000 };
export const CALENDAR_LIMITED = "Google Calendar is rate-limiting Tern, catching up";
const CAL = service("Google Calendar", calendarQuota, CALENDAR_LIMITED);

const BASE = "https://www.googleapis.com/calendar/v3";
const enc = encodeURIComponent;

type GDate = { date?: string; dateTime?: string; timeZone?: string };
type GAttendee = { email?: string; displayName?: string; responseStatus?: Response; comment?: string; self?: boolean; organizer?: boolean; optional?: boolean; resource?: boolean };
export type GEvent = {
  id: string; status?: string; iCalUID?: string; recurringEventId?: string; summary?: string; description?: string; location?: string;
  start?: GDate; end?: GDate; transparency?: string; organizer?: { email?: string; displayName?: string; self?: boolean };
  attendees?: GAttendee[]; recurrence?: string[]; originalStartTime?: GDate; htmlLink?: string; hangoutLink?: string; colorId?: string; updated?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] }; reminders?: Reminders;
};
export type GCalendar = {
  id: string; summary?: string; summaryOverride?: string; description?: string; backgroundColor?: string; accessRole: Access;
  primary?: boolean; selected?: boolean; hidden?: boolean; deleted?: boolean; timeZone?: string; defaultReminders?: Reminder[];
};
type Page<T> = { items?: T[]; nextPageToken?: string; nextSyncToken?: string };
/** Who Google emails about a change: everyone, no one, or only guests on other calendar apps (Google's own see it). */
type SendUpdates = "all" | "none" | "externalOnly";

const call = <T>(a: string, path: string, init?: Parameters<typeof googleApi>[4]) => googleApi<T>(CAL, a, `${BASE}/${path}`, 1, init);

export const gcal = {
  calendarList: (a: string, q: { syncToken?: string; pageToken?: string }) =>
    call<Page<GCalendar>>(a, "users/me/calendarList", { query: { maxResults: "250", showHidden: "true", ...q } }),
  events: (a: string, cal: string, q: { syncToken?: string; pageToken?: string; timeMin?: string; timeMax?: string; iCalUID?: string; singleEvents?: "false" }) =>
    call<Page<GEvent>>(a, `calendars/${enc(cal)}/events`, {
      // instances of a repeating event, each with its own times; an incremental page includes the deleted ones
      query: { maxResults: "2500", singleEvents: q.iCalUID ? undefined : "true", ...q },
    }),
  get: (a: string, cal: string, id: string) => call<GEvent>(a, `calendars/${enc(cal)}/events/${enc(id)}`),
  /** Guests are told of a change, as Google Calendar tells them; "none" for what's yours alone (your alerts). */
  patch: (a: string, cal: string, id: string, body: Partial<GEvent>, sendUpdates: SendUpdates = "all") =>
    call<GEvent>(a, `calendars/${enc(cal)}/events/${enc(id)}`, { method: "PATCH", body: JSON.stringify(body), query: { sendUpdates } }),
  insert: (a: string, cal: string, body: Partial<GEvent>, sendUpdates: SendUpdates = "none") =>
    call<GEvent>(a, `calendars/${enc(cal)}/events`, { method: "POST", body: JSON.stringify(body), query: { sendUpdates } }),
  /** Guests are told, as Google Calendar tells them: an instance's id takes that one time, a series' id the whole of it. */
  delete: (a: string, cal: string, id: string) =>
    call<void>(a, `calendars/${enc(cal)}/events/${enc(id)}`, { method: "DELETE", query: { sendUpdates: "all" } }),
  /** A repeating event's times, each with its own id and the start it had in the series (originalStartTime). */
  instances: (a: string, cal: string, id: string, q: { timeMin?: string; timeMax?: string; pageToken?: string; showDeleted?: "true" }) =>
    call<Page<GEvent>>(a, `calendars/${enc(cal)}/events/${enc(id)}/instances`, { query: { maxResults: "2500", ...q } }),
};

/** Google's event palette (colorId → colour); an event without one takes its calendar's. */
const EVENT_COLORS: Record<string, string> = {
  "1": "#7986cb", "2": "#33b679", "3": "#8e24aa", "4": "#e67c73", "5": "#f6bf26", "6": "#f4511e",
  "7": "#039be5", "8": "#616161", "9": "#3f51b5", "10": "#0b8043", "11": "#d50000",
};

export function calendarKind(c: Pick<GCalendar, "id" | "primary" | "accessRole">): CalendarKind {
  if (c.primary) return "primary";
  if (c.id.endsWith("@import.calendar.google.com")) return "subscribed";
  if (c.id.includes("#holiday@")) return "holiday";
  if (c.id.includes("#contacts@") || c.id.includes("#birthday")) return "birthdays";
  return c.accessRole === "owner" ? "own" : "shared";
}

export const writable = (c: Pick<Calendar, "access">) => c.access === "owner" || c.access === "writer";

const dayStart = (d: string) => Date.parse(`${d}T00:00:00Z`);

/**
 * Who "you" are on a calendar's copy of an event. Google marks as `self` the owner of the calendar the copy is on, so on
 * someone else's shared calendar that's them: only on the account's primary calendar is `self` you; elsewhere it's your address.
 * Your answer lives on your primary calendar's copy alone: a copy on any other calendar shows who's coming, you among them,
 * but has nothing for you to answer (it's someone else's, and often one you can only read).
 */
export type Me = { email: string; primary: boolean };
export function whoAmI(accountId: string, calendarId: string): Me {
  const email = getAccount(accountId)?.email.toLowerCase() ?? "";
  return { email, primary: calendarId === "primary" || calendarId.toLowerCase() === email || getCalendar(accountId, calendarId)?.kind === "primary" };
}
export const isMe = (a: { email?: string; self?: boolean }, me: Me) => (!!a.self && me.primary) || (!!me.email && a.email?.toLowerCase() === me.email);

export function fromGoogle(accountId: string, calendarId: string, g: GEvent, me: Me = whoAmI(accountId, calendarId)): CalEvent | null {
  if (!g.start || (!g.start.date && !g.start.dateTime)) return null;
  const allDay = !!g.start.date;
  const start = allDay ? dayStart(g.start.date!) : Date.parse(g.start.dateTime!);
  const end = allDay ? dayStart(g.end?.date ?? g.start.date!) : Date.parse(g.end?.dateTime ?? g.start.dateTime!);
  const attendees = attendeesOf(g.attendees, me);
  return {
    account_id: accountId, calendar_id: calendarId, id: g.id, ical_uid: g.iCalUID ?? "", recurring_id: g.recurringEventId ?? null,
    summary: g.summary ?? "", description: g.description ?? "", location: g.location ?? "",
    start, end: Math.max(end, start), all_day: allDay ? 1 : 0, start_date: g.start.date ?? "", end_date: allDay ? (g.end?.date ?? g.start.date!) : "",
    status: g.status ?? "confirmed", busy: g.transparency === "transparent" ? 0 : 1,
    organizer: g.organizer?.email ? { name: g.organizer.displayName ?? "", email: g.organizer.email.toLowerCase() } : null,
    self_response: me.primary ? (attendees.find((a) => a.self)?.response ?? null) : null, attendees,
    link: g.htmlLink ?? "", meet: g.hangoutLink ?? g.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? "",
    color: g.colorId ? (EVENT_COLORS[g.colorId] ?? null) : null, updated: g.updated ? Date.parse(g.updated) : 0,
    reminders: g.reminders ? remindersOf(g.reminders) : null,
    rrule: ruleOf(g.recurrence),
  };
}

/** Google's guests as Tern lists them: people (not rooms), with their answers, and you marked. */
function attendeesOf(list: GAttendee[] | undefined, me: Me): Attendee[] {
  return (list ?? []).filter((a) => !a.resource && a.email).map((a) => ({
    name: a.displayName ?? "", email: a.email!.toLowerCase(), response: a.responseStatus ?? "needsAction",
    ...(isMe(a, me) && { self: true }), ...(a.organizer && { organizer: true }), ...(a.optional && { optional: true }),
    ...(a.comment?.trim() && { comment: a.comment.trim() }),
  }));
}

const remindersOf = (r: Reminders): Reminders => ({ useDefault: !!r.useDefault, ...(!r.useDefault && { overrides: (r.overrides ?? []).map((o) => ({ method: o.method, minutes: o.minutes })) }) });

// ---------- errors Google sends that mean something here ----------

const reasons = (e: GmailError) => {
  const b = e.body as { error?: { errors?: { reason?: string }[]; details?: { reason?: string }[]; status?: string } } | undefined;
  return [...(b?.error?.errors ?? []), ...(b?.error?.details ?? [])].map((x) => x?.reason ?? "").concat(b?.error?.status ?? "");
};
/** The token doesn't carry the calendar scope after all (it was revoked, or unticked on the consent screen). */
const noScope = (e: unknown) =>
  e instanceof GmailError && e.status === 403 && reasons(e).some((r) => /insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/.test(r));
/** The Calendar API isn't turned on in the person's Google Cloud project. */
const apiOff = (e: unknown) => e instanceof GmailError && e.status === 403 && reasons(e).some((r) => /accessNotConfigured|SERVICE_DISABLED/.test(r));
export const API_OFF = "Turn on the Google Calendar API in your Google Cloud project (APIs & Services → Library). Tern picks it up by itself.";

export class CalendarError extends Error {
  constructor(message: string, public status: 400 | 404 | 409 | 429 | 502 = 400) {
    super(message);
  }
}

/**
 * Google refusing an event you add, change or delete, in words a person can act on: its own are terse ("Forbidden",
 * "Invalid attendee email.") or meant for sync ("rate-limiting Tern, catching up"). Anything else passes as it was.
 */
export function googleRefused(e: unknown, what: "add" | "change" | "delete"): unknown {
  if (e instanceof TypeError || (e instanceof Error && /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|Unable to connect/i.test(e.message) && !(e instanceof GmailError)))
    return new CalendarError("Tern couldn't reach Google. Check that the computer running Tern is online, then try again.", 502);
  if (!(e instanceof GmailError)) return e;
  if (e.rateLimited || reasons(e).some((r) => /quotaExceeded|rateLimitExceeded|userRateLimitExceeded/.test(r)))
    return new CalendarError("Google Calendar is limiting how many changes Tern can make just now. Try again in a few minutes.", 429);
  if (apiOff(e)) return new CalendarError(API_OFF, 409);
  if (noScope(e)) return new CalendarError("Google no longer lets Tern change this calendar. Allow calendar access again in Tern on your computer.", 409);
  if (e.status === 404 || e.status === 410) return new CalendarError("This event isn't on Google Calendar any more. It was probably deleted somewhere else.", 404);
  if (e.status === 403) return new CalendarError(`Google won't let you ${what} events on this calendar.`, 409);
  if (e.status === 400 && /attendee|email/i.test(e.message)) return new CalendarError("Google didn't accept one of the guests' addresses. Check them and try again.");
  if (e.status >= 500) return new CalendarError("Google Calendar isn't answering just now. Try again in a minute.", 502);
  return e;
}

// ---------- sync ----------

/**
 * The window a calendar's first sync fetches; after that, sync tokens bring every change, wherever it falls. A
 * repeating event's instances only reach as far as the window, so it moves on: once it's less than
 * FUTURE_DAYS - EXTEND_DAYS ahead, the instances up to FUTURE_DAYS out are fetched (the sync token stays).
 */
const PAST_DAYS = 60;
const FUTURE_DAYS = 365;
const EXTEND_DAYS = 30;
const DAY_MS = 86400_000;
/** A calendar Google gives no sync token for is fetched whole, at most this often. */
const REFETCH_MS = 15 * 60_000;

const running = new Map<string, Promise<void>>();
const emit = (accountId: string) => events.emit({ type: "calendar", accountId });

async function pages<T>(fetch: (pageToken?: string) => Promise<Page<T>>) {
  const items: T[] = [];
  let pageToken: string | undefined, syncToken: string | undefined;
  do {
    const p = await fetch(pageToken);
    items.push(...(p.items ?? []));
    pageToken = p.nextPageToken;
    syncToken = p.nextSyncToken ?? syncToken;
  } while (pageToken);
  return { items, syncToken };
}

async function syncList(accountId: string) {
  const state = calendarAccount(accountId);
  let r: Awaited<ReturnType<typeof pages<GCalendar>>>;
  let full = !state.list_token;
  try {
    r = await pages((pageToken) => gcal.calendarList(accountId, { syncToken: state.list_token ?? undefined, pageToken }));
  } catch (e) {
    // the token expired: ask for the whole list
    if (!(e instanceof GmailError && e.status === 410)) throw e;
    full = true;
    r = await pages((pageToken) => gcal.calendarList(accountId, { pageToken }));
  }
  const position = new Map(listCalendars(accountId).map((c, i) => [c.id, i]));
  r.items.forEach((c, i) => {
    if (c.deleted) return deleteCalendar(accountId, c.id);
    upsertCalendar({
      account_id: accountId, id: c.id, name: c.summaryOverride || c.summary || c.id, description: c.description ?? "",
      color: c.backgroundColor ?? "#9e9e9e", access: c.accessRole, kind: calendarKind(c), time_zone: c.timeZone ?? "",
      default_reminders: (c.defaultReminders ?? []).map((r) => ({ method: r.method, minutes: r.minutes })),
      position: full ? i : (position.get(c.id) ?? position.size + i),
      // on in Tern if it's ticked in Google Calendar; a hidden one (taken off the list there) starts off
      selected: c.selected !== false && !c.hidden,
    });
  });
  if (full) keepCalendars(accountId, r.items.filter((c) => !c.deleted).map((c) => c.id));
  setCalendarAccount(accountId, { list_token: r.syncToken ?? null });
}

const iso = (ms: number) => new Date(ms).toISOString();
const live = (accountId: string, calId: string, items: GEvent[]) => {
  const me = whoAmI(accountId, calId);
  return items.filter((g) => g.status !== "cancelled").flatMap((g) => fromGoogle(accountId, calId, g, me) ?? []);
};

async function fullEvents(accountId: string, cal: Calendar) {
  const now = Date.now();
  const from = now - PAST_DAYS * DAY_MS;
  const horizon = now + FUTURE_DAYS * DAY_MS;
  const r = await pages((pageToken) => gcal.events(accountId, cal.id, { pageToken, timeMin: iso(from), timeMax: iso(horizon) }));
  // the same again as Google keeps it: each repeating event once, with its rule (its times above have none), and the
  // one-off events beyond the window (a wedding next year); a repeating one's times come as the window moves
  const whole = await pages((pageToken) => gcal.events(accountId, cal.id, { pageToken, timeMin: iso(from), singleEvents: "false" }));
  const rules = new Map(whole.items.filter((g) => g.recurrence?.length && g.status !== "cancelled").map((g) => [g.id, g.recurrence!]));
  const seen = new Set(r.items.map((g) => g.id));
  const far = whole.items.filter((g) => !g.recurrence?.length && !seen.has(g.id));
  replaceEvents(accountId, cal.id, [...live(accountId, cal.id, r.items), ...live(accountId, cal.id, far)], rules);
  setCalendarSync(accountId, cal.id, { sync_token: r.syncToken ?? null, window_to: horizon, synced_at: Date.now(), error: null });
  await fetchRules(accountId, cal.id, seriesWithoutRules(accountId, cal.id));
}

/**
 * These series' rules, from Google, one call each: for a series whose times changed (its rule may have), or one Tern has
 * times of and no rule for. One that's gone, or no longer repeats, keeps none.
 */
async function fetchRules(accountId: string, calId: string, ids: Iterable<string>) {
  for (const id of new Set(ids)) {
    const g = await gcal.get(accountId, calId, id).catch((e) => {
      if (e instanceof GmailError && (e.status === 404 || e.status === 410)) return null;
      throw e;
    });
    setSeries(accountId, calId, id, g && g.status !== "cancelled" ? g.recurrence : null);
  }
}

/** Move the window on: the instances of repeating events between where it ended and FUTURE_DAYS from now. */
async function extendWindow(accountId: string, cal: Calendar, from: number) {
  const horizon = Date.now() + FUTURE_DAYS * DAY_MS;
  const r = await pages((pageToken) => gcal.events(accountId, cal.id, { pageToken, timeMin: iso(from), timeMax: iso(horizon) }));
  applyEvents(accountId, cal.id, live(accountId, cal.id, r.items), []);
  setCalendarSync(accountId, cal.id, { window_to: horizon });
  await fetchRules(accountId, cal.id, seriesWithoutRules(accountId, cal.id));
  return r.items.length > 0;
}

async function syncEvents(accountId: string, cal: Calendar, force: boolean) {
  const row = getCalendar(accountId, cal.id);
  const token = row?.sync_token;
  if (!token) {
    if (!force && row?.synced_at && Date.now() - row.synced_at < REFETCH_MS) return false;
    await fullEvents(accountId, cal);
    return true;
  }
  let r: Awaited<ReturnType<typeof pages<GEvent>>>;
  try {
    r = await pages((pageToken) => gcal.events(accountId, cal.id, { syncToken: token, pageToken }));
  } catch (e) {
    // 410 Gone: the token expired (or Google wants a fresh start); fetch the calendar whole again
    if (e instanceof GmailError && e.status === 410) {
      await fullEvents(accountId, cal);
      return true;
    }
    throw e;
  }
  const gone = r.items.filter((g) => g.status === "cancelled").map((g) => g.id);
  applyEvents(accountId, cal.id, live(accountId, cal.id, r.items), gone);
  setCalendarSync(accountId, cal.id, { sync_token: r.syncToken ?? token, synced_at: Date.now(), error: null });
  // times of a series changed: its rule may have too (a new end, another day); a busy-only calendar shows no series
  await fetchRules(accountId, cal.id, r.items.flatMap((g) => g.recurringEventId ?? []));
  const windowTo = row.window_to ?? 0;
  const extended = windowTo < Date.now() + (FUTURE_DAYS - EXTEND_DAYS) * DAY_MS && (await extendWindow(accountId, cal, windowTo || Date.now()));
  return r.items.length > 0 || extended;
}

/**
 * Sync one account's calendar list and every calendar on it (shown or not, so turning one on is instant).
 * Never touches the mail side: an account that hasn't granted the calendar is skipped, and calendar trouble stays here.
 */
export function syncCalendar(accountId: string, opts: { force?: boolean } = {}): Promise<void> {
  const existing = running.get(accountId);
  if (existing) return existing;
  // checked before it counts as running: one that ends here leaves nothing behind, so allowing the calendar later syncs
  const acc = getAccount(accountId);
  if (!acc?.token || !calendarGranted(acc.scopes)) return Promise.resolve();
  const p = (async () => {
    const first = !calendarAccount(accountId).synced_at;
    if (first) {
      setCalendarAccount(accountId, { status: "syncing", error: null });
      emit(accountId);
    }
    const limited = () => {
      if (calendarAccount(accountId).status === "limited") return;
      setCalendarAccount(accountId, { status: "limited", error: CALENDAR_LIMITED });
      emit(accountId);
    };
    try {
      let changed = first;
      await inBackground(async () => {
        await syncList(accountId);
        for (const cal of listCalendars(accountId)) {
          try {
            if (await syncEvents(accountId, cal, !!opts.force)) changed = true;
          } catch (e) {
            if (!(e instanceof GmailError) || e.rateLimited || e.status === 401 || noScope(e) || apiOff(e)) throw e;
            // one calendar Google won't serve (a feed that broke, one unshared since) doesn't stop the others
            setCalendarSync(accountId, cal.id, { error: e.message, synced_at: Date.now() });
            console.error(`[calendar] ${acc.email} ${cal.name}: ${e.message}`);
          }
        }
      }, limited);
      setCalendarAccount(accountId, { status: "idle", error: null, synced_at: Date.now() });
      if (changed || first) emit(accountId);
    } catch (e) {
      // the account was removed while it synced (its calendars went with it): nothing left to tell
      if (!getAccount(accountId)) return;
      if (e instanceof GmailError && e.rateLimited) return limited();
      if (noScope(e)) {
        // ask again rather than fail: drop the calendar from what the account granted
        updateAccount(accountId, { scopes: (acc.scopes ?? "").split(/\s+/).filter((s) => !s.includes("/auth/calendar")).join(" ") });
        setCalendarAccount(accountId, { status: "idle", error: null });
      } else {
        const msg = apiOff(e) ? API_OFF : e instanceof Error ? e.message : String(e);
        console.error(`[calendar] ${acc.email}: ${msg}`);
        setCalendarAccount(accountId, { status: "error", error: msg });
      }
      emit(accountId);
    } finally {
      running.delete(accountId);
    }
  })().catch((e) => {
    // never a rejection: callers fire and forget, and an unhandled one would end the server
    console.error(`[calendar] ${acc.email}: ${e instanceof Error ? e.message : e}`);
  });
  running.set(accountId, p);
  return p;
}

export function syncAllCalendars(force = false) {
  return Promise.all(listAccounts().filter((a) => a.token && calendarGranted(a.scopes)).map((a) => syncCalendar(a.id, { force })));
}

let lastNudge = 0;
/** Someone opened the calendar or came back to the tab: sync now, at most every 15 s. */
export function calendarSoon() {
  if (Date.now() - lastNudge < 15_000) return false;
  lastNudge = Date.now();
  void syncAllCalendars();
  return true;
}

/** Calendars change less than mail: once a minute is plenty, with a nudge whenever the calendar is looked at. */
export function startCalendarLoop() {
  void syncAllCalendars();
  return setInterval(() => void syncAllCalendars(), 60_000);
}

// ---------- what you do: answer an invite, add an event ----------

/** Answer as yourself on an event (the whole series, for a repeating one) and tell the organizer, as Google Calendar does. */
/**
 * Your answer to an event on Google Calendar, which tells the organizer. `note` goes with it, as Google Calendar's
 * "RSVP with note" does: a word to the organizer, shown by your name on the guest list ("" takes one back; absent,
 * whatever note there was stays).
 */
export async function respond(accountId: string, calendarId: string, eventId: string, response: Response, demo = false, note?: string) {
  const acc = getAccount(accountId);
  if (!acc) throw new CalendarError("No such account", 404);
  const local = getEvent(accountId, calendarId, eventId);
  if (!whoAmI(accountId, calendarId).primary) {
    // a copy on someone else's calendar: your answer goes on your own calendar's copy of the same meeting
    const own = local?.ical_uid ? eventsByUid(accountId, local.ical_uid).find((c) => whoAmI(accountId, c.calendar_id).primary) : undefined;
    if (!own) throw new CalendarError("This copy is on a calendar that isn't yours, and the meeting isn't on your own, so there's nothing for you to answer.");
    return respond(accountId, own.calendar_id, own.id, response, demo, note);
  }
  const series = local?.recurring_id ?? eventId;
  if (demo) {
    if (!local) throw new CalendarError("No such event", 404);
    setSelfResponse(accountId, calendarId, series, response, note === undefined ? undefined : local.attendees.map((a) => (a.self ? withNote({ ...a, response }, note) : a)));
    emit(accountId);
    return;
  }
  if (!calendarGranted(acc.scopes)) throw new CalendarError(`Allow Tern to use ${acc.email}'s calendar first.`, 409);
  const g = await gcal.get(accountId, calendarId, series);
  const me = whoAmI(accountId, calendarId);
  const attendees = g.attendees ?? [];
  const i = attendees.findIndex((a) => isMe(a, me));
  if (i < 0) throw new CalendarError("You're not on this event's guest list, so there's nothing to answer.");
  const next = attendees.map((a, j) => (j === i ? { ...a, responseStatus: response, ...(note !== undefined && { comment: note.trim() }) } : a));
  const saved = await gcal.patch(accountId, calendarId, series, { attendees: next });
  const mine = fromGoogle(accountId, calendarId, saved);
  // Google has the answer now: what's left only puts it in SQLite, where the calendar has to be already
  const known = !!getCalendar(accountId, calendarId);
  if (local || saved.recurrence?.length) setSelfResponse(accountId, calendarId, series, response, mine?.attendees);
  // not synced yet (an invite that just came): keep it now, so the answer shows at once
  else if (known && mine && saved.status !== "cancelled") applyEvents(accountId, calendarId, [mine], []);
  // a repeating one's instances, or an event on a calendar Tern hasn't listed yet, come with the next sync
  if (!local && (saved.recurrence?.length || !known)) void syncCalendar(accountId, { force: true });
  emit(accountId);
}

/** An attendee with your note on it, or none (an empty one). */
const withNote = (a: Attendee, note: string): Attendee => {
  const { comment: _, ...rest } = a;
  return note.trim() ? { ...rest, comment: note.trim() } : rest;
};

export type NewEvent = {
  accountId: string; calendarId: string; summary: string; start: number; end: number; allDay?: boolean;
  /** For all-day events, the first and last day (YYYY-MM-DD), end inclusive. */
  startDate?: string; endDate?: string; location?: string; description?: string; timeZone?: string;
  /** Who's invited, by address or as { email, name } (you aside): Google sends each an invitation. */
  guests?: (string | Guest)[];
  /** Alerts, in minutes before the start (all day: before its midnight); left out, the calendar's own. */
  alerts?: number[];
  /** How it repeats, as an RRULE without "RRULE:" ("FREQ=WEEKLY;INTERVAL=2;UNTIL=20270305T225959Z"); "" or left out: it doesn't. */
  repeat?: string;
};

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
export type Guest = { email: string; name?: string };
/**
 * The guests asked for: each once, by a lower-case address, with the name they were picked by (Google shows it until
 * the guest's own account names them).
 */
export function guestList(v: unknown): Guest[] {
  if (!Array.isArray(v)) throw new CalendarError("Guests are a list of email addresses");
  const out: Guest[] = [];
  for (const x of v) {
    const o: { email?: unknown; name?: unknown } = x && typeof x === "object" ? x : { email: x };
    const typed = String(o.email ?? "").trim();
    const email = typed.toLowerCase();
    if (!EMAIL.test(email)) throw new CalendarError(`“${typed}” isn't an email address`);
    const name = typeof o.name === "string" ? o.name.trim().slice(0, 200) : "";
    if (!out.some((g) => g.email === email)) out.push(name ? { email, name } : { email });
  }
  if (out.length > 100) throw new CalendarError("Invite at most 100 guests from Tern");
  return out;
}
const attendee = (g: Guest): GAttendee => ({ email: g.email, ...(g.name && { displayName: g.name }) });

/** Alerts asked for, as minutes before (up to 4 weeks, as Google allows), soonest last, each once; at most 5. */
export function alertList(v: unknown): number[] {
  if (!Array.isArray(v)) throw new CalendarError("Alerts are a list of minutes");
  const out = [...new Set(v.map(Number))].sort((a, b) => b - a);
  if (out.some((m) => !Number.isInteger(m) || m < 0 || m > 40320)) throw new CalendarError("An alert is up to four weeks before the event");
  if (out.length > 5) throw new CalendarError("An event takes at most 5 alerts");
  return out;
}
/** The reminders that give these alerts, any email reminders Google already had kept alongside; null: the calendar's own. */
export const remindersFor = (alerts: number[] | null, had?: Reminders | null): Reminders =>
  alerts === null ? { useDefault: true } : { useDefault: false, overrides: [...(had?.overrides ?? []).filter((o) => o.method !== "popup"), ...alerts.map((minutes) => ({ method: "popup", minutes }))] };
const sameReminders = (a: Reminders | null, b: Reminders) => JSON.stringify(a ?? { useDefault: true }) === JSON.stringify(b);

/** A repeat asked for, checked: "" for none. */
export function repeatRule(v: unknown): string {
  if (v === "" || v === null) return "";
  if (typeof v !== "string") throw new CalendarError("Repeat is a rule, like FREQ=WEEKLY");
  const problem = ruleProblem(v.trim());
  if (problem) throw new CalendarError(problem);
  return v.trim().replace(/^RRULE:/i, "").toUpperCase();
}
/** Google's recurrence lines for a rule, any EXDATE or RDATE the series had kept; none for "". */
const recurrenceFor = (rule: string, had: string[] = []) => (rule ? [`RRULE:${rule}`, ...had.filter((l) => !/^RRULE:/i.test(l))] : []);
/** The repeat has to end after the event starts, or Google makes an event with no times at all. */
function repeatEndsAfter(rule: string, start: number) {
  const until = /(?:^|;)UNTIL=([^;]+)/.exec(rule)?.[1];
  if (until && untilMs(until) < start) throw new CalendarError("The repeat has to end after the event starts");
}

const nextDay = (d: string) => new Date(dayStart(d) + 86400_000).toISOString().slice(0, 10);

/** When an event is, as Google takes it: all-day ones by their days (the last one inclusive here), the others by their times. */
function whenBody(e: Pick<NewEvent, "allDay" | "start" | "end" | "startDate" | "endDate" | "timeZone">): Required<Pick<GEvent, "start" | "end">> {
  if (e.allDay) {
    if (!e.startDate || !/^\d{4}-\d\d-\d\d$/.test(e.startDate) || (e.endDate && !/^\d{4}-\d\d-\d\d$/.test(e.endDate))) throw new CalendarError("All-day events need a day");
    const last = e.endDate && e.endDate >= e.startDate ? e.endDate : e.startDate;
    return { start: { date: e.startDate }, end: { date: nextDay(last) } };
  }
  if (!Number.isFinite(e.start) || !Number.isFinite(e.end)) throw new CalendarError("The event needs a start and an end");
  if (e.end <= e.start) throw new CalendarError("The event has to end after it starts");
  const timeZone = e.timeZone || undefined;
  return { start: { dateTime: new Date(e.start).toISOString(), timeZone }, end: { dateTime: new Date(e.end).toISOString(), timeZone } };
}

export async function createEvent(e: NewEvent, demo = false): Promise<CalEvent> {
  const cal = getCalendar(e.accountId, e.calendarId);
  if (!cal) throw new CalendarError("No such calendar", 404);
  if (!writable(cal)) throw new CalendarError(`${cal.name} is view-only: you can see its events but not add to it.`);
  const summary = e.summary.trim();
  if (!summary) throw new CalendarError("Give the event a title");
  const body: Partial<GEvent> = { summary, ...whenBody(e) };
  if (e.location?.trim()) body.location = e.location.trim();
  if (e.description?.trim()) body.description = e.description.trim();
  const me = getAccount(e.accountId)?.email.toLowerCase() ?? "";
  const guests = e.guests === undefined ? [] : guestList(e.guests).filter((g) => g.email !== me);
  if (guests.length) body.attendees = guests.map(attendee);
  if (e.alerts !== undefined) body.reminders = remindersFor(alertList(e.alerts));
  const rule = repeatRule(e.repeat ?? "");
  if (rule) {
    repeatEndsAfter(rule, gTime(body.start));
    body.recurrence = recurrenceFor(rule);
  }
  // invitations go out only to an event with guests
  const g: GEvent = demo
    ? {
        ...body, id: `demo-${crypto.randomUUID().slice(0, 8)}`, iCalUID: `${crypto.randomUUID()}@demo`, status: "confirmed", updated: new Date().toISOString(),
        reminders: body.reminders ?? { useDefault: true }, ...(guests.length && { organizer: { email: me, self: true } }),
      }
    : await gcal.insert(e.accountId, e.calendarId, body, guests.length ? "all" : "none");
  const ev = fromGoogle(e.accountId, e.calendarId, g)!;
  // a repeating one: Google made the series, and its first time is the event added
  const saved = g.recurrence?.length ? ((await seriesTimes(e.accountId, e.calendarId, g, demo))[0] ?? ev) : (applyEvents(e.accountId, e.calendarId, [ev], []), ev);
  emit(e.accountId);
  return saved;
}

/**
 * A series' times, from Google, in place of what Tern had of it, with its rule (from `g`, the series as Google now has
 * it). The demo has no Google: it works them out from the rule, for the window synced calendars hold.
 */
async function seriesTimes(accountId: string, calId: string, g: GEvent, demo: boolean, base?: CalEvent): Promise<CalEvent[]> {
  if (!demo) return (await refreshSeries(accountId, calId, g.id, g.recurrence ?? null)).items;
  const first = { ...(base ?? fromGoogle(accountId, calId, g)!), id: g.id };
  const times = expandRule(ruleOf(g.recurrence) ?? "", { start: first.start, end: first.end, allDay: !!first.all_day }, {
    to: Date.now() + FUTURE_DAYS * DAY_MS, timeZone: g.start?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, "").replace(first.all_day ? /T.*$/ : /$/, "");
  const items = times.map(({ start, end }): CalEvent => ({
    ...first, id: `${g.id}_${stamp(start)}`, recurring_id: g.id, start, end, rrule: null,
    ...(first.all_day && { start_date: isoDate(start), end_date: isoDate(end) }),
  }));
  applyEvents(accountId, calId, [], [g.id]);
  applyEvents(accountId, calId, items, []);
  setSeries(accountId, calId, g.id, g.recurrence);
  return items.map((e) => ({ ...e, rrule: ruleOf(g.recurrence) }));
}

// ---------- changing and deleting an event ----------

/**
 * Which times of a repeating event a change or a delete takes, as in iOS Calendar: this one only, or this one and every
 * one after it ("following": from the first time, that's the whole series). An event that doesn't repeat is only itself.
 */
export type Scope = "one" | "following";
/** What an edit can change; what's left out stays as it is. */
export type EventEdit = Partial<Pick<NewEvent, "summary" | "location" | "description" | "allDay" | "start" | "end" | "startDate" | "endDate" | "timeZone" | "guests" | "repeat">> & {
  /** The alerts it gets now; null: back to the calendar's own. */
  alerts?: number[] | null;
};

/**
 * Who may change or delete an event: someone who can write to its calendar, on an event they organize (or one no one
 * does: a copy of a subscribed feed is view-only anyway). A guest's copy of someone else's meeting is theirs to answer.
 * Null when you may, else why not.
 */
export function cantChange(accountId: string, cal: Calendar, e: CalEvent, what: "change" | "delete"): string | null {
  if (!writable(cal)) return `${cal.name} is view-only: you can see its events but not ${what} them.`;
  const me = getAccount(accountId)?.email.toLowerCase() ?? "";
  const organizer = e.organizer ?? e.attendees.find((a) => a.organizer) ?? null;
  const org = organizer?.email.toLowerCase();
  if (!org || org === me || org === cal.id.toLowerCase()) return null;
  const who = organizer!.name || organizer!.email;
  return what === "change"
    ? `${who} organizes this event, so only they can change it.`
    : `${who} organizes this event, so only they can delete it. Answer No to take it off your calendar.`;
}

const gTime = (d?: GDate) => (d?.dateTime ? Date.parse(d.dateTime) : d?.date ? dayStart(d.date) : NaN);
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The event with a change Google took applied, as the next sync would bring it. */
function withBody(e: CalEvent, b: Partial<GEvent>): CalEvent {
  const next: CalEvent = { ...e, updated: Date.now() };
  if (b.attendees) next.attendees = attendeesOf(b.attendees, whoAmI(e.account_id, e.calendar_id));
  if (b.reminders) next.reminders = remindersOf(b.reminders);
  if (b.summary !== undefined) next.summary = b.summary;
  if (b.location !== undefined) next.location = b.location;
  if (b.description !== undefined) next.description = b.description;
  if (b.start && b.end) {
    const allDay = !!b.start.date;
    next.all_day = allDay ? 1 : 0;
    next.start = gTime(b.start);
    next.end = Math.max(gTime(b.end), next.start);
    next.start_date = allDay ? b.start.date! : "";
    next.end_date = allDay ? b.end.date! : "";
  }
  return next;
}

/** One time of a series moved as the edited one moved: the same shift, the edited one's length. */
function moved(row: CalEvent, edited: CalEvent, was: CalEvent): CalEvent {
  if (edited.start === was.start && edited.end === was.end && edited.all_day === was.all_day) return { ...row, ...pick(edited) };
  let start = row.start + (edited.start - was.start);
  // all-day: whole days, from UTC midnight (a time zone's daylight saving hour rounds away)
  if (edited.all_day) start = Math.round(start / DAY_MS) * DAY_MS;
  const end = start + (edited.end - edited.start);
  return { ...row, ...pick(edited), start, end, all_day: edited.all_day, start_date: edited.all_day ? isoDate(start) : "", end_date: edited.all_day ? isoDate(end) : "" };
}
const pick = (e: CalEvent) => ({ summary: e.summary, location: e.location, description: e.description, updated: e.updated, attendees: e.attendees, reminders: e.reminders });

/** A rule's end moved to before a time of the series (it no longer counts how many), or its count set. */
export function withRuleEnd(rule: string, end: { until: string } | { count: number }) {
  if (!rule.startsWith("RRULE:")) return rule;
  const parts = rule.slice(6).split(";").filter((p) => p && !/^(UNTIL|COUNT)=/i.test(p));
  parts.push("until" in end ? `UNTIL=${end.until}` : `COUNT=${end.count}`);
  return `RRULE:${parts.join(";")}`;
}
/** The UNTIL that ends a series just before this time of it: the day before for all-day ones, a second before for the others. */
const untilBefore = (start: GDate) =>
  start.date ? isoDate(dayStart(start.date) - DAY_MS).replace(/-/g, "") : new Date(gTime(start) - 1000).toISOString().replace(/[-:]|\.\d+/g, "");

/**
 * A series' times again from Google, in place of what Tern had of it: after its rule or its whole changed. `rules`: its
 * recurrence lines now (left out, the ones Tern has stay).
 */
async function refreshSeries(accountId: string, calId: string, seriesId: string, rules?: string[] | null) {
  const row = getCalendar(accountId, calId);
  const now = Date.now();
  const keep = rules === undefined ? seriesRules(accountId, calId, seriesId) : rules;
  const r = await pages((pageToken) => gcal.instances(accountId, calId, seriesId, { pageToken, timeMin: iso(now - PAST_DAYS * DAY_MS), timeMax: iso(Math.max(row?.window_to ?? 0, now + FUTURE_DAYS * DAY_MS)) }));
  const items = live(accountId, calId, r.items);
  applyEvents(accountId, calId, [], [seriesId]);
  applyEvents(accountId, calId, items, []);
  setSeries(accountId, calId, seriesId, keep);
  const rrule = ruleOf(keep ?? undefined);
  return { items: items.map((e) => ({ ...e, rrule })), raw: r.items };
}

function changeTarget(accountId: string, calendarId: string, eventId: string, what: "change" | "delete") {
  const acc = getAccount(accountId);
  if (!acc) throw new CalendarError("No such account", 404);
  const cal = getCalendar(accountId, calendarId);
  if (!cal) throw new CalendarError("No such calendar", 404);
  const ev = getEvent(accountId, calendarId, eventId);
  if (!ev) throw new CalendarError("No such event", 404);
  const why = cantChange(accountId, cal, ev, what);
  if (why) throw new CalendarError(why);
  return { acc, cal, ev };
}

/** The series and this time of it, from Google, and whether this is its first time (then "following" is all of it). */
async function seriesAt(accountId: string, calId: string, instanceId: string, seriesId: string) {
  const [inst, master] = await Promise.all([gcal.get(accountId, calId, instanceId), gcal.get(accountId, calId, seriesId)]);
  const at = inst.originalStartTime ?? inst.start!;
  return { inst, master, at, first: gTime(at) <= gTime(master.start) };
}

/**
 * Change an event: its title, place, notes or times. Only what differs is sent, and Google tells the guests, as it does
 * from Google Calendar. On a repeating event, "one" changes this time alone (Google keeps it as an exception) and
 * "following" this time and every one after: from the series' first, the series itself; from a later one, the series
 * ends before it and a new one starts there with the change, as Google Calendar's "this and following events" does.
 */
export async function editEvent(accountId: string, calendarId: string, eventId: string, edit: EventEdit, scope: Scope = "one", demo = false): Promise<CalEvent> {
  const { acc, ev } = changeTarget(accountId, calendarId, eventId, "change");
  const body: Partial<GEvent> = {};
  if (edit.summary !== undefined) {
    const summary = String(edit.summary).trim();
    if (!summary) throw new CalendarError("Give the event a title");
    if (summary !== ev.summary) body.summary = summary;
  }
  if (edit.location !== undefined && String(edit.location).trim() !== ev.location) body.location = String(edit.location).trim();
  if (edit.description !== undefined && String(edit.description).trim() !== ev.description) body.description = String(edit.description).trim();
  if (edit.allDay !== undefined || edit.start !== undefined || edit.startDate !== undefined) {
    const when = whenBody({ allDay: edit.allDay ?? !!ev.all_day, start: Number(edit.start ?? ev.start), end: Number(edit.end ?? ev.end), startDate: edit.startDate, endDate: edit.endDate, timeZone: edit.timeZone });
    const next = withBody(ev, when);
    if (next.start !== ev.start || next.end !== ev.end || next.all_day !== ev.all_day) Object.assign(body, when);
  }
  if (edit.alerts !== undefined) {
    const want = remindersFor(edit.alerts === null ? null : alertList(edit.alerts), ev.reminders);
    if (!sameReminders(ev.reminders, want)) body.reminders = want;
  }
  if (edit.guests !== undefined) {
    const asked = guestList(edit.guests).filter((g) => g.email !== acc.email.toLowerCase());
    const want = asked.map((g) => g.email);
    const had = ev.attendees.filter((a) => !a.self && !a.organizer).map((a) => a.email);
    if (want.length !== had.length || want.some((g) => !had.includes(g))) {
      // Google's own list, rooms and all (Tern lists only people): the ones kept stay as they are, answers and notes too
      const list = demo ? ev.attendees.map((a): GAttendee => ({ email: a.email, displayName: a.name, responseStatus: a.response, ...(a.self && { self: true }), ...(a.organizer && { organizer: true }), ...(a.comment && { comment: a.comment }) })) : ((await gcal.get(accountId, calendarId, ev.id)).attendees ?? []);
      const kept = list.filter((a) => a.resource || a.self || a.organizer || want.includes(a.email?.toLowerCase() ?? ""));
      const added = asked.filter((g) => !kept.some((a) => a.email?.toLowerCase() === g.email)).map((g): GAttendee => ({ ...attendee(g), responseStatus: "needsAction" }));
      body.attendees = [...kept, ...added];
      // the first guest makes you the organizer of a meeting, as Google Calendar shows it
      if (!had.length && !kept.some((a) => a.self || a.organizer) && demo) body.attendees.unshift({ email: acc.email.toLowerCase(), self: true, organizer: true, responseStatus: "accepted" });
    }
  }
  // a new repeat: on a time of a series it goes for that time and the ones after it, as Calendar saves it
  let rule: string | undefined;
  if (edit.repeat !== undefined) {
    const want = repeatRule(edit.repeat);
    if (want !== (ev.rrule ?? "")) {
      if (ev.recurring_id && scope === "one") throw new CalendarError("A new repeat goes for this event and the ones after it: save it for future events.");
      rule = want;
    }
  }
  if (!Object.keys(body).length && rule === undefined) return ev;
  // your alerts are yours alone: a change to only them tells no one
  const tell = Object.keys(body).some((k) => k !== "reminders") || rule !== undefined ? "all" : "none";
  const series = scope === "following" ? ev.recurring_id : null;
  const edited = withBody(ev, body);
  if (rule) repeatEndsAfter(rule, edited.start);

  if (demo) {
    if (rule !== undefined) {
      const timeZone = edit.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
      const saved = await demoRepeat(accountId, calendarId, ev, edited, series, rule, timeZone);
      emit(accountId);
      return saved;
    }
    // the demo keeps no series, only its times: the ones from this one on move with it
    const rows = series ? eventsBySeries(accountId, calendarId, series).filter((r) => r.start >= ev.start) : [ev];
    applyEvents(accountId, calendarId, rows.map((r) => (r.id === ev.id ? edited : moved(r, edited, ev))), []);
    emit(accountId);
    return edited;
  }
  if (!calendarGranted(acc.scopes)) throw new CalendarError(`Allow Tern to use ${acc.email}'s calendar first.`, 409);
  // the series now (as Google answered the change), or the one event: its times in place of what Tern had
  let made: GEvent;
  let target = ev.id;
  if (!series) {
    // an event that didn't repeat, starting to (a time of a series changes alone, its rule as it was)
    if (rule) body.recurrence = recurrenceFor(rule);
    made = await gcal.patch(accountId, calendarId, ev.id, body, tell);
  } else {
    const { inst, master, at, first } = await seriesAt(accountId, calendarId, ev.id, series);
    target = series;
    if (first) {
      // the series' own start is its first time's: a new start for that is the series' new start
      if (rule !== undefined) body.recurrence = recurrenceFor(rule, master.recurrence);
      made = await gcal.patch(accountId, calendarId, series, body, tell);
    } else {
      const rules = master.recurrence ?? [];
      const count = rules.map((r) => /(?:^|;)COUNT=(\d+)/i.exec(r)?.[1]).find(Boolean);
      let left: number | undefined;
      if (count && rule === undefined) {
        // the new series takes the times the old one had left
        const before = await pages((pageToken) => gcal.instances(accountId, calendarId, series, { pageToken, timeMax: iso(gTime(at)), showDeleted: "true" }));
        left = Math.max(1, Number(count) - before.items.length);
      }
      // split for your own alerts alone, the guests' meeting goes on as it was, but it is two series now: Google moves
      // its own guests' copies quietly, while a guest on another calendar app has them only by email. Not told, their
      // copy would run on, and a later change or cancel of the new series would reach them as a meeting they never had.
      const split = tell === "none" ? "externalOnly" : tell;
      const cut = rules.map((r) => withRuleEnd(r, { until: untilBefore(at) }));
      await gcal.patch(accountId, calendarId, series, { recurrence: cut }, split);
      made = await gcal.insert(accountId, calendarId, {
        summary: master.summary, description: master.description, location: master.location, attendees: master.attendees,
        transparency: master.transparency, colorId: master.colorId, reminders: master.reminders, start: inst.start, end: inst.end,
        // a new repeat starts from here; else the rule goes on, with the times it had left
        recurrence: rule !== undefined ? recurrenceFor(rule) : rules.map((r) => (left ? withRuleEnd(r, { count: left }) : r)),
        ...body,
      }, split);
      target = made.id;
      await refreshSeries(accountId, calendarId, series, cut);
    }
  }
  let saved: CalEvent;
  if (made.recurrence?.length) {
    const { items } = await refreshSeries(accountId, calendarId, target, made.recurrence);
    saved = items.filter((e) => e.start >= edited.start - DAY_MS).sort((a, b) => a.start - b.start)[0] ?? edited;
  } else {
    // one event: never repeated, or no longer does (the series' times other than this one went with its rule)
    saved = fromGoogle(accountId, calendarId, made) ?? edited;
    if (target !== ev.id || rule === "") applyEvents(accountId, calendarId, [], [target]);
    applyEvents(accountId, calendarId, [saved], []);
    // as Tern keeps it: Google's copy of one time of a series leaves out the rule, which is the series' own
    saved = getEvent(accountId, calendarId, saved.id) ?? saved;
  }
  emit(accountId);
  return saved;
}

/** The event as a single time of its own: the start and end Google takes for it. */
const gWhen = (e: CalEvent, timeZone?: string): Pick<GEvent, "start" | "end"> =>
  e.all_day ? { start: { date: e.start_date }, end: { date: e.end_date } } : { start: { dateTime: iso(e.start), timeZone }, end: { dateTime: iso(e.end), timeZone } };

/**
 * The demo's new repeat, as Google would make it: from this time on (from a series' first, all of it) the times go,
 * an earlier part of the series ends before it, and the event repeats by the new rule from here, or stands alone.
 */
async function demoRepeat(accountId: string, calId: string, ev: CalEvent, edited: CalEvent, series: string | null, rule: string, timeZone: string) {
  const all = series ? eventsBySeries(accountId, calId, series) : [ev];
  const earlier = all.some((r) => r.start < ev.start);
  const had = series ? seriesRules(accountId, calId, series) : null;
  applyEvents(accountId, calId, [], all.filter((r) => r.start >= ev.start).map((r) => r.id));
  if (series && earlier) setSeries(accountId, calId, series, (had ?? []).map((r) => withRuleEnd(r, { until: untilBefore(gWhen(ev).start!) })));
  else if (series) setSeries(accountId, calId, series, null);
  if (!rule) {
    const one: CalEvent = { ...edited, recurring_id: null, rrule: null };
    applyEvents(accountId, calId, [one], []);
    return one;
  }
  const id = series && earlier ? `${series}_R${Date.now().toString(36)}` : (series ?? ev.id);
  const times = await seriesTimes(accountId, calId, { id, ...gWhen(edited, timeZone), recurrence: recurrenceFor(rule, earlier ? [] : (had ?? [])) }, true, { ...edited, recurring_id: null });
  return times[0] ?? edited;
}

/**
 * Delete an event, telling its guests, as Google Calendar does. On a repeating event, "one" takes this time only and
 * "following" this one and every one after (from the first, the whole series).
 */
export async function deleteEvent(accountId: string, calendarId: string, eventId: string, scope: Scope = "one", demo = false) {
  const { acc, ev } = changeTarget(accountId, calendarId, eventId, "delete");
  const series = scope === "following" ? ev.recurring_id : null;
  if (demo) {
    const all = series ? eventsBySeries(accountId, calendarId, series) : [ev];
    applyEvents(accountId, calendarId, [], all.filter((r) => r.start >= ev.start).map((r) => r.id));
    // what's left of the series ends before this time, as Google's rule would
    const had = series && all.some((r) => r.start < ev.start) && seriesRules(accountId, calendarId, series);
    if (series && had) setSeries(accountId, calendarId, series, had.map((r) => withRuleEnd(r, { until: untilBefore(gWhen(ev).start!) })));
    emit(accountId);
    return;
  }
  if (!calendarGranted(acc.scopes)) throw new CalendarError(`Allow Tern to use ${acc.email}'s calendar first.`, 409);
  const gone = (e: unknown) => e instanceof GmailError && (e.status === 404 || e.status === 410);
  if (!series) {
    await gcal.delete(accountId, calendarId, ev.id).catch((e) => {
      if (!gone(e)) throw e;
    });
    applyEvents(accountId, calendarId, [], [ev.id]);
  } else {
    const { master, at, first } = await seriesAt(accountId, calendarId, ev.id, series);
    if (first) {
      await gcal.delete(accountId, calendarId, series).catch((e) => {
        if (!gone(e)) throw e;
      });
      applyEvents(accountId, calendarId, [], [series]);
    } else {
      const cut = (master.recurrence ?? []).map((r) => withRuleEnd(r, { until: untilBefore(at) }));
      await gcal.patch(accountId, calendarId, series, { recurrence: cut });
      await refreshSeries(accountId, calendarId, series, cut);
    }
  }
  emit(accountId);
}

// ---------- invites in mail ----------

/** The calendar part of a message, if it has one: inline (text/calendar), or as an .ics file. */
function findCalendarPart(p: GmailPart | undefined): GmailPart | undefined {
  if (!p) return;
  const type = p.mimeType.toLowerCase();
  if (type === "text/calendar" || type === "application/ics" || /\.ics$/i.test(p.filename ?? "")) return p;
  for (const c of p.parts ?? []) {
    const f = findCalendarPart(c);
    if (f) return f;
  }
}

/** Keep a message's invite as it syncs, so the reader has it without asking Gmail again. Returns whether it had one. */
export function captureInvite(accountId: string, m: GmailMessage) {
  const part = findCalendarPart(m.payload);
  if (!part) return false;
  if (part.body?.data) saveInvite(accountId, m.id, b64url.decode(part.body.data));
  else if (part.body?.attachmentId) saveInvite(accountId, m.id, null, part.body.attachmentId);
  else return false;
  return true;
}

/** A message from before Tern kept invites that may well be one: worth asking Gmail for its calendar part. */
const maybeInvite = (m: Message) =>
  m.attachments.some((a) => /\.ics$/i.test(a.filename) || /calendar|ics/i.test(a.mimeType)) ||
  /^(updated )?invitation( \(updated\))?:/i.test(m.subject) ||
  m.from_email === "calendar-notification@google.com";

async function inviteText(accountId: string, m: Message, demo: boolean): Promise<string | null> {
  let row = getInviteRow(accountId, m.id);
  if (!row && !demo && maybeInvite(m)) {
    if (!captureInvite(accountId, await gmail.get(accountId, m.id))) saveInvite(accountId, m.id, "");
    row = getInviteRow(accountId, m.id);
  }
  if (!row) return null;
  if (row.ics === null && row.attachment_id && !demo) {
    const { data } = await gmail.attachment(accountId, m.id, row.attachment_id);
    saveInvite(accountId, m.id, b64url.decode(data));
    return b64url.decode(data);
  }
  return row.ics || null;
}

export type Invite = {
  message_id: string;
  ics: IcsEvent;
  /** The event as it is on your calendar, when it's there (Google adds invites by itself). */
  event: CalEvent | null;
  calendar: Calendar | null;
  /** Your answer so far: your calendar's, else the invite's. */
  response: Response | null;
  /** Other things you have then, across every account's shown calendars. */
  conflicts: CalEvent[];
  /** Can Tern answer it? Not until the account grants the calendar. */
  granted: boolean;
};

export function conflictsWith(span: { start: number; end: number; all_day: boolean | number }, uid: string) {
  if (span.all_day) return [];
  return eventsBetween(span.start, span.end).filter(
    (e) => !e.all_day && e.busy && e.status !== "cancelled" && e.self_response !== "declined" && e.ical_uid !== uid,
  );
}

/** The invites in a conversation, newest message first per event: an update replaces the invite it updates. */
export async function threadInvites(accountId: string, threadId: string, demo = false): Promise<Invite[]> {
  const acc = getAccount(accountId);
  if (!acc) return [];
  const byUid = new Map<string, Invite>();
  for (const m of threadMessages(accountId, threadId).reverse()) {
    const text = await inviteText(accountId, m, demo);
    const ics = text ? parseIcs(text) : null;
    if (!ics || !ics.uid || byUid.has(ics.uid) || ics.method === "REPLY") continue;
    const event = eventsByUid(accountId, ics.uid).find((e) => !e.recurring_id || e.start >= Date.now() - 86400_000) ?? eventsByUid(accountId, ics.uid)[0] ?? null;
    const calendar = event ? (listCalendars(accountId).find((c) => c.id === event.calendar_id) ?? null) : null;
    const span = event ?? { start: ics.start, end: ics.end, all_day: ics.all_day };
    byUid.set(ics.uid, {
      message_id: m.id, ics, event, calendar,
      response: event?.self_response ?? ics.attendees.find((a) => a.email === acc.email.toLowerCase())?.response ?? null,
      conflicts: ics.method === "CANCEL" ? [] : conflictsWith(span, ics.uid),
      granted: demo || calendarGranted(acc.scopes),
    });
  }
  return [...byUid.values()];
}

/** Answer the invite in a message: on the account's calendar, where Google already put it. */
export async function respondToInvite(accountId: string, messageId: string, threadId: string, response: Response, demo = false, note?: string) {
  const invite = (await threadInvites(accountId, threadId, demo)).find((i) => i.message_id === messageId);
  if (!invite) throw new CalendarError("There's no invite in this message", 404);
  if (invite.ics.method === "CANCEL") throw new CalendarError("This event was cancelled");
  // the copy Tern has may be a colleague's, from their shared calendar: yours may not have synced yet, so look for it below
  if (invite.event && (demo || whoAmI(accountId, invite.event.calendar_id).primary)) return respond(accountId, invite.event.calendar_id, invite.event.id, response, demo, note);
  if (demo) throw new CalendarError("This invite isn't on the calendar", 404);
  const acc = getAccount(accountId)!;
  if (!calendarGranted(acc.scopes)) throw new CalendarError(`Allow Tern to use ${acc.email}'s calendar first.`, 409);
  // not synced yet (it just arrived): Google has it on the primary calendar by its UID
  const found = (await gcal.events(accountId, "primary", { iCalUID: invite.ics.uid })).items?.find((g) => g.status !== "cancelled");
  if (!found) throw new CalendarError("This invite isn't on your Google Calendar, so Tern can't answer it. Open it in Gmail to answer.", 409);
  // before the first sync there's no list yet: Google's primary calendar goes by the account's address
  const primary = listCalendars(accountId).find((c) => c.kind === "primary")?.id ?? acc.email;
  return respond(accountId, primary, found.id, response, false, note);
}

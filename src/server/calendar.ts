import {
  type Access, type Attendee, type CalEvent, type Calendar, type CalendarKind, type Response,
  applyEvents, calendarAccount, eventsBetween, eventsByUid, getCalendar, getEvent, getInviteRow, keepCalendars, listCalendars,
  replaceEvents, saveInvite, setCalendarAccount, setCalendarSync, setSelfResponse, upsertCalendar, deleteCalendar,
} from "./calendar-db";
import { getAccount, listAccounts, threadMessages, updateAccount, type Message } from "./db";
import { events } from "./events";
import { b64url, type GmailMessage, type GmailPart } from "./mime";
import { calendarGranted, gmail, GmailError, googleApi, inBackground, type Quota, service } from "./gmail";
import { type IcsEvent, parseIcs } from "./ics";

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
type GAttendee = { email?: string; displayName?: string; responseStatus?: Response; self?: boolean; organizer?: boolean; optional?: boolean; resource?: boolean };
export type GEvent = {
  id: string; status?: string; iCalUID?: string; recurringEventId?: string; summary?: string; description?: string; location?: string;
  start?: GDate; end?: GDate; transparency?: string; organizer?: { email?: string; displayName?: string; self?: boolean };
  attendees?: GAttendee[]; recurrence?: string[]; htmlLink?: string; hangoutLink?: string; colorId?: string; updated?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
};
export type GCalendar = {
  id: string; summary?: string; summaryOverride?: string; description?: string; backgroundColor?: string; accessRole: Access;
  primary?: boolean; selected?: boolean; hidden?: boolean; deleted?: boolean; timeZone?: string;
};
type Page<T> = { items?: T[]; nextPageToken?: string; nextSyncToken?: string };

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
  patch: (a: string, cal: string, id: string, body: Partial<GEvent>) =>
    call<GEvent>(a, `calendars/${enc(cal)}/events/${enc(id)}`, { method: "PATCH", body: JSON.stringify(body), query: { sendUpdates: "all" } }),
  insert: (a: string, cal: string, body: Partial<GEvent>) =>
    call<GEvent>(a, `calendars/${enc(cal)}/events`, { method: "POST", body: JSON.stringify(body), query: { sendUpdates: "none" } }),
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
  const attendees: Attendee[] = (g.attendees ?? []).filter((a) => !a.resource && a.email).map((a) => ({
    name: a.displayName ?? "", email: a.email!.toLowerCase(), response: a.responseStatus ?? "needsAction",
    ...(isMe(a, me) && { self: true }), ...(a.organizer && { organizer: true }), ...(a.optional && { optional: true }),
  }));
  return {
    account_id: accountId, calendar_id: calendarId, id: g.id, ical_uid: g.iCalUID ?? "", recurring_id: g.recurringEventId ?? null,
    summary: g.summary ?? "", description: g.description ?? "", location: g.location ?? "",
    start, end: Math.max(end, start), all_day: allDay ? 1 : 0, start_date: g.start.date ?? "", end_date: allDay ? (g.end?.date ?? g.start.date!) : "",
    status: g.status ?? "confirmed", busy: g.transparency === "transparent" ? 0 : 1,
    organizer: g.organizer?.email ? { name: g.organizer.displayName ?? "", email: g.organizer.email.toLowerCase() } : null,
    self_response: me.primary ? (attendees.find((a) => a.self)?.response ?? null) : null, attendees,
    link: g.htmlLink ?? "", meet: g.hangoutLink ?? g.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? "",
    color: g.colorId ? (EVENT_COLORS[g.colorId] ?? null) : null, updated: g.updated ? Date.parse(g.updated) : 0,
  };
}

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
  constructor(message: string, public status: 400 | 404 | 409 = 400) {
    super(message);
  }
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
  const horizon = now + FUTURE_DAYS * DAY_MS;
  const r = await pages((pageToken) => gcal.events(accountId, cal.id, { pageToken, timeMin: iso(now - PAST_DAYS * DAY_MS), timeMax: iso(horizon) }));
  // one-off events beyond the window (a wedding next year) come now; a repeating one's instances come as the window moves
  const far = await pages((pageToken) => gcal.events(accountId, cal.id, { pageToken, timeMin: iso(horizon), singleEvents: "false" }));
  replaceEvents(accountId, cal.id, [...live(accountId, cal.id, r.items), ...live(accountId, cal.id, far.items.filter((g) => !g.recurrence?.length))]);
  setCalendarSync(accountId, cal.id, { sync_token: r.syncToken ?? null, window_to: horizon, synced_at: Date.now(), error: null });
}

/** Move the window on: the instances of repeating events between where it ended and FUTURE_DAYS from now. */
async function extendWindow(accountId: string, cal: Calendar, from: number) {
  const horizon = Date.now() + FUTURE_DAYS * DAY_MS;
  const r = await pages((pageToken) => gcal.events(accountId, cal.id, { pageToken, timeMin: iso(from), timeMax: iso(horizon) }));
  applyEvents(accountId, cal.id, live(accountId, cal.id, r.items), []);
  setCalendarSync(accountId, cal.id, { window_to: horizon });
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
export async function respond(accountId: string, calendarId: string, eventId: string, response: Response, demo = false) {
  const acc = getAccount(accountId);
  if (!acc) throw new CalendarError("No such account", 404);
  const local = getEvent(accountId, calendarId, eventId);
  if (!whoAmI(accountId, calendarId).primary) {
    // a copy on someone else's calendar: your answer goes on your own calendar's copy of the same meeting
    const own = local?.ical_uid ? eventsByUid(accountId, local.ical_uid).find((c) => whoAmI(accountId, c.calendar_id).primary) : undefined;
    if (!own) throw new CalendarError("This copy is on a calendar that isn't yours, and the meeting isn't on your own, so there's nothing for you to answer.");
    return respond(accountId, own.calendar_id, own.id, response, demo);
  }
  const series = local?.recurring_id ?? eventId;
  if (demo) {
    if (!local) throw new CalendarError("No such event", 404);
    setSelfResponse(accountId, calendarId, series, response);
    emit(accountId);
    return;
  }
  if (!calendarGranted(acc.scopes)) throw new CalendarError(`Allow Tern to use ${acc.email}'s calendar first.`, 409);
  const g = await gcal.get(accountId, calendarId, series);
  const me = whoAmI(accountId, calendarId);
  const attendees = g.attendees ?? [];
  const i = attendees.findIndex((a) => isMe(a, me));
  if (i < 0) throw new CalendarError("You're not on this event's guest list, so there's nothing to answer.");
  const next = attendees.map((a, j) => (j === i ? { ...a, responseStatus: response } : a));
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

export type NewEvent = {
  accountId: string; calendarId: string; summary: string; start: number; end: number; allDay?: boolean;
  /** For all-day events, the first and last day (YYYY-MM-DD), end inclusive. */
  startDate?: string; endDate?: string; location?: string; description?: string; timeZone?: string;
};

const nextDay = (d: string) => new Date(dayStart(d) + 86400_000).toISOString().slice(0, 10);

export async function createEvent(e: NewEvent, demo = false): Promise<CalEvent> {
  const cal = getCalendar(e.accountId, e.calendarId);
  if (!cal) throw new CalendarError("No such calendar", 404);
  if (!writable(cal)) throw new CalendarError(`${cal.name} is view-only: you can see its events but not add to it.`);
  const summary = e.summary.trim();
  if (!summary) throw new CalendarError("Give the event a title");
  const tz = e.timeZone || undefined;
  let body: Partial<GEvent>;
  if (e.allDay) {
    if (!e.startDate || !/^\d{4}-\d\d-\d\d$/.test(e.startDate) || (e.endDate && !/^\d{4}-\d\d-\d\d$/.test(e.endDate))) throw new CalendarError("All-day events need a day");
    const last = e.endDate && e.endDate >= e.startDate ? e.endDate : e.startDate;
    body = { summary, start: { date: e.startDate }, end: { date: nextDay(last) } };
  } else {
    if (!Number.isFinite(e.start) || !Number.isFinite(e.end)) throw new CalendarError("The event needs a start and an end");
    if (e.end <= e.start) throw new CalendarError("The event has to end after it starts");
    body = { summary, start: { dateTime: new Date(e.start).toISOString(), timeZone: tz }, end: { dateTime: new Date(e.end).toISOString(), timeZone: tz } };
  }
  if (e.location?.trim()) body.location = e.location.trim();
  if (e.description?.trim()) body.description = e.description.trim();
  const g: GEvent = demo
    ? { ...body, id: `demo-${crypto.randomUUID().slice(0, 8)}`, iCalUID: `${crypto.randomUUID()}@demo`, status: "confirmed", updated: new Date().toISOString() }
    : await gcal.insert(e.accountId, e.calendarId, body);
  const ev = fromGoogle(e.accountId, e.calendarId, g)!;
  applyEvents(e.accountId, e.calendarId, [ev], []);
  emit(e.accountId);
  return ev;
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
export async function respondToInvite(accountId: string, messageId: string, threadId: string, response: Response, demo = false) {
  const invite = (await threadInvites(accountId, threadId, demo)).find((i) => i.message_id === messageId);
  if (!invite) throw new CalendarError("There's no invite in this message", 404);
  if (invite.ics.method === "CANCEL") throw new CalendarError("This event was cancelled");
  // the copy Tern has may be a colleague's, from their shared calendar: yours may not have synced yet, so look for it below
  if (invite.event && (demo || whoAmI(accountId, invite.event.calendar_id).primary)) return respond(accountId, invite.event.calendar_id, invite.event.id, response, demo);
  if (demo) throw new CalendarError("This invite isn't on the calendar", 404);
  const acc = getAccount(accountId)!;
  if (!calendarGranted(acc.scopes)) throw new CalendarError(`Allow Tern to use ${acc.email}'s calendar first.`, 409);
  // not synced yet (it just arrived): Google has it on the primary calendar by its UID
  const found = (await gcal.events(accountId, "primary", { iCalUID: invite.ics.uid })).items?.find((g) => g.status !== "cancelled");
  if (!found) throw new CalendarError("This invite isn't on your Google Calendar, so Tern can't answer it. Open it in Gmail to answer.", 409);
  // before the first sync there's no list yet: Google's primary calendar goes by the account's address
  const primary = listCalendars(accountId).find((c) => c.kind === "primary")?.id ?? acc.email;
  return respond(accountId, primary, found.id, response);
}

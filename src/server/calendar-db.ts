import type { Database } from "bun:sqlite";
import { getDb } from "./db";

/**
 * Google Calendar, synced into SQLite like mail: every calendar in each account's calendarList (its own, shared ones,
 * subscribed iCal/URL ones, holidays) and their events, so the calendar never waits on Google.
 */

/** Google's accessRole: reader and freeBusyReader calendars are view-only, and freeBusyReader ones show only busy times. */
export type Access = "owner" | "writer" | "reader" | "freeBusyReader";
/** What kind of calendar it is, from its id and role: a subscribed one is an iCal/URL feed (Outlook, iCloud, …) Google imports. */
export type CalendarKind = "primary" | "own" | "shared" | "subscribed" | "holiday" | "birthdays";
export type Response = "needsAction" | "accepted" | "tentative" | "declined";
/** One of Google's reminders: a notification on the phone ("popup") or an email, so many minutes before the start. */
export type Reminder = { method: string; minutes: number };
/** An event's reminders as Google keeps them: the calendar's own (useDefault), or its own list (overrides). */
export type Reminders = { useDefault: boolean; overrides?: Reminder[] };

export type Calendar = {
  account_id: string;
  id: string;
  name: string;
  description: string;
  color: string;
  access: Access;
  kind: CalendarKind;
  time_zone: string;
  /** Shown in Tern: on/off per calendar, starting from whether it's ticked in Google Calendar. */
  shown: number;
  synced_at: number | null;
  error: string | null;
  /** The reminders an event on it gets when it keeps the calendar's own (Google's defaultReminders). */
  default_reminders: Reminder[];
};

export type Person = { name: string; email: string };
/** `comment`: the note a guest sent with their answer. */
export type Attendee = Person & { response: Response; self?: boolean; organizer?: boolean; optional?: boolean; comment?: string };

export type CalEvent = {
  account_id: string;
  calendar_id: string;
  id: string;
  ical_uid: string;
  /** The series an instance of a recurring event belongs to. */
  recurring_id: string | null;
  summary: string;
  description: string;
  location: string;
  /** ms; for all-day events, the dates are `start_date` and `end_date` (end exclusive), and these are their UTC midnights. */
  start: number;
  end: number;
  all_day: number;
  start_date: string;
  end_date: string;
  status: string;
  /** Takes up time (Google's transparency "opaque"); a free one never conflicts. */
  busy: number;
  organizer: Person | null;
  /** Your answer, when you're a guest. */
  self_response: Response | null;
  attendees: Attendee[];
  link: string;
  meet: string;
  /** The event's own colour, when it has one; else the calendar's. */
  color: string | null;
  updated: number;
  /** Your reminders for it; null when Tern hasn't heard (synced before it kept them), which reads as the calendar's own. */
  reminders: Reminders | null;
  /**
   * How its series repeats: the series' RRULE, without "RRULE:" ("FREQ=WEEKLY;BYDAY=MO,WE"). Null for an event that
   * doesn't repeat, and for a time of one whose series Tern hasn't fetched yet.
   */
  rrule: string | null;
};

export function migrateCalendar(db: Database) {
  // granted OAuth scopes, to know which accounts have given Tern their calendar
  if (!db.query("SELECT 1 FROM pragma_table_info('accounts') WHERE name = 'scopes'").get()) db.exec("ALTER TABLE accounts ADD COLUMN scopes TEXT");
  db.exec(`
    CREATE TABLE IF NOT EXISTS calendar_accounts (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      list_token TEXT,
      synced_at INTEGER,
      status TEXT NOT NULL DEFAULT 'idle',
      error TEXT
    );
    CREATE TABLE IF NOT EXISTS calendars (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#9e9e9e',
      access TEXT NOT NULL,
      kind TEXT NOT NULL,
      time_zone TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0,
      shown INTEGER NOT NULL DEFAULT 1,
      sync_token TEXT,
      -- how far ahead the events are fetched: a repeating event's instances reach this far
      window_to INTEGER,
      synced_at INTEGER,
      error TEXT,
      PRIMARY KEY (account_id, id)
    );
    CREATE TABLE IF NOT EXISTS events (
      account_id TEXT NOT NULL,
      calendar_id TEXT NOT NULL,
      id TEXT NOT NULL,
      ical_uid TEXT NOT NULL DEFAULT '',
      recurring_id TEXT,
      summary TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      start INTEGER NOT NULL,
      end INTEGER NOT NULL,
      all_day INTEGER NOT NULL DEFAULT 0,
      start_date TEXT NOT NULL DEFAULT '',
      end_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'confirmed',
      busy INTEGER NOT NULL DEFAULT 1,
      organizer TEXT,
      self_response TEXT,
      attendees TEXT NOT NULL DEFAULT '[]',
      link TEXT NOT NULL DEFAULT '',
      meet TEXT NOT NULL DEFAULT '',
      color TEXT,
      updated INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (account_id, calendar_id, id),
      FOREIGN KEY (account_id, calendar_id) REFERENCES calendars(account_id, id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS events_time ON events(start, end);
    CREATE INDEX IF NOT EXISTS events_uid ON events(account_id, ical_uid);
    -- the calendar invite in a message (its text/calendar part), as sent; '' when it has none
    CREATE TABLE IF NOT EXISTS invites (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL,
      ics TEXT,
      attachment_id TEXT,
      PRIMARY KEY (account_id, message_id)
    );
  `);
  // reminders, kept since alerts can be set from the phone: the calendar list and every calendar's events are fetched
  // whole again once, so what was synced before them has them too
  if (!db.query("SELECT 1 FROM pragma_table_info('calendars') WHERE name = 'default_reminders'").get()) {
    db.exec("ALTER TABLE calendars ADD COLUMN default_reminders TEXT NOT NULL DEFAULT '[]'");
    db.exec("UPDATE calendar_accounts SET list_token = NULL");
  }
  // a repeating event's rule, kept per series (Google lists each time on its own, without it): every calendar is
  // fetched whole again once, which brings the rules of the series already synced
  if (!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'event_series'").get()) {
    db.exec(`CREATE TABLE event_series (
      account_id TEXT NOT NULL,
      calendar_id TEXT NOT NULL,
      id TEXT NOT NULL,
      -- Google's recurrence lines, as JSON: RRULE and any EXDATE or RDATE
      recurrence TEXT NOT NULL,
      PRIMARY KEY (account_id, calendar_id, id),
      FOREIGN KEY (account_id, calendar_id) REFERENCES calendars(account_id, id) ON DELETE CASCADE
    )`);
    db.exec("UPDATE calendars SET sync_token = NULL");
  }
  if (!db.query("SELECT 1 FROM pragma_table_info('events') WHERE name = 'reminders'").get()) {
    db.exec("ALTER TABLE events ADD COLUMN reminders TEXT");
    db.exec("UPDATE calendars SET sync_token = NULL");
  }
  // Events first synced with the calendar owner as "you" on other people's calendars: you're only your own address there,
  // and your answer lives on your own calendar's copy, so a copy anywhere else has none
  const off = db
    .query<{ account_id: string; calendar_id: string; id: string; attendees: string; email: string }, []>(
      `SELECT e.account_id, e.calendar_id, e.id, e.attendees, lower(a.email) AS email FROM events e
       JOIN calendars c ON c.account_id = e.account_id AND c.id = e.calendar_id JOIN accounts a ON a.id = e.account_id
       WHERE c.kind != 'primary' AND e.self_response IS NOT NULL`,
    )
    .all();
  const fix = db.query("UPDATE events SET attendees = ?, self_response = NULL WHERE account_id = ? AND calendar_id = ? AND id = ?");
  for (const r of off) {
    const list: Attendee[] = (JSON.parse(r.attendees) as Attendee[]).map(({ self: _, ...a }) => (a.email === r.email ? { ...a, self: true } : a));
    fix.run(JSON.stringify(list), r.account_id, r.calendar_id, r.id);
  }
}

/** The calendar tables live in Tern's one database, which db.ts opens. */
const q = (sql: string) => getDb().query(sql);

// ---------- per-account state ----------

export type CalendarAccount = { account_id: string; list_token: string | null; synced_at: number | null; status: string; error: string | null };

export function calendarAccount(accountId: string): CalendarAccount {
  return (q("SELECT * FROM calendar_accounts WHERE account_id = ?").get(accountId) as CalendarAccount | null) ?? {
    account_id: accountId, list_token: null, synced_at: null, status: "idle", error: null,
  };
}

export function setCalendarAccount(accountId: string, patch: Partial<Omit<CalendarAccount, "account_id">>) {
  const cur = calendarAccount(accountId);
  const next = { ...cur, ...patch };
  q(`INSERT INTO calendar_accounts (account_id, list_token, synced_at, status, error) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(account_id) DO UPDATE SET list_token = excluded.list_token, synced_at = excluded.synced_at, status = excluded.status, error = excluded.error`)
    .run(accountId, next.list_token, next.synced_at, next.status, next.error);
}

// ---------- calendars ----------

type CalendarRow = Calendar & { position: number; sync_token: string | null; window_to: number | null };
const toCalendar = <T extends { default_reminders: unknown }>(r: T): T & { default_reminders: Reminder[] } => ({ ...r, default_reminders: typeof r.default_reminders === "string" ? JSON.parse(r.default_reminders) : (r.default_reminders ?? []) });

export function listCalendars(accountId?: string): Calendar[] {
  const rows = (accountId
    ? q("SELECT * FROM calendars WHERE account_id = ? ORDER BY position").all(accountId)
    : q("SELECT c.* FROM calendars c JOIN accounts a ON a.id = c.account_id ORDER BY a.created_at, c.position").all()) as CalendarRow[];
  return rows.map(({ position: _, sync_token: __, window_to: ___, ...c }) => toCalendar(c));
}

export const getCalendar = (accountId: string, id: string) => {
  const r = q("SELECT * FROM calendars WHERE account_id = ? AND id = ?").get(accountId, id) as CalendarRow | null;
  return r ? toCalendar(r) : null;
};

export type CalendarInput = Omit<Calendar, "shown" | "synced_at" | "error" | "default_reminders"> & { position: number; selected: boolean; default_reminders?: Reminder[] };

/** Add or update a calendar from Google's list; Tern's on/off stays as the person set it. */
export function upsertCalendar(c: CalendarInput) {
  q(`INSERT INTO calendars (account_id, id, name, description, color, access, kind, time_zone, position, shown, default_reminders)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, id) DO UPDATE SET name = excluded.name, description = excluded.description, color = excluded.color,
       access = excluded.access, kind = excluded.kind, time_zone = excluded.time_zone, position = excluded.position,
       default_reminders = excluded.default_reminders`)
    .run(c.account_id, c.id, c.name, c.description, c.color, c.access, c.kind, c.time_zone, c.position, c.selected ? 1 : 0, JSON.stringify(c.default_reminders ?? []));
}

export function deleteCalendar(accountId: string, id: string) {
  q("DELETE FROM calendars WHERE account_id = ? AND id = ?").run(accountId, id);
}

/** Keep only these calendars of the account (a full list from Google): the rest were removed there. */
export function keepCalendars(accountId: string, ids: string[]) {
  const keep = new Set(ids);
  for (const c of listCalendars(accountId)) if (!keep.has(c.id)) deleteCalendar(accountId, c.id);
}

export function setCalendarShown(accountId: string, id: string, shown: boolean) {
  return q("UPDATE calendars SET shown = ? WHERE account_id = ? AND id = ?").run(shown ? 1 : 0, accountId, id).changes > 0;
}

export function setCalendarSync(accountId: string, id: string, patch: { sync_token?: string | null; window_to?: number; synced_at?: number; error?: string | null }) {
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  if (!keys.length) return;
  q(`UPDATE calendars SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE account_id = ? AND id = ?`).run(...keys.map((k) => patch[k] ?? null), accountId, id);
}

// ---------- events ----------

type EventRow = Omit<CalEvent, "organizer" | "attendees" | "reminders" | "rrule"> & { organizer: string | null; attendees: string; reminders: string | null; series?: string | null };
const toEvent = ({ series, ...r }: EventRow): CalEvent => ({
  ...r, organizer: r.organizer ? JSON.parse(r.organizer) : null, attendees: JSON.parse(r.attendees), reminders: r.reminders ? JSON.parse(r.reminders) : null,
  rrule: series ? ruleOf(JSON.parse(series)) : null,
});
/** The RRULE in a series' recurrence lines, without its "RRULE:". */
export const ruleOf = (recurrence: string[] | undefined) => recurrence?.find((l) => /^RRULE:/i.test(l))?.slice(6) || null;
/** An event (`e`) with its series' recurrence lines alongside, as `series`. */
const EVENT = `e.*, (SELECT s.recurrence FROM event_series s WHERE s.account_id = e.account_id AND s.calendar_id = e.calendar_id AND s.id = e.recurring_id) AS series`;

const DAY = 86400_000;

/**
 * Events between `from` and `to` (ms) on the calendars shown, or every calendar with `all`. All-day events are dates,
 * not instants: a day either side comes along, and the client places them on its own days.
 */
export function eventsBetween(from: number, to: number, opts: { account?: string; all?: boolean } = {}): CalEvent[] {
  const where = ["e.start < ?", "e.end > ?"];
  const args: (string | number)[] = [to + DAY, from - DAY];
  if (!opts.all) where.push("c.shown = 1");
  if (opts.account) {
    where.push("e.account_id = ?");
    args.push(opts.account);
  }
  const rows = q(`SELECT ${EVENT} FROM events e JOIN calendars c ON c.account_id = e.account_id AND c.id = e.calendar_id
    WHERE ${where.join(" AND ")} ORDER BY e.start, e.end`).all(...args) as EventRow[];
  return rows.map(toEvent).filter((e) => (e.all_day ? e.start < to + DAY && e.end > from - DAY : e.start < to && e.end > from));
}

export const getEvent = (accountId: string, calendarId: string, id: string) => {
  const r = q(`SELECT ${EVENT} FROM events e WHERE e.account_id = ? AND e.calendar_id = ? AND e.id = ?`).get(accountId, calendarId, id) as EventRow | null;
  return r ? toEvent(r) : null;
};

/** The account's copies of an event by its iCalendar UID, its own calendar's first. */
export function eventsByUid(accountId: string, uid: string): CalEvent[] {
  return (q(`SELECT ${EVENT} FROM events e JOIN calendars c ON c.account_id = e.account_id AND c.id = e.calendar_id
    WHERE e.account_id = ? AND e.ical_uid = ? ORDER BY c.kind = 'primary' DESC, e.start`).all(accountId, uid) as EventRow[]).map(toEvent);
}

/** The times of a repeating event Tern has, by its series' id, in order. */
export function eventsBySeries(accountId: string, calendarId: string, seriesId: string): CalEvent[] {
  return (q(`SELECT ${EVENT} FROM events e WHERE e.account_id = ? AND e.calendar_id = ? AND e.recurring_id = ? ORDER BY e.start`).all(accountId, calendarId, seriesId) as EventRow[]).map(toEvent);
}

const INSERT = `INSERT INTO events (account_id, calendar_id, id, ical_uid, recurring_id, summary, description, location, start, end, all_day,
    start_date, end_date, status, busy, organizer, self_response, attendees, link, meet, color, updated, reminders)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(account_id, calendar_id, id) DO UPDATE SET ical_uid = excluded.ical_uid, recurring_id = excluded.recurring_id,
    summary = excluded.summary, description = excluded.description, location = excluded.location, start = excluded.start, end = excluded.end,
    all_day = excluded.all_day, start_date = excluded.start_date, end_date = excluded.end_date, status = excluded.status, busy = excluded.busy,
    organizer = excluded.organizer, self_response = excluded.self_response, attendees = excluded.attendees, link = excluded.link,
    meet = excluded.meet, color = excluded.color, updated = excluded.updated, reminders = excluded.reminders`;

function insert(e: CalEvent) {
  q(INSERT).run(e.account_id, e.calendar_id, e.id, e.ical_uid, e.recurring_id, e.summary, e.description, e.location, e.start, e.end, e.all_day,
    e.start_date, e.end_date, e.status, e.busy, e.organizer ? JSON.stringify(e.organizer) : null, e.self_response, JSON.stringify(e.attendees),
    e.link, e.meet, e.color, e.updated, e.reminders ? JSON.stringify(e.reminders) : null);
}

const tx = (fn: () => void) => getDb().transaction(fn)();

/** Changes from Google: these events added or updated, those ids gone (an id that's a series takes its instances and its rule). */
export function applyEvents(accountId: string, calendarId: string, upserts: CalEvent[], deletes: string[]) {
  tx(() => {
    for (const e of upserts) insert(e);
    const del = q("DELETE FROM events WHERE account_id = ? AND calendar_id = ? AND (id = ? OR recurring_id = ?)");
    const rule = q("DELETE FROM event_series WHERE account_id = ? AND calendar_id = ? AND id = ?");
    for (const id of deletes) {
      del.run(accountId, calendarId, id, id);
      rule.run(accountId, calendarId, id);
    }
  });
}

/** A calendar's events, all of them, from a full fetch, with the rules of its series (by series id). */
export function replaceEvents(accountId: string, calendarId: string, events: CalEvent[], series: Map<string, string[]> = new Map()) {
  tx(() => {
    q("DELETE FROM events WHERE account_id = ? AND calendar_id = ?").run(accountId, calendarId);
    q("DELETE FROM event_series WHERE account_id = ? AND calendar_id = ?").run(accountId, calendarId);
    for (const e of events) insert(e);
    for (const [id, lines] of series) setSeries(accountId, calendarId, id, lines);
  });
}

/** How a series repeats, as Google has it (its recurrence lines); none: it no longer repeats, or is gone. */
export function setSeries(accountId: string, calendarId: string, id: string, recurrence: string[] | null | undefined) {
  if (recurrence?.length)
    q(`INSERT INTO event_series (account_id, calendar_id, id, recurrence) VALUES (?, ?, ?, ?)
       ON CONFLICT(account_id, calendar_id, id) DO UPDATE SET recurrence = excluded.recurrence`).run(accountId, calendarId, id, JSON.stringify(recurrence));
  else q("DELETE FROM event_series WHERE account_id = ? AND calendar_id = ? AND id = ?").run(accountId, calendarId, id);
}

/** A series' recurrence lines, as Tern has them. */
export const seriesRules = (accountId: string, calendarId: string, id: string): string[] | null => {
  const r = q("SELECT recurrence FROM event_series WHERE account_id = ? AND calendar_id = ? AND id = ?").get(accountId, calendarId, id) as { recurrence: string } | null;
  return r ? JSON.parse(r.recurrence) : null;
};

/** The series with times on this calendar whose rule Tern doesn't have. */
export const seriesWithoutRules = (accountId: string, calendarId: string): string[] =>
  (q(`SELECT DISTINCT e.recurring_id AS id FROM events e WHERE e.account_id = ? AND e.calendar_id = ? AND e.recurring_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM event_series s WHERE s.account_id = e.account_id AND s.calendar_id = e.calendar_id AND s.id = e.recurring_id)`)
    .all(accountId, calendarId) as { id: string }[]).map((r) => r.id);

/** Your answer on an event and its instances, as Google now has it. */
export function setSelfResponse(accountId: string, calendarId: string, seriesId: string, response: Response, attendees?: Attendee[]) {
  const rows = q("SELECT * FROM events WHERE account_id = ? AND calendar_id = ? AND (id = ? OR recurring_id = ?)").all(accountId, calendarId, seriesId, seriesId) as EventRow[];
  tx(() => {
    for (const r of rows.map(toEvent)) {
      const list = attendees ?? r.attendees.map((a) => (a.self ? { ...a, response } : a));
      insert({ ...r, self_response: response, attendees: list });
    }
  });
}

// ---------- invites found in mail ----------

export type InviteRow = { account_id: string; message_id: string; ics: string | null; attachment_id: string | null };

export const getInviteRow = (accountId: string, messageId: string) =>
  q("SELECT * FROM invites WHERE account_id = ? AND message_id = ?").get(accountId, messageId) as InviteRow | null;

export function saveInvite(accountId: string, messageId: string, ics: string | null, attachmentId: string | null = null) {
  q(`INSERT INTO invites (account_id, message_id, ics, attachment_id) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, message_id) DO UPDATE SET ics = excluded.ics, attachment_id = excluded.attachment_id`).run(accountId, messageId, ics, attachmentId);
}

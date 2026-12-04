/** The shapes Tern's server sends (src/server in the repo root; the web app's src/web/lib/api.ts has the same). */
export type Address = { name: string; email: string };
export type Attachment = { id: string; filename: string; mimeType: string; size: number };
export type Account = {
  id: string; email: string; name: string; color: string; status: string; error: string | null; connected: boolean;
  /** What goes at the end of a message it sends, set in Tern on the computer. Absent on an older Tern. */
  signature?: string;
  /** The account's calendar: whether it was granted (mail works either way), and its sync state. Absent on an older Tern. */
  calendar?: { granted: boolean; status: string; error: string | null };
};
export type Thread = {
  account_id: string; thread_id: string; subject: string; snippet: string; last_date: number; participants: Address[];
  count: number; unread: number; starred: number; in_inbox: number; in_sent: number; in_trash: number; in_spam: number;
  has_attachments: number; labels: string[]; category: string | null; priority: number | null; summary: string | null;
  needs_reply: number | null; ai_at: number | null;
  /** In Drafts: the newest draft in it, as its row shows it (who it's to, how it starts, when it was saved). */
  draft?: { to: Address[]; snippet: string; date: number };
};
export type Message = {
  id: string; account_id: string; thread_id: string; internal_date: number; from_name: string; from_email: string;
  to: Address[]; cc: Address[]; subject: string; snippet: string; text: string; html: string; labels: string[];
  message_id: string; references: string; attachments: Attachment[];
  /**
   * A draft Tern wrote: the composer's id for it (sent or discarded too, while Tern still knows it). Null on a draft
   * Tern didn't write; absent on every message from a Tern older than these ids.
   */
  draft_id?: string | null;
};
export type Counts = {
  accounts: Record<string, { inbox: number; inboxUnread: number; needsReply: number; drafts?: number; categories: Record<string, number> }>;
  categories: Record<string, number>;
};
export type AccountsResponse = { accounts: Account[]; counts: Counts; labels: { account_id: string; id: string; name: string }[] };
export type Action = "archive" | "inbox" | "star" | "unstar" | "read" | "unread" | "trash" | "untrash" | "spam" | "notspam";
export type Session = { authed: boolean; passwordRequired: boolean; demo: boolean };
export type Stats = { today: string; cleared: number; zeroToday: boolean; streak: number };
export type SendInput = {
  accountId: string; to: string; cc?: string; bcc?: string; subject: string; text: string; threadId?: string;
  /** A draft written in Gmail, its body untouched: Gmail's own HTML goes, not the plain text. */
  html?: string;
  /** A reply: the message quoted under it. A forward: the message carried under it. Both by id. */
  quote?: string; forward?: string;
  /** Files to send: a forwarded message's own, by its id and theirs, or one uploaded (a Gmail draft's files). */
  attachments?: ({ message: string; id: string } | { upload: string })[];
  /** Hold it this long on the server first, so it can still be taken back (DELETE /api/send/:id). */
  delayMs?: number;
};
export type SendEvent = { type: "send"; id: string; status: "sent" | "failed"; accountId: string; threadId?: string; error?: string };
export type TernEvent =
  | { type: "threads"; keys: [string, string][] }
  | { type: "account"; accountId: string }
  | { type: "ai"; keys: [string, string][] }
  | { type: "sync"; accountId: string; status: string; progress?: number }
  | SendEvent
  | { type: "calendar"; accountId: string };

export const threadKey = (t: { account_id: string; thread_id: string }) => `${t.account_id}:${t.thread_id}`;

// ---------- calendar (src/server/calendar-db.ts, calendar.ts and ics.ts have the same) ----------

export type Access = "owner" | "writer" | "reader" | "freeBusyReader";
/** A subscribed one is an iCal/URL feed (Outlook, iCloud, …) Google imports. */
export type CalendarKind = "primary" | "own" | "shared" | "subscribed" | "holiday" | "birthdays";
export type Response = "needsAction" | "accepted" | "tentative" | "declined";
export type Calendar = {
  account_id: string; id: string; name: string; description: string; color: string; access: Access; kind: CalendarKind;
  time_zone: string; shown: number; synced_at: number | null; error: string | null; writable: boolean;
  /** The alerts an event on it gets unless it has its own. Absent on an older Tern. */
  default_reminders?: Reminder[];
};
/** One of Google's reminders: a notification ("popup") or an email, so many minutes before the start. */
export type Reminder = { method: string; minutes: number };
export type Person = { name: string; email: string };
/** `comment`: the note a guest sent with their answer. */
export type Attendee = Person & { response: Response; self?: boolean; organizer?: boolean; optional?: boolean; comment?: string };
export type CalEvent = {
  account_id: string; calendar_id: string; id: string; ical_uid: string; recurring_id: string | null; summary: string;
  description: string; location: string;
  /** ms; an all-day event's days are `start_date` and `end_date` (end exclusive). */
  start: number; end: number; all_day: number; start_date: string; end_date: string; status: string; busy: number;
  organizer: Person | null; self_response: Response | null; attendees: Attendee[]; link: string; meet: string;
  color: string | null; updated: number;
  /** Your alerts: the calendar's own (useDefault), or its own list. Null or absent: not known, read as the calendar's. */
  reminders?: { useDefault: boolean; overrides?: Reminder[] } | null;
  /** A time of a repeating event (`recurring_id`): its series' rule, an RRULE without "RRULE:". Null or absent: not known. */
  rrule?: string | null;
};
export type IcsEvent = {
  method: string; uid: string; sequence: number; summary: string; description: string; location: string; start: number;
  end: number; all_day: boolean; start_date: string; end_date: string; organizer: Person | null; attendees: Attendee[];
  rrule: string; status: string;
};
export type Invite = {
  message_id: string; ics: IcsEvent; event: CalEvent | null; calendar: Omit<Calendar, "writable"> | null;
  response: Response | null; conflicts: CalEvent[]; granted: boolean;
};
export type NewEvent = {
  accountId: string; calendarId: string; summary: string; start: number; end: number; allDay?: boolean;
  /** All-day: the first and last day (YYYY-MM-DD), end inclusive. */
  startDate?: string; endDate?: string; location?: string; description?: string; timeZone?: string;
  /** Who's invited, with the name they were picked by; Google sends each an invitation. */
  guests?: { email: string; name?: string }[];
  /** Alerts, in minutes before; left out, the calendar's own. */
  alerts?: number[];
  /** How it repeats, an RRULE without "RRULE:"; "" or left out: it doesn't. On an edit, a time of a series takes it for the ones after it too. */
  repeat?: string;
};

/** Which times of a repeating event a change or a delete takes: this one, or this one and every one after. */
export type Scope = "one" | "following";
/** What a change to an event sends: what's left out stays as it is. */
export type EventEdit = Partial<Omit<NewEvent, "accountId" | "calendarId" | "alerts">> & {
  /** The alerts it gets now; null: back to the calendar's own. */
  alerts?: number[] | null;
};

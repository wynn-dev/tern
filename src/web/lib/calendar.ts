import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import type { Invite as ServerInvite, NewEvent } from "../../server/calendar";
import type { Calendar as ServerCalendar, CalEvent, Response } from "../../server/calendar-db";
import { type Account, api, ApiError } from "./api";
import { toast } from "./toast";

export type { CalEvent, NewEvent, Response };
export type Calendar = ServerCalendar & { writable: boolean };
export type Invite = Omit<ServerInvite, "calendar"> & { calendar: ServerCalendar | null };
/** An account as /api/accounts has it, with its calendar's state. */
export type CalendarState = { granted: boolean; status: string; error: string | null };
export const calendarOf = (a: Account) => (a as Account & { calendar?: CalendarState }).calendar ?? { granted: false, status: "idle", error: null };

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { "x-tern": "1", ...(body !== undefined && { "content-type": "application/json" }) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw new ApiError(0, "Can't reach Tern. Check that it's running.");
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (json as { error?: string }).error ?? `Error ${res.status}`);
  return json as T;
}

export const calApi = {
  calendars: () => req<{ calendars: Calendar[] }>("GET", "/api/calendars"),
  setShown: (c: { account_id: string; id: string }, shown: boolean) =>
    req("PATCH", `/api/calendars/${encodeURIComponent(c.account_id)}/${encodeURIComponent(c.id)}`, { shown }),
  sync: () => req("POST", "/api/calendars/sync"),
  events: (from: number, to: number) => req<{ events: CalEvent[] }>("GET", `/api/calendar/events?from=${from}&to=${to}`),
  create: (e: NewEvent) => req<{ event: CalEvent }>("POST", "/api/calendar/events", e),
  /** Answer as yourself; for one instance of a repeating event, Tern answers the whole series. */
  respond: (e: { account_id: string; calendar_id: string; id: string }, response: Response) =>
    req("POST", `/api/calendar/events/${[e.account_id, e.calendar_id, e.id].map(encodeURIComponent).join("/")}/respond`, { response }),
  invites: (account: string, thread: string) => req<{ invites: Invite[] }>("GET", `/api/invites/${account}/${thread}`),
  respondInvite: (account: string, thread: string, message: string, response: Response) =>
    req("POST", `/api/invites/${account}/${thread}/${message}/respond`, { response }),
  /** Ask an account already in Tern for its calendar: Google's consent page, then back to the calendar. */
  allow: (account: string) => req<{ url: string }>("POST", "/api/accounts/connect", { account }),
};

// ---------- dates: local days, weeks from Monday ----------

export const DAY = 86400_000;
export const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
export const addDays = (ms: number, n: number) => {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
};
export const startOfWeek = (ms: number) => {
  const d = new Date(startOfDay(ms));
  return addDays(d.getTime(), -((d.getDay() + 6) % 7));
};
/**
 * How far into its day a moment is, in hours by the clock rather than hours gone by: on a day the clocks change, 10:00
 * is still 10 down the grid. Clipped to the day.
 */
export const clockHours = (ms: number, day: number) => {
  if (ms <= day) return 0;
  if (ms >= addDays(day, 1)) return 24;
  const d = new Date(ms);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
};
/** The moment a day's clock shows so many minutes past midnight. */
export const atClock = (day: number, minutes: number) => new Date(day).setHours(0, minutes, 0, 0);
/** A local day as YYYY-MM-DD, the form all-day events' dates take. */
export const isoDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const fromIsoDay = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
};
export const sameDay = (a: number, b: number) => startOfDay(a) === startOfDay(b);
/** Whether this browser's locale reads the clock in 12 hours. */
export const twelveHour = (() => {
  const c = new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hourCycle;
  return c === "h12" || c === "h11";
})();
/** A time as the locale says it: "9:30 AM", "09:30". */
export const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** A time for a small space: "9:30a", "10a" on a 12-hour clock, "9:30", "10:00" on 24. */
export function shortTime(ms: number) {
  const d = new Date(ms);
  const h = d.getHours(), m = d.getMinutes();
  if (!twelveHour) return `${h}:${String(m).padStart(2, "0")}`;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "a" : "p"}`;
}
/** An hour of the grid's gutter: "9 AM", "09:00". */
export const hourLabel = (h: number) => (twelveHour ? `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}` : `${String(h).padStart(2, "0")}:00`);
export const dayLabel = (ms: number, o: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) => new Date(ms).toLocaleDateString([], o);

/** Where an event sits in local days: the first, and the one after the last. */
export function daySpan(e: CalEvent): [number, number] {
  if (e.all_day) return [fromIsoDay(e.start_date), fromIsoDay(e.end_date)];
  // ending at midnight doesn't touch the next day
  return [startOfDay(e.start), addDays(startOfDay(Math.max(e.start, e.end - 1)), 1)];
}

/**
 * Whether you answer this copy: only your primary calendar's. A meeting you're on shows on a colleague's shared calendar
 * too, where it's theirs (and usually read-only); your answer goes on your own copy.
 */
export const answerable = (e: Pick<CalEvent, "self_response">, cal?: Pick<Calendar, "kind">) => !!e.self_response && cal?.kind === "primary";

export const eventKey = (e: Pick<CalEvent, "account_id" | "calendar_id" | "id">) => `${e.account_id}\u0001${e.calendar_id}\u0001${e.id}`;
export const calendarKey = (c: { account_id: string; id: string }) => `${c.account_id}\u0001${c.id}`;

/** When it says a time in words: "10:00 – 11:00", "All day", "Thu 4 – Sat 6 Dec". */
export function whenText(e: CalEvent, withDay = false) {
  if (e.all_day) {
    const [a, b] = daySpan(e);
    const last = addDays(b, -1);
    if (a === last) return withDay ? `${dayLabel(a, { weekday: "long", day: "numeric", month: "long" })} · All day` : "All day";
    return `${dayLabel(a, { weekday: "short", day: "numeric", month: "short" })} – ${dayLabel(last, { weekday: "short", day: "numeric", month: "short" })}`;
  }
  const span = sameDay(e.start, e.end - 1) ? `${time(e.start)} – ${time(e.end)}` : `${time(e.start)} – ${dayLabel(e.end)} ${time(e.end)}`;
  return withDay ? `${dayLabel(e.start, { weekday: "long", day: "numeric", month: "long" })} · ${span}` : span;
}

/** A primary calendar is named by its address, which the account already shows: call it by the account's name. */
export const calName = (c: Pick<ServerCalendar, "name" | "kind">, account?: Pick<Account, "email" | "name">) =>
  c.kind === "primary" && account && c.name.toLowerCase() === account.email.toLowerCase() ? account.name || "Calendar" : c.name;

export const KIND_LABEL: Record<ServerCalendar["kind"], string> = {
  primary: "Your calendar", own: "Your calendar", shared: "Shared with you", subscribed: "Subscribed", holiday: "Holidays", birthdays: "Birthdays",
};

/** Why a calendar can't take new events, in words; "" when it can. */
export function viewOnlyReason(c: Pick<Calendar, "access" | "kind">) {
  if (c.access === "owner" || c.access === "writer") return "";
  if (c.kind === "subscribed") return "Subscribed by URL: Google copies it in, so it can only be changed where it comes from";
  if (c.access === "freeBusyReader") return "Shared as free/busy only: you see when they're busy, not what";
  if (c.kind === "holiday" || c.kind === "birthdays") return "Google keeps this one: view only";
  return "Shared with you to see, not to change";
}

// ---------- the view's state ----------

export type CalMode = "week" | "agenda";
const MODE_KEY = "tern-calendar-mode";
type CalState = {
  /** A day in the period on screen. */
  anchor: number;
  mode: CalMode;
  /** The event open on the right. */
  selected: string | null;
  /** Quick add, open with what it starts from. */
  draft: Partial<NewEvent> | null;
  setAnchor: (ms: number) => void;
  setMode: (m: CalMode) => void;
  select: (key: string | null) => void;
  openDraft: (d?: Partial<NewEvent>) => void;
  closeDraft: () => void;
};
const storedMode = (): CalMode => {
  try {
    return localStorage.getItem(MODE_KEY) === "agenda" ? "agenda" : "week";
  } catch {
    return "week";
  }
};
export const useCal = create<CalState>((set) => ({
  anchor: startOfDay(Date.now()),
  mode: typeof localStorage === "undefined" ? "week" : storedMode(),
  selected: null,
  draft: null,
  setAnchor: (anchor) => set({ anchor: startOfDay(anchor) }),
  setMode: (mode) => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {}
    set({ mode });
  },
  select: (selected) => set({ selected }),
  openDraft: (d = {}) => set({ draft: d }),
  closeDraft: () => set({ draft: null }),
}));

/** The days on screen: the week, or three weeks of agenda from the same Monday, so switching keeps your place. */
export function range(anchor: number, mode: CalMode): [number, number] {
  const from = startOfWeek(anchor);
  return [from, addDays(from, mode === "week" ? 7 : 21)];
}

// ---------- data ----------

export function useCalendars() {
  return useQuery({ queryKey: ["calendar", "calendars"], queryFn: calApi.calendars, staleTime: 30_000 });
}

export function useEvents(from: number, to: number) {
  return useQuery({
    queryKey: ["calendar", "events", from, to],
    queryFn: () => calApi.events(from, to),
    staleTime: 15_000,
    // the week before stays up while the next one loads: no flash of empty grid
    placeholderData: (prev) => prev,
  });
}

export function useSetShown() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ cal, shown }: { cal: Calendar; shown: boolean }) => calApi.setShown(cal, shown),
    onMutate: ({ cal, shown }) => {
      qc.setQueryData<{ calendars: Calendar[] }>(["calendar", "calendars"], (d) =>
        d && { calendars: d.calendars.map((c) => (calendarKey(c) === calendarKey(cal) ? { ...c, shown: shown ? 1 : 0 } : c)) });
    },
    onError: (e) => toast.error(`Couldn't change that calendar: ${e.message}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["calendar"] }),
  });
}

/** Answer an event, shown at once; Google hears of it (and the organizer) in the background. */
export function useRespond() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ event, response }: { event: CalEvent; response: Response }) => calApi.respond(event, response),
    onMutate: ({ event, response }) => {
      const series = event.recurring_id ?? event.id;
      qc.setQueriesData<{ events: CalEvent[] }>({ queryKey: ["calendar", "events"] }, (d) =>
        d && {
          events: d.events.map((e) =>
            e.account_id === event.account_id && e.calendar_id === event.calendar_id && (e.id === series || e.recurring_id === series) ? { ...e, self_response: response } : e),
        });
    },
    onError: (e) => toast.error(`Couldn't answer: ${e.message}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["calendar"] }),
  });
}

/** Send the person to Google to give Tern their calendar; they land back on the calendar. */
export async function allowCalendar(account: string) {
  try {
    location.href = (await calApi.allow(account)).url;
  } catch (e) {
    toast.error((e as Error).message);
  }
}

export const RESPONSES: { value: Response; label: string; key: string }[] = [
  { value: "accepted", label: "Yes", key: "Y" },
  { value: "tentative", label: "Maybe", key: "M" },
  { value: "declined", label: "No", key: "N" },
];

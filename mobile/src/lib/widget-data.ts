import { addDays, calendarKey, calendarOf, colorOf, daySpan, eventKey, sameDay, title } from "./calendar";
import type { Pairing } from "./session";
import { sha256Hex } from "./sha256";
import type { AccountsResponse, Calendar, CalEvent } from "./types";
import { zeroUnread } from "./zeroUnread";

const digest = (...parts: string[]) => sha256Hex(JSON.stringify(parts)).slice(0, 32);
export const widgetScope = ({ server, deviceId }: Pairing) => digest("widget", server, deviceId ?? "local");

type WidgetEvent = {
  key: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  tentative: boolean;
  color: string | null;
};

export type WidgetSnapshot = {
  version: 1;
  scope: string;
  grants?: string;
  visibility?: string;
  tz: string;
  offline: boolean;
  updatedAt: number;
  mailUpdatedAt?: number;
  calendarUpdatedAt?: number;
  unread: number | null;
  events: WidgetEvent[] | null;
};

type Source<Data> = { data: Data | undefined; dataUpdatedAt: number };
export type WidgetSources = {
  accounts: Source<AccountsResponse>;
  calendars: Source<{ calendars: Calendar[] }>;
  events: Source<{ events: CalEvent[] }>;
};

function granted(accounts: AccountsResponse) {
  return accounts.accounts.filter((account) => account.connected && account.calendar?.granted !== false).map((account) => account.id);
}

function shown(calendars: Calendar[]) {
  return new Map(calendars.filter((calendar) => calendar.shown && calendar.access !== "freeBusyReader").map((calendar) => [calendarKey(calendar), calendar]));
}

function eligible(day: number, sources: WidgetSources) {
  const { accounts, calendars, events } = sources;
  if (!accounts.data || !calendars.data || !events.data) return [];
  const allowed = new Set(granted(accounts.data));
  const visible = shown(calendars.data.calendars);
  const until = addDays(day, 2);
  return events.data.events.flatMap((event) => {
    const calendar = calendarOf(visible, event);
    if (!allowed.has(event.account_id) || !calendar || event.self_response === "declined" || /^cancell?ed$/i.test(event.status)) return [];
    const [start, end] = event.all_day ? daySpan(event) : [event.start, event.end];
    if (!(start < until && end > day && end > start)) return [];
    return [{ event, calendar, start, end }];
  });
}

export function resolveWidgetEvent(scope: string, day: number, sources: WidgetSources, key: string) {
  return eligible(day, sources).find(({ event }) => digest(scope, eventKey(event)) === key)?.event;
}

function agenda(scope: string, day: number, sources: WidgetSources, now: number): WidgetEvent[] {
  const sorted = eligible(day, sources).sort((left, right) => left.start - right.start || left.end - right.end);
  const upcoming = sorted.filter((item) => item.end > now);
  const timed = upcoming.filter(({ event }) => !event.all_day);
  const tomorrow = timed.find((item) => item.start >= addDays(day, 1));
  const recent = sorted.filter((item) => item.end <= now).reverse();
  const priority = [...new Set([...(tomorrow ? [tomorrow] : []), ...timed.slice(0, 8), ...upcoming, ...recent])];
  return priority.slice(0, 40).sort((left, right) => left.start - right.start || left.end - right.end).map(({ event, calendar, start, end }) => {
    const color = colorOf(event, calendar);
    return {
      key: digest(scope, eventKey(event)), start, end,
      title: Array.from(title(event).trim() || "Busy").slice(0, 96).join(""),
      allDay: !!event.all_day,
      tentative: event.self_response === "tentative" || event.self_response === "needsAction" || event.status === "tentative",
      color: /^#[a-f0-9]{6}$/i.test(color) ? color : null,
    };
  });
}

function unread({ accounts, counts }: AccountsResponse, listedAt: number) {
  if (!accounts.length) return null;
  const total = accounts.reduce((sum, account) => sum + (counts.accounts[account.id]?.inboxUnread ?? 0), 0);
  if (!total && zeroUnread({ accounts, account: null, offline: false, listedAt }).kind !== "caught-up") return null;
  return total;
}

export function widgetSnapshot(scope: string, day: number, sources: WidgetSources, offline: boolean, last?: WidgetSnapshot, now = Date.now()): WidgetSnapshot {
  const { accounts, calendars, events } = sources;
  const prior = last?.scope === scope ? last : undefined;
  const allowed = accounts.data && granted(accounts.data);
  const grants = allowed ? digest(...allowed.sort()) : prior?.grants;
  const visibility = calendars.data ? digest(...Array.from(shown(calendars.data.calendars).keys()).sort()) : prior?.visibility;
  const keepCalendar = prior && grants === prior.grants && visibility === prior.visibility;
  const complete = accounts.data && calendars.data && events.data;
  const mailUpdatedAt = accounts.data ? accounts.dataUpdatedAt : prior?.mailUpdatedAt;
  const calendarUpdatedAt = complete ? events.dataUpdatedAt : keepCalendar ? prior.calendarUpdatedAt : undefined;
  let agendaEvents = keepCalendar ? prior.events : null;
  if (complete) agendaEvents = allowed?.length ? agenda(scope, day, sources, now) : null;
  return {
    version: 1, scope, grants, visibility, offline, mailUpdatedAt, calendarUpdatedAt,
    updatedAt: Math.max(mailUpdatedAt ?? 0, calendarUpdatedAt ?? 0),
    tz: !complete && keepCalendar ? prior.tz : Intl.DateTimeFormat().resolvedOptions().timeZone,
    unread: accounts.data ? unread(accounts.data, accounts.dataUpdatedAt) : prior?.unread ?? null,
    events: agendaEvents,
  };
}

export function shouldPublish(next: WidgetSnapshot, last?: WidgetSnapshot) {
  if (!next.updatedAt && !next.offline) return false;
  if (!last || next.updatedAt < last.updatedAt) return true;
  if (next.calendarUpdatedAt && last.calendarUpdatedAt && !sameDay(next.calendarUpdatedAt, last.calendarUpdatedAt)) return true;
  const refreshed = (before?: number, after?: number) => after && before && after - before >= 15 * 60_000;
  if (refreshed(last.mailUpdatedAt, next.mailUpdatedAt) || refreshed(last.calendarUpdatedAt, next.calendarUpdatedAt)) return true;
  const content = ({ updatedAt, mailUpdatedAt, calendarUpdatedAt, ...fields }: WidgetSnapshot) => JSON.stringify(fields);
  return content(next) !== content(last);
}

import { expect, test } from "bun:test";
import { addDays, atClock, fromIsoDay } from "./calendar";
import type { AccountsResponse, Calendar, CalEvent } from "./types";
import { resolveWidgetEvent, shouldPublish, widgetScope, widgetSnapshot, type WidgetSources } from "./widget-data";
import { canOpenWidget, keepWriting, widgetLink } from "./widget-links";

const day = fromIsoDay("2026-03-08");
const now = atClock(day, 9 * 60);
const pairing = { server: "https://synthetic.invalid", deviceId: "phone-id", token: "dummy-token" };
const scope = widgetScope(pairing);
const account = { id: "account-id", status: "idle", connected: true, calendar: { granted: true } };
const calendar = { account_id: account.id, id: "work-id", shown: 1, color: "#ce8312", access: "reader" } as Calendar;
const meeting = {
  account_id: account.id, calendar_id: calendar.id, id: "event-id", summary: "Coffee", start: atClock(day, 600), end: atClock(day, 630),
  description: "Private notes", location: "Private location", attendees: [{ email: "guest@example.com" }], self_response: "needsAction",
} as CalEvent;
const source = <Data>(data: Data) => ({ data, dataUpdatedAt: Date.now() });
const sources = (events: CalEvent[] = [meeting]): WidgetSources => ({
  accounts: source({ accounts: [account], counts: { accounts: { [account.id]: { inboxUnread: 4, inbox: 20 } } } } as AccountsResponse),
  calendars: source({ calendars: [calendar] }), events: source({ events }),
});

test("only visible occurrences and minimal display fields, with a different opaque key after pairing again", () => {
  const data = sources([
    meeting, { ...meeting, self_response: "declined" }, { ...meeting, status: "cancelled" }, { ...meeting, account_id: "removed" },
    { ...meeting, calendar_id: "hidden" }, { ...meeting, calendar_id: "busy" }, { ...meeting, start: addDays(day, 2), end: addDays(day, 3) },
  ]);
  data.calendars.data!.calendars.push({ ...calendar, id: "hidden", shown: 0 }, { ...calendar, id: "busy", access: "freeBusyReader" });
  const snapshot = widgetSnapshot(scope, day, data, false, undefined, now);
  expect(snapshot.events).toEqual([{ key: expect.stringMatching(/^[a-f0-9]{32}$/), title: "Coffee", start: meeting.start, end: meeting.end, color: calendar.color, allDay: false, tentative: true }]);
  for (const privateValue of [...Object.values(pairing), account.id, calendar.id, meeting.id, meeting.description, meeting.location, meeting.attendees[0].email]) {
    expect(JSON.stringify(snapshot)).not.toContain(privateValue);
  }
  const key = snapshot.events![0].key;
  expect(resolveWidgetEvent(scope, day, data, key)).toBe(meeting);
  expect(resolveWidgetEvent(widgetScope({ ...pairing, deviceId: "replacement" }), day, data, key)).toBeUndefined();
  expect(resolveWidgetEvent(scope, day, sources([]), key)).toBeUndefined();
  expect(resolveWidgetEvent(scope, day, sources([{ ...meeting, status: "cancelled" }]), key)).toBeUndefined();
});

test("all-day dates stay local across DST, end exclusively; ongoing and tomorrow's timed events use absolute times", () => {
  const allDay = { ...meeting, all_day: 1, start_date: "2026-03-08", end_date: "2026-03-09", start: Date.parse("2026-03-08"), end: Date.parse("2026-03-09") };
  const data = sources([
    { ...meeting, id: "tomorrow", start: addDays(meeting.start, 1), end: addDays(meeting.end, 1) },
    allDay, { ...allDay, id: "yesterday", start_date: "2026-03-07", end_date: "2026-03-08" },
    { ...meeting, id: "overnight", start: day - 1000, end: day + 1000 },
  ]);
  const snapshot = widgetSnapshot(scope, day, data, false, undefined, now);
  expect(snapshot.events?.map((event) => [event.start, event.end, event.allDay])).toEqual([
    [day - 1000, day + 1000, false], [day, addDays(day, 1), true], [addDays(meeting.start, 1), addDays(meeting.end, 1), false],
  ]);
  expect(snapshot.tz).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
});

test("a busy past doesn't crowd out Next Up, and titles are bounded", () => {
  const past = Array.from({ length: 60 }, (_, index) => ({ ...meeting, id: String(index), start: now - 1000, end: now - 100 }));
  const snapshot = widgetSnapshot(scope, day, sources([...past, { ...meeting, summary: "🪶".repeat(150) }]), false, undefined, now);
  expect(snapshot.events).toHaveLength(40);
  expect(snapshot.events?.at(-1)?.title).toBe("🪶".repeat(96));
  const allDay = past.map((item) => ({ ...item, all_day: 1, start_date: "2026-03-08", end_date: "2026-03-09" }));
  const tomorrow = { ...meeting, id: "next", start: addDays(meeting.start, 1), end: addDays(meeting.end, 1) };
  const busy = widgetSnapshot(scope, day, sources([...allDay, meeting, tomorrow]), false, undefined, now);
  expect(busy.events?.slice(-2).map((item) => item.start)).toEqual([meeting.start, tomorrow.start]);
});

test("unread counts current accounts' inbox rows, not totals or removed accounts; uncertain zero isn't a celebration", () => {
  const data = sources([]);
  const { accounts, counts } = data.accounts.data!;
  counts.accounts.removed = { ...counts.accounts[account.id], inboxUnread: 400 };
  counts.accounts.other = { ...counts.accounts[account.id], inboxUnread: 5 };
  accounts.push({ ...accounts[0], id: "other" });
  expect(widgetSnapshot(scope, day, data, false)).toMatchObject({ unread: 9, events: [] });
  counts.accounts = {};
  expect(widgetSnapshot(scope, day, data, false).unread).toBe(0);
  accounts[1].status = "syncing";
  expect(widgetSnapshot(scope, day, data, false).unread).toBeNull();
  accounts.length = 0;
  expect(widgetSnapshot(scope, day, data, false)).toMatchObject({ unread: null, events: null });
});

test("partial refresh keeps offline dates, never crosses grants or pairings, and reloads changed data immediately", () => {
  const data = sources();
  const saved = widgetSnapshot(scope, day, data, false);
  data.events.data = undefined;
  data.accounts.dataUpdatedAt += 60_000;
  const next = widgetSnapshot(scope, day, data, false, saved);
  expect(next.events).toEqual(saved.events);
  expect(next.calendarUpdatedAt).toBe(saved.calendarUpdatedAt);
  expect(shouldPublish(next, saved)).toBeFalse();
  expect(shouldPublish({ ...next, mailUpdatedAt: saved.updatedAt + 900_000 }, saved)).toBeTrue();
  expect(shouldPublish({ ...next, calendarUpdatedAt: saved.updatedAt + 900_000 }, saved)).toBeTrue();
  expect(shouldPublish({ ...next, offline: true }, saved)).toBeTrue();
  expect(shouldPublish({ ...next, unread: 0 }, saved)).toBeTrue();
  expect(shouldPublish({ ...next, calendarUpdatedAt: day }, { ...next, calendarUpdatedAt: day - 10_000 })).toBeTrue();
  expect(widgetSnapshot("new", day, data, true, saved).events).toBeNull();
  data.calendars.data = { calendars: [] };
  expect(widgetSnapshot(scope, day, data, false, saved).events).toBeNull();
  data.calendars.data = undefined;
  data.accounts.data = undefined;
  expect(widgetSnapshot(scope, day, data, true, saved)).toEqual({ ...saved, offline: true });
  const upgrade = widgetSnapshot(scope, day, data, true);
  expect(upgrade).toMatchObject({ updatedAt: 0, events: null, unread: null, offline: true });
  expect(shouldPublish(upgrade)).toBeTrue();
  data.accounts.data = { ...sources().accounts.data!, accounts: [] };
  expect(widgetSnapshot(scope, day, data, true, saved).events).toBeNull();
});

test("only exact widget destinations; an inline reply, message or event editor stays put", () => {
  expect(widgetLink("tern://widget/day/2028-02-29")).toEqual({ kind: "day", date: "2028-02-29" });
  expect(widgetLink("/widget/today")).toEqual({ kind: "day" });
  expect(widgetLink("widget/inbox")).toEqual({ kind: "inbox" });
  expect(widgetLink("tern:/widget/inbox")).toEqual({ kind: "inbox" });
  expect(widgetLink("dev.wynn.tern://widget/today")).toEqual({ kind: "day" });
  expect(widgetLink("tern:///widget/inbox")).toEqual({ kind: "inbox" });
  expect(widgetLink("tern://pair?other")).toBeUndefined();
  for (const path of ["day/2027-02-29", "event/ID", "inbox?act=read", "../money", "today#thread"]) expect(widgetLink(`tern://widget/${path}`)).toBeNull();
  expect(canOpenWidget("/new-event")).toBeFalse();
  expect(canOpenWidget("/compose")).toBeFalse();
  const finish = keepWriting();
  expect(canOpenWidget("/")).toBeFalse();
  finish();
  expect(canOpenWidget("/")).toBeTrue();
});

import { expect, test } from "bun:test";
import type { Account } from "../src/web/lib/api";
import { addDays, dayLabel, isoDay, startOfDay, time, type Calendar, type CalEvent } from "../src/web/lib/calendar";
import { busyRanges, coverage, HALF_HOUR, MAX_AGE, offerText, ROWS, slotStart, slotState, suggestedColumn } from "../src/web/lib/offer";

const now = new Date(2026, 11, 12, 12).getTime();
const sender = { id: "a", email: "me@example.test", connected: true, calendar: { granted: true, status: "idle", error: null } } as Account;
const personal = { account_id: "a", id: "me", kind: "primary", shown: 1, synced_at: now } as Calendar;
const start = slotStart(startOfDay(now), 3, 2);
const event = {
  account_id: "a", calendar_id: "me", start, end: start + HALF_HOUR, busy: 1, summary: "Private visit", location: "The clinic",
} as CalEvent;

test("a 30-minute offer needs a fresh, visible primary on the sending account; partial scope is explicit", () => {
  const check = (patch: Partial<Calendar>) => coverage([sender], [{ ...personal, ...patch }], "a", now);
  expect(check({}).problem).toBeUndefined();
  const work = { ...sender, id: "b", email: "work@example.test" };
  const hidden = { ...personal, account_id: "b", shown: 0, synced_at: null };
  const partialWork = coverage([sender, work], [personal, hidden], "a", now);
  expect(partialWork.problem).toBeUndefined();
  expect(partialWork.omissions).toContain("work@example.test");
  expect(coverage([sender, { ...work, connected: false }], [personal, hidden], "a", now).problem).toBeUndefined();
  expect(coverage([sender, { ...work, connected: false }], [personal, { ...hidden, synced_at: now, shown: 1 }], "a", now).problem).toBeTruthy();
  expect(coverage([sender, work], [personal, hidden], "b", now).problem).toContain("work@example.test");
  expect(coverage([sender, work], [personal], "a", now).problem).toContain("work@example.test");
  expect(coverage([sender, work], [personal, { ...hidden, shown: 1 }], "a", now).problem).toBeTruthy();
  for (const patch of [{ shown: 0 }, { synced_at: null }, { synced_at: now - MAX_AGE - 1 }, { error: "sync failed" }]) expect(check(patch).problem).toBeTruthy();
  for (const status of ["error", "limited", "syncing"]) {
    const stalled = { ...sender, calendar: { granted: true, status, error: null } };
    expect(coverage([stalled], [personal], "a", now).problem).toBeTruthy();
  }
  const missing = { ...sender, id: "b", email: "work@example.test", calendar: { granted: false, status: "idle", error: null } };
  expect(coverage([sender, missing], [personal], "b", now).problem).toMatch(/access/);
  const partial = coverage([sender, missing], [personal, { ...personal, id: "side", name: "Side work", kind: "own", shown: 0 }], "a", now);
  expect(partial.omissions).toContain("Side work");
  expect(partial.omissions).toContain("work@example.test (mail only)");
});

test("only busy time survives: not shared shifts, hidden calendars, duplicates in another account, declined or transparent events", () => {
  const calendars: Calendar[] = [personal, { ...personal, id: "shift", kind: "shared" }, { ...personal, id: "other", kind: "own", shown: 0 }];
  const ranges = busyRanges([
    { ...event, self_response: "tentative" }, { ...event, calendar_id: "shift" }, { ...event, calendar_id: "other" },
    { ...event, account_id: "b" }, { ...event, self_response: "declined" }, { ...event, status: "cancelled" }, { ...event, busy: 0 },
  ], calendars);
  expect(ranges).toEqual([[start, start + HALF_HOUR]]);
  expect(slotState(start - HALF_HOUR, now, ranges)).toBe("No conflict shown");
  expect(slotState(start - HALF_HOUR + 1, now, ranges)).toBe("Busy");
  expect(slotState(start + HALF_HOUR, now, ranges)).toBe("No conflict shown");
  expect(slotState(start, start, [])).toBe("Past");
});

test("all-day is a local date span, end exclusive, even across a clock change", () => {
  const day = new Date(2027, 2, 14).getTime();
  const next = addDays(day, 1);
  const ranges = busyRanges([{ ...event, all_day: 1, start_date: isoDay(day), end_date: isoDay(next) }], [personal]);
  expect(ranges).toEqual([[day, next]]);
  expect(slotState(slotStart(day, 0, ROWS - 1), now, ranges)).toBe("Busy");
  expect(slotState(next, now, ranges)).toBe("No conflict shown");
  expect(new Date(slotStart(addDays(day, -1), 1, 2)).getHours()).toBe(10);
});

test("offer includes the offset on the chosen date, not the current offset or an ambiguous abbreviation", () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = "America/Los_Angeles";
    expect(offerText(new Date(2027, 0, 5, 9).getTime())).toEndWith("(UTC−8)");
    expect(offerText(new Date(2027, 6, 6, 9).getTime())).toEndWith("(UTC−7)");
    process.env.TZ = "Asia/Kathmandu";
    expect(offerText(start)).toEndWith("(UTC+5:45)");
    // The same 09:30 local slot on both Amsterdam clock-change days.
    process.env.TZ = "Europe/Amsterdam";
    expect(offerText(Date.UTC(2027, 2, 28, 7, 30))).toEndWith("(UTC+2)");
    expect(offerText(Date.UTC(2027, 9, 31, 8, 30))).toEndWith("(UTC+1)");
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("a shared all-day shift cannot occupy Tuesday, but a pending appointment on my other primary still blocks its slot", () => {
  const work = { ...personal, account_id: "work" };
  const shift = { ...work, id: "on-call", kind: "shared" } as Calendar;
  const ranges = busyRanges([
    { ...event, account_id: "work", calendar_id: shift.id, all_day: 1, start_date: isoDay(start), end_date: isoDay(addDays(start, 1)) },
    { ...event, account_id: "work", self_response: "needsAction", start: start + HALF_HOUR, end: start + HALF_HOUR * 2 },
  ], [personal, work, shift]);
  expect(slotState(start, now, ranges)).toBe("No conflict shown");
  expect(slotState(start + HALF_HOUR, now, ranges)).toBe("Busy");
});

test("only an unambiguous weekday hints the column, ignoring quoted history", () => {
  const today = startOfDay(now); // Saturday
  expect(suggestedColumn(today, "Re: Coffee on Tuesday?", "Tuesday morning?\nOn Thursday, Sam wrote:\n> Monday")).toBe(3);
  expect(suggestedColumn(today, "Coffee", "Wed?\n> Tuesday")).toBe(4);
  expect(suggestedColumn(today, "Coffee on Tuesday?", "Wednesday instead?")).toBe(0);
  expect(suggestedColumn(today, "Coffee", "Tomorrow?")).toBe(0);
  expect(new Date(slotStart(today, 0, 0)).getHours()).toBe(9);
  expect(new Date(slotStart(today, 0, ROWS - 1) + HALF_HOUR).getHours()).toBe(18);
});

test("weekday and local start are enough for six days; day seven also states the date", () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = "UTC";
    const six = slotStart(startOfDay(now), 6, 2);
    const seven = addDays(six, 1);
    expect(offerText(six, now)).toBe(`${dayLabel(six, { weekday: "long" })} at ${time(six)} (UTC)`);
    expect(offerText(seven, now)).toBe(`${dayLabel(seven, { weekday: "long", month: "short", day: "numeric" })} at ${time(seven)} (UTC)`);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("unknown access and missing visibility must not look like deliberate exclusions", () => {
  const second = { ...sender, id: "b", email: "work@example.test", calendar: undefined };
  expect(coverage([sender, second], [personal], "a", now).problem).toBeTruthy();
  expect(coverage([sender], [personal, { ...personal, kind: "own", id: "side", shown: undefined as never }], "a", now).problem).toBeTruthy();
  expect(coverage([sender], [{ ...personal, synced_at: now + 60_001 }], "a", now).problem).toBeTruthy();
  expect(coverage([sender], [{ ...personal, synced_at: now - MAX_AGE }], "a", now).problem).toBeUndefined();
  const extra: Calendar = { ...personal, id: "extra", name: "Projects", kind: "own" };
  expect(coverage([sender], [personal], "a", now, [personal, extra]).problem).toBeTruthy();
  expect(coverage([sender], [personal, { ...extra, shown: 0 }], "a", now, [personal, extra]).omissions).toContain("Projects");
  expect(() => busyRanges([{ ...event, start: NaN }], [personal])).toThrow("Incomplete calendar event");
  expect(() => busyRanges([{ ...event, busy: undefined as never }], [personal])).toThrow("Incomplete calendar event");
});

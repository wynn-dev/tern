import { expect, test } from "bun:test";
import { calendarScope, dateStrip, editAroundTime, insertTime, openings, ownEvents, suggestedDay, timeText, zoneAt } from "./availability";
import { addDays, atClock, dayLabel, isoDay } from "./calendar";
import type { Account, Calendar, CalEvent } from "./types";

const day = new Date(2026, 11, 15).getTime(); // Tuesday
const at = (hours: number) => atClock(day, hours * 60);
const event = (a: number, b: number, extras: Partial<CalEvent> = {}) => ({
  start: at(a), end: at(b), status: "confirmed", busy: 1, all_day: 0, summary: "Private appointment", ...extras,
}) as CalEvent;

test("one weekday in the question starts there, no silent choice between two days", () => {
  expect(suggestedDay("Coffee Tuesday? Tuesday at the studio", addDays(day, -3))).toBe(day);
  expect(suggestedDay("Tuesday or Friday?", addDays(day, -1))).toBe(addDays(day, -1));
  expect(suggestedDay("Tuesday", at(18))).toBe(addDays(day, 7));
});

test("no past slots, partial overlaps, tentative time, or overlapping commitments on other accounts", () => {
  const events = [event(8, 10.25), event(11, 13, { self_response: "tentative" }), event(12, 16, { account_id: "other" }), event(16.5, 21)];
  expect(openings(day, events, day)).toEqual([at(10.5), at(16)]);
  expect(openings(day, events, at(10.5))).toEqual([at(16)]);
  expect(openings(day, events, at(16.5))).toEqual([]);
});

test("declined, cancelled and transparent entries don't block; all-day busy uses local exclusive end", () => {
  const events = [event(9, 18, { busy: 0 }), event(9, 18, { self_response: "declined" }), event(9, 18, { status: "cancelled" })];
  expect(openings(day, events, day)).toHaveLength(18);
  const away = event(0, 0, { all_day: 1, start_date: isoDay(addDays(day, -1)), end_date: isoDay(addDays(day, 1)) });
  expect(openings(day, [away], day)).toEqual([]);
  expect(openings(addDays(day, 1), [away], day)).toHaveLength(18);
});

test("no suggestions from missing, hidden primary, stale, broken or unconsented feeds", () => {
  const account = { id: "me", connected: true, calendar: { granted: true, status: "idle", error: null } } as Account;
  const cal = { account_id: "me", shown: 1, synced_at: day, kind: "primary" } as Calendar;
  expect(calendarScope([account], [cal], "me", day).error).toBeNull();
  for (const feed of [[], [{ ...cal, shown: 0 }], [{ ...cal, synced_at: null }], [cal, { ...cal, error: "failure" }]]) {
    expect(calendarScope([account], feed, "me", day).error).toBeTruthy();
  }
  expect(calendarScope([account], [cal], "me", day + 21 * 60000).error).toBeTruthy();
  expect(calendarScope([account, { ...account, calendar: undefined }], [cal], "me", day).error).toBeTruthy();
});

test("insert local time and date with offset, not event metadata; caret, selection and signature survive", () => {
  const t = at(10.5);
  const label = timeText(t);
  expect(label).toContain(zoneAt(t));
  expect(label).not.toContain("Private");
  const out = insertTime("How about TIME?\n\nAlex", { start: 10, end: 14 }, t);
  expect(out.text).toBe(`How about ${label}?\n\nAlex`);
  expect(out.selection.start).toBe(out.text.indexOf("?"));
  expect(out.selection.end).toBe(out.selection.start);
  expect(out.before).toEqual({ text: "How about TIME?\n\nAlex", selection: { start: 10, end: 14 } });
  const caret = insertTime("How about?\n\nAlex", { start: 9, end: 9 }, t);
  expect(caret.text).toBe(out.text);
  expect(caret.before.text).toBe("How about?\n\nAlex");
});

test("Undo after typing keeps new punctuation, edits before the time and the signature; editing the time retires Undo", () => {
  const initial = insertTime("On DATE\n\nAlex", { start: 3, end: 7 }, at(14));
  const typed = editAroundTime(initial, initial.text.replace("\n", "?\n"))!;
  const prefixed = editAroundTime(typed, `Hi! ${typed.text}`)!;
  expect(prefixed.before).toEqual({ text: "Hi! On DATE?\n\nAlex", selection: { start: 7, end: 11 } });
  expect(editAroundTime(prefixed, prefixed.text.replace("UTC", "GMT"))).toBeNull();
  expect(editAroundTime(initial, "")).toBeNull();
  const collapsed = insertTime("Meet", { start: 4, end: 4 }, at(13));
  expect(editAroundTime(collapsed, `${collapsed.text} at yours?`)?.before.text).toBe("Meet at yours?");
});

test("other people's on-call shifts don't block; ownership is scoped to the account, even for one calendar id", () => {
  const feed = { id: "rotation", account_id: "work", shown: 1, kind: "shared", error: "not mine" } as Calendar;
  const owned = { ...feed, account_id: "home", kind: "own", error: null } as Calendar;
  const shift = event(0, 24, { account_id: "work", calendar_id: "rotation" });
  const lunch = event(12, 13, { account_id: "home", calendar_id: "rotation" });
  expect(ownEvents([feed, owned], [shift, lunch])).toEqual([lunch]);
  expect(ownEvents([feed, { ...owned, shown: 0 }], [shift, lunch])).toEqual([]);
});

test("day targets fit whole columns and keep the selected date on-screen across postures and large type", () => {
  for (const width of [288, 350, 452]) for (const scale of [1, 1.65, 3.57]) for (const selected of [0, 3, 10, 13]) {
    const { size, offset } = dateStrip(width, scale, selected);
    expect(width / size).toBeCloseTo(Math.round(width / size));
    expect(size).toBeGreaterThanOrEqual(44);
    expect(selected * size).toBeGreaterThanOrEqual(offset);
    expect((selected + 1) * size).toBeLessThanOrEqual(offset + width + 0.001);
  }
});

test("explicitly omit mail-only or hidden secondary calendars without silently using stale feeds", () => {
  const a = { id: "a", email: "a@example.com", connected: true, calendar: { granted: true, status: "idle", error: null } } as Account;
  const b = { ...a, id: "b", email: "b@example.com" };
  const mailOnly = { ...b, calendar: { ...b.calendar!, granted: false } };
  const primary = { id: "primary", account_id: "a", shown: 1, synced_at: day, kind: "primary" } as Calendar;
  const other = { ...primary, account_id: "b" };
  const both = calendarScope([a, b], [primary, other], "a", day);
  expect(both.error).toBeNull();
  expect(both.note).toContain("you own");
  // Even with the same included feeds an offer checked for one sender isn't reusable for another.
  expect(calendarScope([a, b], [primary, other], "b", day).key).not.toBe(both.key);
  expect(calendarScope([a, mailOnly], [primary, other], "a", day).error).toBeTruthy();
  const partial = calendarScope([a, mailOnly], [primary], "a", day);
  expect(partial.checked).toEqual([primary]);
  expect(partial.note).toBe(`1 checked · Visible calendars you own only\nNot checked: ${b.email} (mail only)`);
  expect(partial.key).not.toBe(both.key);
  expect(calendarScope([a, mailOnly], [primary, other], "b", day).error).toBeTruthy();
  expect(calendarScope([a, b], [primary, { ...other, shown: 0 }], "a", day).note).toContain(b.email);
  expect(calendarScope([a, b], [primary, { ...other, shown: 0 }], "b", day).error).toBeTruthy();
  expect(calendarScope([a, b], [primary], "a", day).error).toBeTruthy();
  expect(calendarScope([a, b], [primary, { ...other, synced_at: null }], "a", day).error).toBeTruthy();
  const privateCal = { ...primary, id: "two", kind: "own", shown: 0, name: "School" } as Calendar;
  expect(calendarScope([a], [primary, privateCal], "a", day).note).toContain(`School (${a.email}) (hidden)`);
  expect(calendarScope([a], [primary], "a", day, [primary, { ...privateCal, shown: 1 }]).error).toBeTruthy();
  expect(calendarScope([a], [primary, privateCal], "a", day, [primary, { ...privateCal, shown: 1 }]).error).toBeNull();
});

test("malformed busy intervals don't make the day look free", () => {
  for (const bad of [event(11, 10), event(11, 12, { busy: undefined }), event(11, 12, { end: NaN })]) {
    expect(() => ownEvents([{ account_id: "a", id: "primary", shown: 1, kind: "primary" } as Calendar],
      [{ ...bad, account_id: "a", calendar_id: "primary" }])).toThrow();
  }
});

test("local start and offset; include date from the second week", () => {
  const date = at(10.5);
  const short = `${dayLabel(date, { weekday: "long" })} at `;
  expect(timeText(date, addDays(day, -3)).startsWith(short)).toBe(true);
  expect(timeText(date, addDays(day, -7))).toContain("15");
  // Afternoon checks must not round a calendar week down to six days.
  expect(timeText(date, addDays(at(14.5), -6)).startsWith(short)).toBe(true);
  expect(timeText(date, addDays(at(14.5), -7))).toContain(dayLabel(date, { weekday: "long", day: "numeric", month: "short" }));
  expect(timeText(date, day).startsWith(short)).toBe(true);
});

test("unknown or failed secondary access isn't an intentional exclusion, including after switching senders", () => {
  const base = { connected: true, calendar: { granted: true, status: "idle", error: null } } as Account;
  const a = { ...base, id: "a", email: "a@example.com" };
  const b = { ...base, id: "b", email: "b@example.com" };
  const primary = { id: "p", account_id: "a", kind: "primary", shown: 1, synced_at: day } as Calendar;
  const other = { ...primary, account_id: "b" };
  const hidden = { ...other, shown: 0 };
  const owned = { ...other, id: "own", kind: "own" as const };
  const visibleSecondary = calendarScope([a, b], [primary, hidden, owned], "a", day);
  expect(visibleSecondary.checked).toEqual([primary, owned]);
  expect(visibleSecondary.note).toContain(b.email);
  expect(calendarScope([a, b], [primary, hidden, owned], "b", day).error).toBeTruthy();
  for (const sender of ["a", "b"]) {
    for (const bad of [{ ...b, calendar: undefined }, { ...b, calendar: {} as Account["calendar"] }, { ...b, connected: false }, { ...b, calendar: { ...base.calendar!, status: "error" } }]) {
      expect(calendarScope([a, bad], [primary, other], sender, day).error).toBeTruthy();
    }
    for (const bad of [{ ...other, synced_at: NaN }, { ...other, synced_at: day + 61_000 }, { ...other, synced_at: day - 1_201_000 }, { ...other, error: "failure" }]) {
      expect(calendarScope([a, b], [primary, bad], sender, day).error).toBeTruthy();
    }
  }
});

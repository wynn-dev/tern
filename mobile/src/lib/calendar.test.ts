import { expect, test } from "bun:test";
import { addDays, dayLabel, time, allDayAt, agendaWhen, changedText, edgeSpeed, movedAllDay, pinchedFirst, shiftedDays, timesOf, undoEdit, weeksOf, titleShift, atClock, canChange, chipAt, defaultCalendar, draftOf, dragged, eventEdit, firstShown, hoursScrollMax, linkParts, nearestColumns, pinchedColumns, pinchedHour, pinchedScrollY, rowsShown, scrollYFor, slotAt, startOfWeek, guestTally, hourLabel, inviteEvent, isoDay, layoutAllDay, layoutDay, newEvent, nextSlot, overlapsText, plain, withResponse } from "./calendar";
import type { CalEvent, Calendar } from "./types";

const DAY0 = new Date(2026, 11, 2).getTime(); // a Wednesday
const ev = (id: string, from: [number, number], to: [number, number], extra: Partial<CalEvent> = {}): CalEvent => ({
  account_id: "a1", calendar_id: "primary", id, ical_uid: `${id}@x`, recurring_id: null, summary: id, description: "", location: "",
  start: atClock(DAY0, from[0] * 60 + from[1]), end: atClock(DAY0, to[0] * 60 + to[1]), all_day: 0, start_date: "", end_date: "",
  status: "confirmed", busy: 1, organizer: null, self_response: null, attendees: [], link: "", meet: "", color: null, updated: 0, ...extra,
});
const allDay = (id: string, first: string, afterLast: string): CalEvent => ({ ...ev(id, [0, 0], [0, 0]), all_day: 1, start_date: first, end_date: afterLast });
const HOUR = 60;

test("a pinch sideways snaps to the day counts there are: spread for fewer, wider days; pinch in for more", () => {
  expect([1, 1.6, 2, 2.6, 3, 4, 5, 6, 6.5, 9].map(nearestColumns)).toEqual([1, 2, 2, 3, 3, 4, 5, 7, 7, 7]);
  expect(pinchedColumns(3, 1)).toBe(3);
  expect(pinchedColumns(3, 1.6)).toBe(2);
  expect(pinchedColumns(3, 3)).toBe(1);
  expect(pinchedColumns(3, 0.6)).toBe(5);
  expect(pinchedColumns(5, 0.5)).toBe(7);
  expect(pinchedColumns(1, 0.01)).toBe(7);
});

test("a sideways pinch keeps the day under the fingers under them, wherever on the grid they are", () => {
  const W = 350; // the days' width
  // 3 days from day 10, fingers on the middle of day 11 (the middle column): 5 days keep day 11 in the middle
  expect(dayIndex(pinchedFirst(DAY0, 11.5, 175, W, 5))).toBe(9);
  // fingers on the right-hand day (12): it stays the right-hand one at 2 days, and at 1 day it's the one left
  expect(dayIndex(pinchedFirst(DAY0, 12.5, 292, W, 2))).toBe(11);
  expect(dayIndex(pinchedFirst(DAY0, 12.5, 292, W, 1))).toBe(12);
  // on the left-hand day it stays first
  expect(dayIndex(pinchedFirst(DAY0, 10.2, 23, W, 5))).toBe(10);
  // the day under the fingers is always on screen, even at the very edge
  for (const [at, x] of [[10.01, 1], [12.99, 349], [11.5, 175]]) for (const n of [1, 2, 3, 4, 5]) {
    const first = dayIndex(pinchedFirst(DAY0, at, x, W, n));
    expect(first).toBeLessThanOrEqual(Math.floor(at));
    expect(first + n).toBeGreaterThan(Math.floor(at));
  }
  // a week is the week of the day under the fingers, from its Monday (DAY0 is a Wednesday: day 12 is a Monday)
  expect(pinchedFirst(DAY0, 13.5, 100, W, 7)).toBe(startOfWeek(addDays(DAY0, 13)));
  expect(new Date(pinchedFirst(DAY0, 13.5, 100, W, 7)).getDay()).toBe(1);
});
const dayIndex = (d: number) => Math.round((d - DAY0) / 86400_000);

test("a pinch up and down sizes an hour in steps, between a smallest and a largest", () => {
  expect(pinchedHour(52, 1)).toBe(52);
  expect(pinchedHour(52, 1.5)).toBe(80);
  expect(pinchedHour(52, 10)).toBe(128);
  expect(pinchedHour(52, 0.1)).toBe(32);
});

test("a pinch up and down keeps the time under the fingers under them, and stays within the day", () => {
  // 14:00 under the fingers, 200pt down the view, scrolled to 14 * 52 - 200
  const from = { y: 14 * 52 - 200, focal: 200, hour: 52 };
  const max = hoursScrollMax(80, 0, 600);
  expect(pinchedScrollY(from, 80, max)).toBe(14 * 80 - 200);
  // opened on 08:00 and pinched before any scroll: 10:00, under the fingers, stays there, rather than midnight
  expect(pinchedScrollY({ y: 8 * 52, focal: 104, hour: 52 }, 80, max)).toBe(10 * 80 - 104);
  // near the evening, shorter hours never scroll past the last hour's foot
  const late = { y: hoursScrollMax(80, 30, 600), focal: 500, hour: 80 };
  expect(pinchedScrollY(late, 40, hoursScrollMax(40, 30, 600))).toBe(24 * 40 + 24 + 30 - 600);
  // and never above midnight
  expect(pinchedScrollY({ y: 0, focal: 50, hour: 52 }, 32, max)).toBe(0);
});

test("the hours scroll no further down than the last hour's foot, and not at all when they all fit", () => {
  expect(hoursScrollMax(52, 34, 700)).toBe(24 * 52 + 24 + 34 - 700);
  expect(hoursScrollMax(32, 0, 2000)).toBe(0);
});

test("a jump to a day keeps the grid where it is when the day's on screen, else starts on it (a week on its Monday)", () => {
  expect(firstShown(addDays(DAY0, 2), DAY0, 3)).toBe(DAY0);
  expect(firstShown(addDays(DAY0, 3), DAY0, 3)).toBe(addDays(DAY0, 3));
  expect(firstShown(addDays(DAY0, -1), DAY0, 3)).toBe(addDays(DAY0, -1));
  expect(firstShown(atClock(addDays(DAY0, 9), 600), DAY0, 7)).toBe(startOfWeek(addDays(DAY0, 9)));
  expect(firstShown(atClock(DAY0, 600), DAY0, 1)).toBe(DAY0);
});

test("a drag moves an event in quarter hours, across days too, and an edge drag never makes it shorter than one", () => {
  const span = { start: atClock(DAY0, 9 * 60), end: atClock(DAY0, 10 * 60) };
  expect(dragged("move", span, 0, 22)).toEqual({ start: atClock(DAY0, 9 * 60 + 15), end: atClock(DAY0, 10 * 60 + 15) });
  expect(dragged("move", span, 2, -60)).toEqual({ start: atClock(addDays(DAY0, 2), 8 * 60), end: atClock(addDays(DAY0, 2), 9 * 60) });
  expect(dragged("end", span, 0, 37)).toEqual({ start: span.start, end: atClock(DAY0, 10 * 60 + 30) });
  expect(dragged("end", span, 0, -200)).toEqual({ start: span.start, end: atClock(DAY0, 9 * 60 + 15) });
  expect(dragged("start", span, 0, -30)).toEqual({ start: atClock(DAY0, 8 * 60 + 30), end: span.end });
  expect(dragged("start", span, 0, 120)).toEqual({ start: atClock(DAY0, 9 * 60 + 45), end: span.end });
  // dragged out from an empty slot: the end follows the finger
  expect(dragged("create", span, 0, 45)).toEqual({ start: span.start, end: atClock(DAY0, 10 * 60 + 45) });
});

test("a long press finds the slot, or the event and which part of it: an edge resizes, the middle moves", () => {
  expect(slotAt(DAY0, 9.6 * HOUR, HOUR)).toBe(atClock(DAY0, 9 * 60 + 30));
  expect(slotAt(DAY0, 24 * HOUR + 40, HOUR)).toBe(atClock(DAY0, 23 * 60 + 45));
  const chips = [{ id: "a", top: 100, height: 60, x: 0, w: 1 }, { id: "b", top: 120, height: 20, x: 0.5, w: 0.5 }];
  expect(chipAt(chips, 10, 103, 100)).toMatchObject({ p: { id: "a" }, kind: "start" });
  expect(chipAt(chips, 10, 157, 100)).toMatchObject({ p: { id: "a" }, kind: "end" });
  expect(chipAt(chips, 10, 130, 100)).toMatchObject({ p: { id: "a" }, kind: "move" });
  // the one drawn on top wins; too short to have edges, it only moves
  expect(chipAt(chips, 70, 121, 100)).toMatchObject({ p: { id: "b" }, kind: "move" });
  expect(chipAt(chips, 10, 200, 100)).toBeNull();
});

test("only events on a calendar you can write to, and yours to change, can be dragged", () => {
  const cal = { writable: true, id: "me@example.com" };
  expect(canChange(ev("a", [9, 0], [10, 0]), cal, "me@example.com")).toBe(true);
  expect(canChange(ev("a", [9, 0], [10, 0], { organizer: { name: "", email: "me@example.com" } }), cal, "Me@Example.com")).toBe(true);
  expect(canChange(ev("a", [9, 0], [10, 0], { organizer: { name: "Ann", email: "ann@x.com" } }), cal, "me@example.com")).toBe(false);
  expect(canChange(ev("a", [9, 0], [10, 0], { attendees: [{ name: "Ann", email: "ann@x.com", response: "accepted", organizer: true }] }), cal, "me@example.com")).toBe(false);
  expect(canChange(ev("a", [9, 0], [10, 0]), { writable: false, id: "holidays" }, "me@example.com")).toBe(false);
  expect(canChange(ev("a", [9, 0], [10, 0]), undefined, "me@example.com")).toBe(false);
});

test("events that don't overlap each get the whole width", () => {
  const { placed, more } = layoutDay(DAY0, [ev("a", [9, 0], [10, 0]), ev("b", [10, 0], [11, 0])], { hour: HOUR });
  expect(placed.map((p) => [p.e.id, p.col, p.span, p.cols])).toEqual([["a", 0, 1, 1], ["b", 0, 1, 1]]);
  expect(more).toEqual([]);
});

test("overlapping events sit side by side, and one widens into a column it has to itself", () => {
  const { placed } = layoutDay(DAY0, [ev("long", [9, 0], [12, 0]), ev("a", [9, 0], [10, 0]), ev("b", [9, 30], [10, 30]), ev("c", [11, 0], [11, 30])], { hour: HOUR });
  const at = (id: string) => placed.find((p) => p.e.id === id)!;
  expect(at("long")).toMatchObject({ col: 0, span: 1, cols: 3 });
  expect(at("a")).toMatchObject({ col: 1, span: 1 });
  expect(at("b")).toMatchObject({ col: 2, span: 1 });
  // at 11:00 only the long one is there: c takes both columns to its right
  expect(at("c")).toMatchObject({ col: 1, span: 2 });
});

test("back-to-back short events get room to tap, side by side rather than on top of each other", () => {
  const { placed } = layoutDay(DAY0, [ev("a", [9, 0], [9, 10]), ev("b", [9, 10], [9, 20])], { hour: HOUR, minHeight: 24 });
  expect(placed.every((p) => p.height >= 24)).toBe(true);
  expect(placed.map((p) => p.col).sort()).toEqual([0, 1]);
});

test("a day too busy to fit keeps readable columns and a +N that lists everything at that time", () => {
  const busy = ["a", "b", "c", "d", "e"].map((id) => ev(id, [14, 0], [15, 0]));
  const { placed, more } = layoutDay(DAY0, [...busy, ev("later", [16, 0], [17, 0])], { hour: HOUR, maxCols: 3 });
  const at14 = placed.filter((p) => p.e.id !== "later");
  expect(at14).toHaveLength(2);
  expect(at14.every((p) => p.cols === 3 && p.col < 2)).toBe(true);
  expect(more).toHaveLength(1);
  expect(more[0]).toMatchObject({ col: 2, cols: 3, top: 14 * HOUR, height: HOUR });
  expect(more[0].events.map((e) => e.id)).toEqual(["c", "d", "e"]);
  expect(more[0].all.map((e) => e.id).sort()).toEqual(["a", "b", "c", "d", "e"]);
  // the busy hour doesn't squeeze the rest of the day
  expect(placed.find((p) => p.e.id === "later")).toMatchObject({ col: 0, span: 1, cols: 1 });
});

test("past the columns, an event alone at its time keeps its own place instead of hiding behind a +1", () => {
  // a long busy block, a standup beside it, and later two meetings at once beside it too
  const day = [ev("busy", [9, 0], [13, 0]), ev("standup", [9, 0], [9, 30]), ev("y", [11, 0], [12, 0]), ev("z", [11, 0], [12, 0])];
  const { placed, more } = layoutDay(DAY0, day, { hour: HOUR, maxCols: 2 });
  expect(placed.find((p) => p.e.id === "standup")).toMatchObject({ col: 1, span: 1, cols: 2 });
  expect(more).toHaveLength(1);
  expect(more[0].events.map((e) => e.id)).toEqual(["y", "z"]);
  // everything is either shown or in the +N
  const seen = [...placed.map((p) => p.e.id), ...more.flatMap((m) => m.events.map((e) => e.id))].sort();
  expect(seen).toEqual(["busy", "standup", "y", "z"]);
});

test("a long block beside a stack of short meetings takes the smaller share of the width", () => {
  const day = [ev("busy", [9, 0], [12, 0]), ev("standup", [9, 30], [10, 0]), ev("x", [10, 0], [11, 0]), ev("y", [10, 0], [11, 0])];
  const { placed, more } = layoutDay(DAY0, day, { hour: HOUR, maxCols: 2 });
  const busy = placed.find((p) => p.e.id === "busy")!;
  const standup = placed.find((p) => p.e.id === "standup")!;
  expect(busy).toMatchObject({ x: 0 });
  expect(busy.w).toBeCloseTo(0.4);
  expect(standup.x).toBeCloseTo(0.4);
  expect(standup.w).toBeCloseTo(0.6);
  expect(more[0].x).toBeCloseTo(0.4);
  expect(more[0].w).toBeCloseTo(0.6);
  // two meetings side by side, one each: an even split
  const even = layoutDay(DAY0, [ev("a", [9, 0], [10, 0]), ev("b", [9, 0], [10, 0])], { hour: HOUR }).placed;
  expect(even.map((p) => p.w)).toEqual([0.5, 0.5]);
});

test("all-day events pack into rows, and past the rows a +N says how many more each day has", () => {
  const days = [0, 1, 2, 3, 4].map((i) => addDays(DAY0, i - 2));
  const events = [allDay("week", "2026-11-30", "2026-12-05"), allDay("wed1", "2026-12-02", "2026-12-03"), allDay("wed2", "2026-12-02", "2026-12-03"), allDay("thu", "2026-12-03", "2026-12-04")];
  const fits = layoutAllDay(days, events, 3);
  expect(fits.rows).toBe(3);
  expect(fits.more).toEqual([]);
  const tight = layoutAllDay(days, events, 2);
  expect(tight.bars.map((b) => b.e.id)).toEqual(["week"]);
  expect(tight.more.map((m) => [isoDay(m.day), m.count])).toEqual([["2026-12-02", 2], ["2026-12-03", 1]]);
  // the rows the days on screen use: none empty over them for a bar drawn off to the side
  expect(rowsShown(fits, 0, 2)).toBe(1);
  expect(rowsShown(fits, 3, 4)).toBe(2);
  expect(rowsShown(fits, 0, 5)).toBe(3);
  expect(rowsShown(tight, 3, 4)).toBe(2);
  expect(rowsShown(tight, 4, 5)).toBe(1);
  expect(rowsShown(layoutAllDay(days, [allDay("sat", "2026-12-04", "2026-12-05")], 3), 0, 3)).toBe(0);
});

test("an all-day event dragged to other days moves by its dates, and sends its days with the last one included", () => {
  const trip = allDay("trip", "2026-12-02", "2026-12-05");
  const { next, edit } = movedAllDay(trip, 2);
  expect([next.start_date, next.end_date]).toEqual(["2026-12-04", "2026-12-07"]);
  expect(next.start - trip.start).toBe(2 * 86400_000);
  expect(edit).toEqual({ allDay: true, startDate: "2026-12-04", endDate: "2026-12-06" });
  // across the end of a month, and back
  expect(movedAllDay(allDay("x", "2026-11-30", "2026-12-01"), -1).next.start_date).toBe("2026-11-29");
  expect(shiftedDays(trip, 0)).toBe(trip);
  // what puts it back: its days, as it had them
  expect(timesOf(trip)).toEqual({ allDay: true, startDate: "2026-12-02", endDate: "2026-12-04" });
  expect(timesOf(ev("t", [9, 0], [10, 0]))).toEqual({ start: atClock(DAY0, 540), end: atClock(DAY0, 600) });
});

test("a long press on the all-day row finds the bar on that day in that row", () => {
  const bars = [{ a: 0, b: 3, row: 0, id: "trip" }, { a: 2, b: 3, row: 1, id: "talk" }];
  expect(allDayAt(bars, 1, 0)?.id).toBe("trip");
  expect(allDayAt(bars, 2, 1)?.id).toBe("talk");
  expect(allDayAt(bars, 1, 1)).toBeNull();
  expect(allDayAt(bars, 3, 0)).toBeNull();
});

test("an all-day bar's title slides with the days to stay on screen, and stops a day short of the bar's end", () => {
  // a bar from 100 to 400, days 100 wide
  expect(titleShift(50, 100, 300, 100)).toBe(0); // its start on screen: where it starts
  expect(titleShift(150, 100, 300, 100)).toBe(50); // scrolled half a day past its start: half a day along, not a jump
  expect(titleShift(151, 100, 300, 100)).toBe(51);
  expect(titleShift(390, 100, 300, 100)).toBe(200); // never closer than a day to its end
  expect(titleShift(500, 100, 50, 100)).toBe(0); // shorter than a day: it doesn't move
});

test("quick add sends an all-day event's days with the last one included, and an end past midnight on the next day", () => {
  const base = { summary: "  Offsite ", accountId: "a1", calendarId: "primary" };
  expect(newEvent({ ...base, allDay: true, start: atClock(DAY0, 600), end: 0, lastDay: addDays(DAY0, 2) })).toMatchObject({
    summary: "Offsite", allDay: true, startDate: "2026-12-02", endDate: "2026-12-04",
  });
  const late = newEvent({ ...base, allDay: false, start: atClock(DAY0, 23 * 60), end: atClock(DAY0, 30), lastDay: DAY0 }, "Europe/Paris");
  expect(late.end - late.start).toBe(90 * 60_000);
  expect(late.timeZone).toBe("Europe/Paris");
});

test("quick add starts at the next half hour today, at 9 on another day, on the last calendar used", () => {
  const now = atClock(DAY0, 10 * 60 + 7);
  expect(nextSlot(DAY0, now).start).toBe(atClock(DAY0, 10 * 60 + 30));
  expect(nextSlot(addDays(DAY0, 1), now).start).toBe(atClock(addDays(DAY0, 1), 9 * 60));
  const cal = (id: string, kind: Calendar["kind"], writable: boolean) => ({ account_id: "a1", id, kind, writable }) as Calendar;
  const cals = [cal("holidays", "holiday", false), cal("work", "own", true), cal("me", "primary", true)];
  expect(defaultCalendar(cals, null)?.id).toBe("me");
  expect(defaultCalendar(cals, "a1\u0001work")?.id).toBe("work");
  expect(defaultCalendar(cals, "a1\u0001holidays")?.id).toBe("me");
});

test("an answer goes on every time of a repeating event, and only on that calendar's copies", () => {
  const series = [ev("s_1", [9, 0], [10, 0], { recurring_id: "s" }), ev("s_2", [9, 0], [10, 0], { recurring_id: "s" }), ev("s_3", [9, 0], [10, 0], { recurring_id: "s", calendar_id: "colleague" }), ev("x", [9, 0], [10, 0])];
  const next = withResponse(series, series[0], "tentative");
  expect(next.map((e) => e.self_response)).toEqual(["tentative", "tentative", null, null]);
});

test("your answer shows on your own row of the guest list too, and nobody else's changes", () => {
  const guests = [
    { name: "Priya", email: "priya@x", response: "accepted" as const, organizer: true },
    { name: "Sam", email: "sam@x", response: "accepted" as const, self: true },
  ];
  const [e] = withResponse([ev("m", [10, 0], [11, 0], { self_response: "accepted", attendees: guests })], { account_id: "a1", calendar_id: "primary", id: "m", recurring_id: null }, "tentative");
  expect(e.attendees.map((a) => a.response)).toEqual(["accepted", "tentative"]);
  expect(guestTally(e.attendees)).toBe("1 yes, 1 maybe");
});

test("a description sent as HTML reads as text, its links kept", () => {
  expect(plain("Agenda:<br>1. Plans<br/>2. <b>Budget</b>")).toBe("Agenda:\n1. Plans\n2. Budget");
  expect(plain('<p>Notes &amp; doc: <a href="https://x.test/d">the doc</a></p><p></p><p></p><p>Bye</p>')).toBe("Notes & doc: the doc (https://x.test/d)\n\nBye");
  expect(plain("  just text  ")).toBe("just text");
});

test("guests' answers in a line, and what an invite overlaps", () => {
  expect(guestTally([{ response: "accepted" }, { response: "accepted" }, { response: "needsAction" }, { response: "declined" }])).toBe("2 yes, 1 no, 1 awaiting");
  const a = ev("a", [10, 0], [11, 0], { summary: "Standup" });
  const b = ev("b", [10, 30], [11, 30], { summary: "", account_id: "work" });
  const email = (id: string) => (id === "work" ? "me@work.test" : undefined);
  expect(overlapsText([a], "acc", email)).toMatch(/^Overlaps Standup [^,]+–[^,]+$/);
  expect(overlapsText([a, b], "acc", email)).toMatch(/^Overlaps Standup .+ and busy time .+ \(me@work\.test\)$/);
  expect(overlapsText([a, a, a, b, b], "acc", email)).toMatch(/ and 2 more$/);
});

test("an invite with no calendar copy shows what it says, your answer in it", () => {
  const e = inviteEvent({
    event: null,
    response: "tentative",
    ics: { method: "REQUEST", uid: "u1", sequence: 0, summary: "Review", description: "", location: "Room 2", start: 1, end: 2, all_day: false, start_date: "", end_date: "", organizer: { name: "Ann", email: "ann@x.test" }, attendees: [], rrule: "", status: "CONFIRMED" },
  });
  expect(e).toMatchObject({ id: "u1", summary: "Review", location: "Room 2", all_day: 0, status: "confirmed", self_response: "tentative" });
});

test("the agenda says when an event runs over several days, as Calendar's list does", () => {
  const night = ev("night", [21, 0], [21, 0], { end: atClock(addDays(DAY0, 2), 2 * 60) });
  expect(agendaWhen(night, DAY0)).toEqual({ kind: "starts", at: night.start });
  expect(agendaWhen(night, addDays(DAY0, 1))).toEqual({ kind: "allDay" });
  expect(agendaWhen(night, addDays(DAY0, 2))).toEqual({ kind: "ends", at: night.end });
  const one = ev("one", [9, 0], [10, 0]);
  expect(agendaWhen(one, DAY0)).toEqual({ kind: "times", start: one.start, end: one.end });
  // ending at midnight still ends on its own day
  const late = ev("late", [22, 0], [22, 0], { end: addDays(DAY0, 1) });
  expect(agendaWhen(late, DAY0).kind).toBe("times");
  expect(agendaWhen(allDay("off", "2026-12-02", "2026-12-04"), DAY0)).toEqual({ kind: "allDay" });
});

test("the grid scrolls to show a moment with an hour and a half above it, never above midnight", () => {
  expect(scrollYFor(atClock(DAY0, 10 * 60), HOUR)).toBe(8.5 * HOUR);
  expect(scrollYFor(atClock(DAY0, 30), HOUR)).toBe(0);
});

test("a description's web addresses come out to tap, without the sentence's full stop", () => {
  expect(linkParts("Join at https://zoom.us/j/123. Notes: www.example.com/doc, thanks")).toEqual([
    { text: "Join at " },
    { text: "https://zoom.us/j/123", url: "https://zoom.us/j/123" },
    { text: ". Notes: " },
    { text: "www.example.com/doc", url: "https://www.example.com/doc" },
    { text: ", thanks" },
  ]);
  expect(linkParts("no links here")).toEqual([{ text: "no links here" }]);
  expect(linkParts("Doc (https://en.wikipedia.org/wiki/Foo_(bar))")).toEqual([{ text: "Doc (" }, { text: "https://en.wikipedia.org/wiki/Foo_(bar)", url: "https://en.wikipedia.org/wiki/Foo_(bar)" }, { text: ")" }]);
});

test("quick add sends the location when there is one", () => {
  const d = { summary: " Coffee ", location: " Café Winkel ", allDay: false, start: atClock(DAY0, 600), end: atClock(DAY0, 660), lastDay: DAY0, accountId: "a1", calendarId: "c" };
  expect(newEvent(d).location).toBe("Café Winkel");
  expect("location" in newEvent({ ...d, location: "  " })).toBe(false);
});

test("hour labels: the hour and its period on a 12-hour clock, hours and minutes on a 24-hour one", () => {
  expect(hourLabel(16, "en-US")).toBe("4 PM");
  expect(hourLabel(9, "en-US")).toBe("9 AM");
  expect(hourLabel(16, "en-GB")).toBe("16:00");
  expect(hourLabel(9, "nl-NL")).toMatch(/^0?9:00$/);
});

test("the edit sheet sends only what changed, and shows the event as it will be", () => {
  const e = ev("e1", [9, 0], [10, 0], { summary: "Plan", location: "Room 1", description: "Agenda" });
  const d = draftOf(e);
  expect(eventEdit(e, d, "Europe/Amsterdam").edit).toEqual({});
  expect(eventEdit(e, { ...d, summary: " Plan v2 " }).edit).toEqual({ summary: "Plan v2" });
  // a cleared location is sent as empty, so Google clears it
  expect(eventEdit(e, { ...d, location: "" }).edit).toEqual({ location: "" });
  const later = eventEdit(e, { ...d, start: atClock(DAY0, 11 * 60), end: atClock(DAY0, 12 * 60) }, "Europe/Amsterdam");
  expect(later.edit).toEqual({ allDay: false, start: atClock(DAY0, 11 * 60), end: atClock(DAY0, 12 * 60), timeZone: "Europe/Amsterdam" });
  expect(later.next).toMatchObject({ start: atClock(DAY0, 11 * 60), end: atClock(DAY0, 12 * 60), summary: "Plan", location: "Room 1" });
  // made all-day over two days: its dates, the last one inclusive as sent and exclusive as Google keeps it
  const allDayEdit = eventEdit(e, { ...d, allDay: true, lastDay: addDays(DAY0, 1) });
  expect(allDayEdit.edit).toEqual({ allDay: true, startDate: "2026-12-02", endDate: "2026-12-03" });
  expect(allDayEdit.next).toMatchObject({ all_day: 1, start_date: "2026-12-02", end_date: "2026-12-04" });
});

test("an all-day event's sheet keeps its days, and notes kept as HTML aren't offered to edit", () => {
  const a = { ...allDay("trip", "2026-12-02", "2026-12-05"), description: "<b>Pack</b> light" };
  const d = draftOf(a);
  expect([isoDay(d.start), isoDay(d.lastDay), d.allDay, d.description]).toEqual(["2026-12-02", "2026-12-04", true, undefined]);
  expect(eventEdit(a, d).edit).toEqual({});
  expect(eventEdit(a, { ...d, lastDay: addDays(d.lastDay, 1) }).edit).toEqual({ allDay: true, startDate: "2026-12-02", endDate: "2026-12-05" });
});

test("the pill says where a moved event went: its time, or its day when it's all day, and whether later times went too", () => {
  const e = ev("t", [9, 0], [10, 0]);
  const later = { ...e, start: e.start + 3600_000, end: e.end + 3600_000 };
  expect(changedText(e, later, "one")).toMatch(/^Moved to 10[:.]00/);
  expect(changedText(e, later, "following")).toMatch(/^This and later moved to 10[:.]00/);
  expect(changedText(e, { ...e, summary: "x" }, "one")).toBe("Event changed");
  const trip = allDay("trip", "2026-12-02", "2026-12-05");
  expect(changedText(trip, movedAllDay(trip, 2).next, "one")).toMatch(/Moved to .*4/);
  // a drag to another day names the day, not just the time
  const nextDay = { ...e, start: e.start + 86400_000, end: e.end + 86400_000 };
  expect(changedText(e, nextDay, "one")).toBe(`Moved to ${dayLabel(nextDay.start)}, ${time(nextDay.start)}`);
  expect(changedText(e, nextDay, "one")).not.toBe(`Moved to ${time(nextDay.start)}`);
  // an edge dragged: its new times, not "moved"
  const shorter = { ...e, start: e.start + 45 * 60_000 };
  expect(changedText(e, shorter, "one")).toBe(`Changed to ${time(shorter.start)} – ${time(e.end)}`);
  expect(changedText(e, shorter, "following")).toBe(`This and later changed to ${time(shorter.start)} – ${time(e.end)}`);
  const longer = { ...trip, end_date: "2026-12-07", end: trip.end + 2 * 86400_000 };
  expect(changedText(trip, longer, "one")).toBe(`Changed to ${dayLabel(new Date(2026, 11, 2).getTime())} – ${dayLabel(new Date(2026, 11, 6).getTime())}`);
});

test("a drag held near an edge scrolls on, faster the nearer it is, and not at all away from the edges", () => {
  expect(edgeSpeed(300, 100, 700)).toBe(0);
  expect(edgeSpeed(144, 100, 700)).toBe(0);
  expect(edgeSpeed(656, 100, 700)).toBe(0);
  const near = edgeSpeed(690, 100, 700), nearer = edgeSpeed(699, 100, 700);
  expect(near).toBeGreaterThan(0);
  expect(nearer).toBeGreaterThan(near);
  expect(edgeSpeed(760, 100, 700)).toBe(14); // past the edge: as fast as it goes
  expect(edgeSpeed(110, 100, 700)).toBeLessThan(0); // up, towards the earlier hours
  expect(edgeSpeed(110, 100, 200)).toBe(0); // a grid too short to have edges to scroll from
});

test("Undo sends back the times, and only the words the change touched: an untitled event's drag undoes", () => {
  const e = { ...ev("t", [9, 0], [10, 0]), summary: "" };
  expect(undoEdit(e, { start: e.start + 3600_000, end: e.end + 3600_000, allDay: false })).toEqual({ start: e.start, end: e.end });
  const trip = allDay("trip", "2026-12-02", "2026-12-05");
  expect(undoEdit(trip, movedAllDay(trip, 2).edit)).toEqual({ allDay: true, startDate: "2026-12-02", endDate: "2026-12-04" });
  const named = { ...e, summary: "Lunch", location: "Café" };
  expect(undoEdit(named, { summary: "Brunch", location: "" })).toEqual({ start: e.start, end: e.end, summary: "Lunch", location: "Café" });
});

test("the weeks the grid's days fall in, and none when no days are asked (the agenda)", () => {
  expect(weeksOf(0, 0)).toEqual([]);
  expect(weeksOf(DAY0, addDays(DAY0, 3))).toEqual([startOfWeek(DAY0)]);
  expect(weeksOf(DAY0, addDays(DAY0, 10))).toEqual([startOfWeek(DAY0), addDays(startOfWeek(DAY0), 7)]);
});

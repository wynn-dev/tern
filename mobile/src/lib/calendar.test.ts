import { expect, test } from "bun:test";
import { addDays, addMonths, bandEnds, busyDays, allDaySpan, chipSlop, fitsLine, focusHour, monthWeeks, onScreen, sameMonth, stickyShift, tapSlops, textWidth, titleFit, dayLabel, time, allDayAt, agendaWhen, changedText, edgeSpeed, movedAllDay, pinchedFirst, shiftedDays, timesOf, undoEdit, weeksOf, titleShift, atClock, canChange, chipAt, dayAt, defaultCalendar, draftOf, dragged, eventEdit, firstShown, hoursScrollMax, letGoAt, linkParts, nearestColumns, pinchedColumns, pinchedHour, pinchedScrollY, rowsShown, scrollYFor, stripMoves, stripWindow, slotAt, startOfWeek, guestTally, hourLabel, inviteEvent, isoDay, layoutAllDay, layoutDay, newEvent, nextSlot, overlapsText, plain, withResponse, stripStatus, longDay, alertsShown, alertText, eventAlerts, typedGuests, alertLabel } from "./calendar";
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

test("the strip rests on a day only on its edge, and a finger let go settles it there unless a glide follows", () => {
  expect(dayAt(3 * 160, 160)).toBe(3);
  expect(dayAt(3 * 160 + 0.3, 160)).toBe(3);
  expect(dayAt(3 * 160 - 0.3, 160)).toBe(3);
  expect(dayAt(3 * 160 + 40, 160)).toBe(null);
  expect(dayAt(480, 0)).toBe(null);
  // iOS's own word on where it goes: nowhere (settles now, on that day), or on to another day (the glide's end settles)
  expect(letGoAt(480, { x: 480 }, 0.8, 160)).toBe(3);
  expect(letGoAt(480.2, { x: 480 }, 0, 160)).toBe(3);
  expect(letGoAt(500, { x: 640 }, 0.8, 160)).toBe(null);
  expect(letGoAt(500, { x: 480 }, -0.2, 160)).toBe(null);
  // no speed: it eases to the day iOS snapped it to, which is where it rests
  expect(letGoAt(500, { x: 480 }, 0, 160)).toBe(3);
  // a flick that iOS sends back onto the day it left still settles: no glide end would come for it
  expect(letGoAt(480, { x: 480 }, -2, 160)).toBe(3);
  // the event may read iOS's target before it is snapped (two delegates, no set order): the snap is done again, the
  // same either way. A short flick back from a day edge whose raw target is short of the day before snaps onto the
  // day the strip is on: it settles now
  for (const target of [{ x: 470 }, { x: 480 }]) expect(letGoAt(480, target, 0.3, 160, false)).toBe(3);
  expect(letGoAt(480, { x: 400 }, -0.3, 160)).toBe(null);
  // one day a swipe (no momentum past it): the day from where the finger let go, whatever the raw target
  for (const target of [{ x: 1200 }, { x: 480 }]) expect(letGoAt(480, target, 3, 160, true)).toBe(3);
  for (const target of [{ x: 0 }, { x: 480 }]) expect(letGoAt(480, target, -3, 160, true)).toBe(3);
  expect(letGoAt(500, { x: 1200 }, 3, 160, true)).toBe(null);
  expect(letGoAt(500, { x: 480 }, -3, 160, true)).toBe(null);
  // raw or snapped, a glide on to another day is left to its end
  for (const target of [{ x: 600 }, { x: 640 }]) expect(letGoAt(500, target, 0.8, 160)).toBe(null);
  // a target a hair off a day edge (the double's rounding) is that day, not the next one the way it went
  expect(letGoAt(480, { x: 480.0000001 }, 0.8, 160)).toBe(3);
  expect(letGoAt(480, { x: 479.9999999 }, -0.8, 160)).toBe(3);
  // one day a swipe, let go a hair past a day edge going on: React Native glides to the next day (it ceils where the
  // finger let go, with no tolerance), so the glide's end settles it, not the day being left now
  expect(letGoAt(160 * 52.0004, { x: 160 * 60 }, 2.64, 160, true)).toBe(null);
  expect(letGoAt(160 * 51.9996, { x: 0 }, -2.64, 160, true)).toBe(null);
  // no target: speed alone says
  expect(letGoAt(480, undefined, 0, 160)).toBe(3);
  expect(letGoAt(470, undefined, 0.005, 160)).toBe(3);
  expect(letGoAt(480, undefined, 0.5, 160)).toBe(null);
  expect(letGoAt(480, { x: 480 }, 0, 0)).toBe(null);
});

test("a swipe draws the strip's days again once a screenful (three days at least) from where they were centred, never at every day", () => {
  for (const columns of [1, 2, 3, 5, 7]) {
    const reach = Math.max(columns, 3);
    expect(stripMoves(100, 100, columns)).toBe(false);
    expect(stripMoves(100 + reach - 1, 100, columns)).toBe(false);
    expect(stripMoves(100 - reach + 1, 100, columns)).toBe(false);
    expect(stripMoves(100 + reach, 100, columns)).toBe(true);
    expect(stripMoves(100 - reach, 100, columns)).toBe(true);
    // wherever a swipe is short of drawing again, the days drawn reach a whole screenful past those on screen either
    // side, so a fling under way has days to land on
    const { lo, hi } = stripWindow(100, columns, 1461);
    for (let at = 100 - reach + 1; at < 100 + reach; at++) {
      expect(lo).toBeLessThanOrEqual(at - columns);
      expect(hi).toBeGreaterThanOrEqual(at + columns * 2);
    }
  }
  // the strip's ends: nothing drawn past them
  expect(stripWindow(2, 7, 1461)).toEqual({ lo: 0, hi: 23 });
  expect(stripWindow(1458, 7, 1461)).toEqual({ lo: 1444, hi: 1461 });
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

test("Repeat: a new event sends its rule; the edit sheet sends a rule changed, and leaves a series it has no rule for alone", () => {
  const one = ev("e1", [9, 0], [10, 0]);
  const d = draftOf(one);
  expect(d.repeat).toBe("");
  expect(newEvent(d).repeat).toBeUndefined();
  expect(newEvent({ ...d, repeat: "FREQ=WEEKLY" }).repeat).toBe("FREQ=WEEKLY");
  const starts = eventEdit(one, { ...d, repeat: "FREQ=WEEKLY" });
  expect(starts.edit).toEqual({ repeat: "FREQ=WEEKLY" });
  expect(starts.next.rrule).toBe("FREQ=WEEKLY");
  const time = ev("standup_1", [9, 0], [9, 15], { recurring_id: "standup", rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" });
  expect(draftOf(time).repeat).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
  expect(eventEdit(time, draftOf(time)).edit).toEqual({});
  const never = eventEdit(time, { ...draftOf(time), repeat: "" });
  expect(never.edit).toEqual({ repeat: "" });
  expect(never.next.rrule).toBeNull();
  // a time of a series whose rule hasn't come: no Repeat to change, and nothing sent for it
  const unknown = ev("x_1", [9, 0], [10, 0], { recurring_id: "x" });
  expect(draftOf(unknown).repeat).toBeUndefined();
  expect(eventEdit(unknown, { ...draftOf(unknown), summary: "y" }).edit).toEqual({ summary: "y" });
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

test("a short event answers a finger's height of taps, without looking taller; a tall one needs none", () => {
  expect(chipSlop(24)).toBe(10);
  expect(24 + 2 * chipSlop(24)).toBeGreaterThanOrEqual(44);
  expect(chipSlop(25)).toBe(10);
  expect(chipSlop(44)).toBe(0);
  expect(chipSlop(120)).toBe(0);
});

test("back-to-back short events share the gap between them for taps: the next one's slop never covers the first", () => {
  // 9:00-9:30 and 9:30-10:00 at the grid's hour height: chips 24 pt tall, one column
  const { placed } = layoutDay(DAY0, [ev("a", [9, 0], [9, 30]), ev("b", [9, 30], [10, 0])], { hour: 52, minHeight: 26 });
  const [a, b] = placed;
  const [sa, sb] = tapSlops(placed);
  expect(a.top + a.height).toBe(b.top);
  // where taps reach: A's to its foot plus its slop, B's from its head less its slop; they meet, never overlap
  expect(b.top + 1 - sb.top).toBeGreaterThanOrEqual(a.top + a.height - 1 + sa.bottom);
  // the free sides keep the whole slop
  expect(sa.top).toBe(chipSlop(24));
  expect(sb.bottom).toBe(chipSlop(24));
  // a chip beside another (not over or under it) keeps its slop; one with room under it keeps the slop that fits
  const side = layoutDay(DAY0, [ev("a", [9, 0], [9, 30]), ev("b", [9, 0], [9, 30]), ev("c", [9, 40], [10, 0])], { hour: 52, minHeight: 26 }).placed;
  const s = tapSlops(side);
  const gap = side[2].top - (side[0].top + side[0].height);
  expect(s[0].bottom).toBe(Math.floor((gap + 2) / 2));
  expect(s[0].top).toBe(chipSlop(24));
});

test("an event whose start is scrolled above the view keeps its title at the view's top, and never past its foot", () => {
  // the chip from 100 to 400, its text 40 tall
  expect(stickyShift(0, 100, 300, 40)).toBe(0); // its start on screen: where it is
  expect(stickyShift(100, 100, 300, 40)).toBe(0);
  expect(stickyShift(250, 100, 300, 40)).toBe(150); // its start 150 above the top: the text follows down
  expect(stickyShift(380, 100, 300, 40)).toBe(260); // near its end: the text rests on its foot
  expect(stickyShift(900, 100, 300, 40)).toBe(260);
  expect(stickyShift(250, 100, 30, 40)).toBe(0); // too short to move in
});

test("VoiceOver's double-tap on an empty day starts at the first whole hour on screen", () => {
  expect(focusHour(0, 52)).toBe(0);
  expect(focusHour(7.5 * 52, 52)).toBe(8);
  expect(focusHour(8 * 52, 52)).toBe(8);
  expect(focusHour(8 * 52 + 1, 52)).toBe(8); // a point past the hour's line is still that hour
  expect(focusHour(8 * 52 + 10, 52)).toBe(9);
  expect(focusHour(24 * 52, 52)).toBe(23);
  expect(onScreen(5, 5, 3)).toBe(true);
  expect(onScreen(7, 5, 3)).toBe(true);
  expect(onScreen(8, 5, 3)).toBe(false);
  expect(onScreen(4, 5, 3)).toBe(false);
});

test("a title fits a narrow chip whole: smaller when that's enough, else a whole word a line, never a word broken", () => {
  expect(titleFit("Design review", 200, 12.5)).toEqual({ size: 12.5 });
  // "Busy" just too wide for the chip: a little smaller, laid out a whole word a line
  const busy = textWidth("Busy", 12.5);
  const fit = titleFit("Busy", busy * 0.9, 12.5);
  expect(fit.lines).toEqual(["Busy"]);
  expect(fit.size).toBeLessThan(12.5);
  expect(fit.size).toBeGreaterThanOrEqual(10);
  expect(textWidth("Busy", fit.size)).toBeLessThanOrEqual(busy * 0.9);
  // far too narrow: a word a line, each cut at its end where it must be, never broken onto the next
  expect(titleFit("Bouldering", 29, 12.5)).toEqual({ size: 10, lines: ["Bouldering"] });
  expect(titleFit("Dinner at Ana's", 29, 12.5, 1, 4)).toEqual({ size: 10, lines: ["Dinner", "at", "Ana's"] });
  expect(titleFit("Search infra: index sharding", 29, 12.5, 1, 2)).toEqual({ size: 10, lines: ["Search", "infra: index sharding"] });
  // short words that fit together share a line
  expect(titleFit("Q4 is on at Northwind", 40, 12.5).lines).toEqual(["Q4 is", "on at", "Northwind"]);
  // a word only just too wide (a week's 42 pt column): its own line, cut at its end if the estimate's a hair narrow,
  // never wrapped by the text itself into "Offsit" over "e pr..."
  const offsite = titleFit("Offsite product review", 29, 12.5, 1, 2);
  expect(offsite.lines?.[0]).toBe("Offsite");
  expect(offsite.lines).toHaveLength(2);
  // the longest word decides, and a larger text size counts
  expect(titleFit("1:1 Priyanka", 50, 12.5).size).toBeLessThan(12.5);
  expect(titleFit("Lunch", 40, 12.5).size).toBe(12.5);
  expect(titleFit("Lunch", 40, 12.5, 1.3).size).toBeLessThan(12.5);
});

test("a narrow chip leaves out a start time it can't show whole", () => {
  expect(fitsLine("20:30", 29, 11)).toBe(false); // a week's column: "20:..." said nothing
  expect(fitsLine("20:30", 100, 11)).toBe(true);
  expect(fitsLine("9:30", 31, 11)).toBe(true);
  expect(fitsLine("9:30", 31, 11, 1.3)).toBe(false); // larger text counts
});

test("the go-to picker's month: whole weeks from Monday, the 1st's week to the last day's", () => {
  const dec = monthWeeks(new Date(2026, 11, 17).getTime()); // December 2026 starts on a Tuesday, ends on a Thursday
  expect(dec.length).toBe(5);
  expect(dec[0][0]).toBe(new Date(2026, 10, 30).getTime());
  expect(dec[0][1]).toBe(new Date(2026, 11, 1).getTime());
  expect(dec.at(-1)!.at(-1)).toBe(new Date(2027, 0, 3).getTime());
  expect(dec.every((w) => w.length === 7 && new Date(w[0]).getDay() === 1)).toBe(true);
  const feb = monthWeeks(new Date(2027, 1, 1).getTime()); // February 2027: Monday the 1st to Sunday the 28th
  expect(feb.length).toBe(4);
  expect(addMonths(new Date(2026, 11, 31).getTime(), 1)).toBe(new Date(2027, 0, 1).getTime());
  expect(addMonths(new Date(2026, 0, 31).getTime(), -1)).toBe(new Date(2025, 11, 1).getTime());
  expect(sameMonth(new Date(2026, 11, 1).getTime(), new Date(2026, 11, 31, 23).getTime())).toBe(true);
  expect(sameMonth(new Date(2026, 11, 1).getTime(), new Date(2025, 11, 1).getTime())).toBe(false);
});

test("the go-to band is rounded where the days on screen start and end, and at each week's edges", () => {
  const [w1, w2] = monthWeeks(new Date(2026, 11, 1).getTime()); // Mon 30 Nov … Sun 6 Dec, Mon 7 … Sun 13 Dec
  const from = new Date(2026, 11, 4).getTime(); // a Friday, with five days on screen: Fri 4 to Tue 8
  const shown = (d: number) => d >= from && d < addDays(from, 5);
  expect(bandEnds(w1, 4, shown)).toEqual({ start: true, end: false });
  expect(bandEnds(w1, 5, shown)).toEqual({ start: false, end: false });
  expect(bandEnds(w1, 6, shown)).toEqual({ start: false, end: true }); // Sunday: the week's edge, not the range's
  expect(bandEnds(w2, 0, shown)).toEqual({ start: true, end: false }); // Monday picks the range up again, rounded
  expect(bandEnds(w2, 1, shown)).toEqual({ start: false, end: true });
  expect(bandEnds(w1, 4, (d) => d === from)).toEqual({ start: true, end: true }); // one day: a whole pill
});

test("an all-day event pressed out on the all-day row covers the days the finger went over, either way", () => {
  expect(allDaySpan(DAY0, 0)).toEqual({ start: DAY0, end: addDays(DAY0, 1) });
  expect(allDaySpan(DAY0, 2)).toEqual({ start: DAY0, end: addDays(DAY0, 3) });
  expect(allDaySpan(DAY0, -2)).toEqual({ start: addDays(DAY0, -2), end: addDays(DAY0, 1) });
});

test("the days with something on: a timed event's day, every day of an all-day one, none outside the range", () => {
  const trip = allDay("trip", "2026-12-01", "2026-12-04"); // the 1st to the 3rd
  const lunch = ev("lunch", [12, 0], [13, 0]); // the 2nd
  const days = busyDays([trip, lunch], addDays(DAY0, -1), addDays(DAY0, 7));
  expect([...days].sort()).toEqual([addDays(DAY0, -1), DAY0, addDays(DAY0, 1)]);
  expect(busyDays([trip], addDays(DAY0, 1), addDays(DAY0, 7)).size).toBe(1);
});

test("VoiceOver's status, picked natively from where the strip rests, covers every day it can rest on before the drawn days catch up", () => {
  // the native view answers from statuses for the days drawn (stripWindow). The strip can be anywhere short of a
  // re-centre (stripMoves: a day less than max(columns, 3) away) when a VoiceOver page scroll moves it a screenful more
  // (columns, and a column for the gutter)
  const total = 1461;
  for (const columns of [1, 2, 3, 5, 7]) {
    for (const centre of [columns * 3, 400, total - columns * 4]) {
      const { lo, hi } = stripWindow(centre, columns, total);
      const reach = Math.max(columns, 3) - 1 + columns + 1;
      for (let i = Math.max(0, centre - reach); i <= Math.min(total - 1, centre + reach); i++) expect(i >= lo && i < hi).toBe(true);
    }
  }
});

test("VoiceOver hears the days the strip shows as it scrolls, not a page count", () => {
  const thu = new Date(2026, 11, 3).getTime();
  expect(stripStatus(thu, 1)).toBe(longDay(thu));
  expect(stripStatus(thu, 3)).toBe(`${longDay(thu)} to ${longDay(new Date(2026, 11, 5).getTime())}`);
  // across a month's end
  expect(stripStatus(new Date(2026, 11, 29).getTime(), 7)).toBe(`${longDay(new Date(2026, 11, 29).getTime())} to ${longDay(new Date(2027, 0, 4).getTime())}`);
});

test("guests in the edit sheet: only a changed list is sent; kept guests keep their answers, new ones haven't answered", () => {
  const me = { name: "Sam", email: "sam@x.io", response: "accepted" as const, self: true, organizer: true };
  const ana = { name: "Ana", email: "ana@x.io", response: "accepted" as const, comment: "Late" };
  const bo = { name: "", email: "bo@x.io", response: "declined" as const };
  const e = ev("m", [9, 0], [10, 0], { attendees: [me, ana, bo] });
  const d = draftOf(e);
  // you aren't one of the guests you can take off
  expect(d.guests!.map((g) => g.email)).toEqual(["ana@x.io", "bo@x.io"]);
  expect(eventEdit(e, { ...d, guests: [...d.guests!].reverse() }).edit).toEqual({});
  const { edit, next } = eventEdit(e, { ...d, guests: [d.guests![0], { name: "Cy", email: "cy@x.io" }] });
  expect(edit).toEqual({ guests: [{ email: "ana@x.io", name: d.guests![0].name }, { email: "cy@x.io", name: "Cy" }] });
  expect(next.attendees).toEqual([me, ana, { name: "Cy", email: "cy@x.io", response: "needsAction" }]);
  // a new event's guests go as addresses
  expect(newEvent({ ...d, guests: [{ name: "Cy", email: "cy@x.io" }] }).guests).toEqual([{ email: "cy@x.io", name: "Cy" }]);
  expect("guests" in newEvent({ ...d, guests: [] })).toBe(false);
});

test("alerts: an event keeps its calendar's until it has its own, emails stay, and the words read as Calendar's", () => {
  const cal = { default_reminders: [{ method: "popup", minutes: 10 }, { method: "email", minutes: 60 }] };
  expect(alertsShown(null, cal, false)).toEqual([10]);
  // Google's calendar alerts are for events with times
  expect(alertsShown(null, cal, true)).toEqual([]);
  expect(alertsShown([], cal, false)).toEqual([]);
  expect(eventAlerts(null)).toBeNull();
  expect(eventAlerts({ useDefault: true })).toBeNull();
  expect(eventAlerts({ useDefault: false, overrides: [{ method: "popup", minutes: 5 }, { method: "email", minutes: 30 }, { method: "popup", minutes: 60 }] })).toEqual([60, 5]);

  const e = ev("a", [9, 0], [10, 0], { reminders: { useDefault: false, overrides: [{ method: "email", minutes: 1440 }, { method: "popup", minutes: 10 }] } });
  const d = draftOf(e);
  expect(d.alerts).toEqual([10]);
  expect(eventEdit(e, d).edit).toEqual({});
  const set = eventEdit(e, { ...d, alerts: [30, 10] });
  expect(set.edit).toEqual({ alerts: [30, 10] });
  // the email reminder Google had stays
  expect(set.next.reminders).toEqual({ useDefault: false, overrides: [{ method: "email", minutes: 1440 }, { method: "popup", minutes: 30 }, { method: "popup", minutes: 10 }] });
  expect(eventEdit(e, { ...d, alerts: null }).edit).toEqual({ alerts: null });
  expect(eventEdit(ev("b", [9, 0], [10, 0]), draftOf(ev("b", [9, 0], [10, 0]))).edit).toEqual({});
  expect(newEvent({ ...d, alerts: null }).alerts).toBeUndefined();
  expect(newEvent({ ...d, alerts: [] }).alerts).toEqual([]);

  expect(alertText(0, false)).toBe("At time of event");
  expect(alertText(5, false)).toBe("5 minutes before");
  expect(alertText(60, false)).toBe("1 hour before");
  expect(alertText(120, false)).toBe("2 hours before");
  expect(alertText(90, false)).toBe("1 hour 30 minutes before");
  expect(alertText(1440, false)).toBe("1 day before");
  expect(alertText(10080, false)).toBe("1 week before");
  expect(alertText(900, true)).toMatch(/^1 day before at 0?9[:.]00/);
  expect(alertText(9540, true)).toMatch(/^1 week before at 0?9[:.]00/);
  expect(alertText(0, true)).toMatch(/^On the day at /);
});

test("Invitees takes what's typed or pasted as guests, each once, you left out, the rest left to fix", () => {
  expect(typedGuests("ana@x.io", [])).toEqual({ add: [{ name: "", email: "ana@x.io" }], rest: "", wrong: [] });
  expect(typedGuests("Ana Lee <Ana@X.io>, bo@x.io; sam@x.io  cy@x.io ana@x.io", ["bo@x.io"], ["sam@x.io"])).toEqual({
    add: [{ name: "Ana Lee", email: "ana@x.io" }, { name: "", email: "cy@x.io" }],
    rest: "",
    wrong: [],
  });
  expect(typedGuests("ana@x.io, dana@", [])).toEqual({ add: [{ name: "", email: "ana@x.io" }], rest: "dana@", wrong: ["dana@"] });
  expect(typedGuests("  ", [])).toEqual({ add: [], rest: "", wrong: [] });
});

test("a name typed in Invitees is one thing to fix, and a quoted comma doesn't split a pasted address", () => {
  // the alert names "Dana Smith", not "Dana" and "Smith"
  expect(typedGuests("Dana Smith", [])).toEqual({ add: [], rest: "Dana Smith", wrong: ["Dana Smith"] });
  expect(typedGuests("Dana Smith, bo@x.io Sam", []).wrong).toEqual(["Dana Smith", "Sam"]);
  // as Mail pastes one: the comma is inside the name's quotes
  expect(typedGuests(`"Smith, Dana" <Dana@x.io>, "Lee; Ana" <ana@x.io>`, [])).toEqual({
    add: [{ name: "Smith, Dana", email: "dana@x.io" }, { name: "Lee; Ana", email: "ana@x.io" }],
    rest: "",
    wrong: [],
  });
  // two named addresses with only a space between
  expect(typedGuests("Ana <ana@x.io> Bo <bo@x.io>", []).add.map((g) => g.email)).toEqual(["ana@x.io", "bo@x.io"]);
});

test("each alert row has its own name, a synced event's third to fifth too", () => {
  expect([0, 1, 2, 3, 4].map(alertLabel)).toEqual(["Alert", "Second Alert", "Third Alert", "Fourth Alert", "Fifth Alert"]);
});

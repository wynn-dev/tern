import { expect, test } from "bun:test";
import { layoutAllDay, layoutDay } from "../src/web/components/calendar";
import { addDays, type CalEvent, daySpan, range, startOfWeek, viewOnlyReason, whenText } from "../src/web/lib/calendar";

const day = new Date(2026, 11, 2).getTime(); // a Wednesday
const at = (h: number, m = 0) => day + (h * 60 + m) * 60_000;
const ev = (id: string, start: number, end: number, more: Partial<CalEvent> = {}): CalEvent => ({
  account_id: "a", calendar_id: "c", id, ical_uid: id, recurring_id: null, summary: id, description: "", location: "", start, end, all_day: 0,
  start_date: "", end_date: "", status: "confirmed", busy: 1, organizer: null, self_response: null, attendees: [], link: "", meet: "", color: null, updated: 0,
  ...more,
});
const byId = (placed: ReturnType<typeof layoutDay>) => Object.fromEntries(placed.map((p) => [p.e.id, p]));

test("events that start together share the day side by side; one alone keeps the whole width", () => {
  const p = byId(layoutDay(day, [ev("a", at(10), at(11)), ev("b", at(10), at(10, 30)), ev("c", at(14), at(15))]));
  expect([p.a.left, p.a.width, p.b.left, p.b.width]).toEqual([0, 50, 50, 50]);
  expect([p.c.left, p.c.width]).toEqual([0, 100]);
});

test("one that starts well after the event it overlaps lies on it, indented, and both keep their width", () => {
  const p = byId(layoutDay(day, [ev("focus", at(13, 30), at(15, 30)), ev("coffee", at(14), at(14, 45))]));
  expect([p.focus.width, p.coffee.width]).toEqual([100, 100]);
  expect(p.coffee.leftPx).toBeGreaterThan(p.focus.leftPx);
  expect(p.coffee.z).toBeGreaterThan(p.focus.z);
  // the event underneath shows only what's above the one lying on it
  expect(p.focus.room).toBeLessThan(p.focus.height);
});

test("a free column to the right is taken up again", () => {
  // b and c sit beside a until 9:15; d starts soon after (too soon to lie on a), takes b's column and c's free one too
  const p = byId(layoutDay(day, [ev("a", at(9), at(12)), ev("b", at(9), at(9, 15)), ev("c", at(9), at(9, 15)), ev("d", at(9, 15), at(9, 40))]));
  expect(p.d.left).toBeCloseTo(100 / 3);
  expect(p.d.width).toBeCloseTo(200 / 3);
});

/** Whether two placed events share any of the day's width. */
const sideOverlap = (a: ReturnType<typeof layoutDay>[number], b: ReturnType<typeof layoutDay>[number]) =>
  Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left) > 0;

test("an event beside one lying on another doesn't widen over it", () => {
  const p = byId(layoutDay(day, [
    ev("standup", at(8, 45), at(9, 15)),
    ev("review", at(9), at(10)),
    ev("oneonone", at(9, 45), at(11)), // lies on review, in its column
    ev("planning", at(10), at(11)), // beside the 1:1, same hours
  ]));
  expect(sideOverlap(p.oneonone, p.planning)).toBe(false);
});

test("one lying on another doesn't take its host's width over a later event beside it", () => {
  // c lies on a; a widens over d's column (they don't overlap), but c does overlap d
  const p = byId(layoutDay(day, [ev("a", at(9), at(9, 45)), ev("c", at(9, 30), at(11)), ev("d", at(9, 45), at(10, 15))]));
  expect(p.c.leftPx).toBeGreaterThan(p.a.leftPx);
  expect(sideOverlap(p.c, p.d)).toBe(false);
  expect(p.a.width).toBe(100);
});

test("an overnight event is cut at midnight on each day, and one ending at midnight stays on its day", () => {
  const late = ev("late", at(23), addDays(day, 1) + 60 * 60_000);
  expect(layoutDay(day, [late])[0].height).toBeGreaterThan(0);
  expect(layoutDay(addDays(day, 1), [late])[0].top).toBe(0);
  expect(daySpan(ev("m", at(22), addDays(day, 1)))).toEqual([day, addDays(day, 1)]);
});

test("all-day events pack into as few rows as fit, clipped to the week", () => {
  const from = startOfWeek(day);
  const allDay = (id: string, s: string, e: string) => ev(id, 0, 0, { all_day: 1, start_date: s, end_date: e });
  const { bars, rows } = layoutAllDay(from, [
    allDay("trip", "2026-11-25", "2026-12-03"), // started last week, ends Wednesday
    allDay("oncall", "2026-12-03", "2026-12-10"), // Thursday into next week
    allDay("holiday", "2026-12-05", "2026-12-06"),
  ]);
  const b = Object.fromEntries(bars.map((x) => [x.e.id, x]));
  expect([b.trip.a, b.trip.b, b.oncall.a, b.oncall.b]).toEqual([0, 3, 3, 7]);
  expect(b.trip.row).toBe(b.oncall.row);
  expect(b.holiday.row).not.toBe(b.oncall.row);
  expect(rows).toBe(2);
  expect(whenText(allDay("x", "2026-12-05", "2026-12-06"))).toBe("All day");
});

test("week and agenda start on the same Monday, so switching keeps your place", () => {
  const [wf, wt] = range(day, "week");
  const [af, at2] = range(day, "agenda");
  expect(new Date(wf).getDay()).toBe(1);
  expect(af).toBe(wf);
  expect([wt, at2]).toEqual([addDays(wf, 7), addDays(wf, 21)]);
});

test("view-only calendars say why in words; writable ones don't", () => {
  expect(viewOnlyReason({ access: "owner", kind: "primary" })).toBe("");
  expect(viewOnlyReason({ access: "reader", kind: "subscribed" })).toContain("Subscribed by URL");
  expect(viewOnlyReason({ access: "freeBusyReader", kind: "shared" })).toContain("free/busy");
  expect(viewOnlyReason({ access: "reader", kind: "shared" })).toContain("Shared with you");
});

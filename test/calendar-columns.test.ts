import { afterAll, beforeAll, expect, test } from "bun:test";
import { layoutAllDay, step } from "../src/web/components/calendar";
import {
  addDays, COLUMN_CHOICES, dayAt, daysBetween, defaultColumns, gridRange, landing, startOfDay, startOfWeek, useCal, visible, type CalEvent,
} from "../src/web/lib/calendar";

// the grid's days side by side, scrolling sideways: in London, so a stretch of days takes in a day the clocks change
const was = process.env.TZ;
beforeAll(() => void (process.env.TZ = "Europe/London"));
afterAll(() => {
  if (was === undefined) delete process.env.TZ;
  else process.env.TZ = was;
});

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();
const wed = day(2026, 12, 2);

test("a wide window shows a week by default, a narrower one fewer days", () => {
  expect(defaultColumns(1512)).toBe(7);
  expect(defaultColumns(1100)).toBe(5);
  expect(defaultColumns(900)).toBe(3);
  expect(defaultColumns(600)).toBe(1);
  for (const w of [400, 800, 1024, 1280, 2000]) expect(COLUMN_CHOICES).toContain(defaultColumns(w));
});

test("a week of columns lands on Monday; fewer land on the day itself", () => {
  expect(landing(wed + 15 * 3600_000, 7)).toBe(day(2026, 11, 30));
  for (const n of [1, 2, 3, 4, 5]) expect(landing(wed + 15 * 3600_000, n)).toBe(wed);
});

test("the days laid out always reach past the days on screen, whatever the first day and the columns", () => {
  for (let i = 0; i < 14; i++) {
    const first = addDays(wed, i);
    const [from, to] = gridRange(first);
    expect(new Date(from).getDay()).toBe(1);
    for (const n of COLUMN_CHOICES) {
      const [a, b] = visible(first, "week", n);
      // a week or more to scroll into on either side
      expect(daysBetween(from, a)).toBeGreaterThanOrEqual(7);
      expect(daysBetween(b, to)).toBeGreaterThanOrEqual(7);
    }
  }
});

test("a scroll comes to rest on the nearest day's edge, inside the days laid out", () => {
  const [from, to] = gridRange(wed);
  const total = daysBetween(from, to);
  const w = 132.5;
  expect(dayAt(from, total, 7, 21 * w, w)).toBe(addDays(from, 21));
  expect(dayAt(from, total, 7, 21 * w + w * 0.4, w)).toBe(addDays(from, 21));
  expect(dayAt(from, total, 7, 21 * w + w * 0.6, w)).toBe(addDays(from, 22));
  expect(dayAt(from, total, 7, -50, w)).toBe(from);
  expect(dayAt(from, total, 7, total * w, w)).toBe(addDays(from, total - 7));
  // not measured yet: nowhere to go
  expect(dayAt(from, total, 7, 500, 0)).toBe(from);
});

test("days are counted by the calendar across the clocks changing", () => {
  // the clocks go forward in London on 28 March 2027: that day is 23 hours long
  const [from, to] = gridRange(day(2027, 3, 29));
  expect(daysBetween(from, to)).toBe(49);
  expect(daysBetween(day(2027, 3, 27), day(2027, 3, 30))).toBe(3);
  expect(startOfDay(addDays(from, daysBetween(from, day(2027, 4, 1))))).toBe(day(2027, 4, 1));
});

test("an all-day event lays out across the whole stretch of days, not just a week", () => {
  const from = startOfWeek(wed);
  const trip = { id: "trip", all_day: 1, start_date: "2026-12-09", end_date: "2026-12-16" } as CalEvent;
  const { bars } = layoutAllDay(from, [trip], 21);
  expect([bars[0].a, bars[0].b]).toEqual([9, 16]);
  expect(layoutAllDay(from, [trip]).bars).toEqual([]);
});

test("the arrows go a day in the grid, the days shown with shift, a week in the agenda", () => {
  expect(step({ mode: "week", cols: 3 }, false)).toBe(1);
  expect(step({ mode: "week", cols: 3 }, true)).toBe(3);
  expect(step({ mode: "agenda", cols: 3 }, false)).toBe(7);
});

test("Today, picking columns and bringing a day into view", () => {
  const today = startOfDay(Date.now());
  const s = useCal.getState;
  useCal.setState({ mode: "week", cols: 7, anchor: addDays(today, 40) });
  s().goToday();
  expect(s().anchor).toBe(startOfWeek(today));
  // with today on screen, fewer columns keep it there
  s().setCols(1);
  expect(s().anchor).toBe(today);
  // a day already on screen doesn't move the grid; one off it lands as Today would
  s().setCols(3);
  s().reveal(addDays(today, 2) + 3600_000);
  expect(s().anchor).toBe(today);
  s().reveal(addDays(today, 10) + 3600_000);
  expect(s().anchor).toBe(addDays(today, 10));
  // and with today off screen, changing the columns keeps the first day
  s().setCols(5);
  expect(s().anchor).toBe(addDays(today, 10));
});

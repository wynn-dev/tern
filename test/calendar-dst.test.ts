import { afterAll, beforeAll, expect, test } from "bun:test";
import { layoutDay } from "../src/web/components/calendar";
import { atClock, type CalEvent, clockHours } from "../src/web/lib/calendar";

// On a day the clocks change the grid still goes by the clock: in London they go forward at 01:00 on 28 March 2027 and
// back at 02:00 on 31 October 2027.
const was = process.env.TZ;
beforeAll(() => void (process.env.TZ = "Europe/London"));
afterAll(() => {
  if (was === undefined) delete process.env.TZ;
  else process.env.TZ = was;
});

const HOUR = 44; // the grid's hour, as in calendar.tsx: the gutter labels hour h at h * HOUR
const ev = (id: string, start: number, end: number): CalEvent => ({
  account_id: "a", calendar_id: "c", id, ical_uid: id, recurring_id: null, summary: id, description: "", location: "", start, end, all_day: 0,
  start_date: "", end_date: "", status: "confirmed", busy: 1, organizer: null, self_response: null, attendees: [], link: "", meet: "", color: null, updated: 0,
});

test("an event at 10:00 on the day the clocks change sits on the 10:00 line, an hour tall", () => {
  for (const [m, d] of [[2, 28], [9, 31]]) {
    const day = new Date(2027, m, d).getTime();
    expect(day + 24 * 3600_000).not.toBe(new Date(2027, m, d + 1).getTime()); // it is a day the clocks change
    const [p] = layoutDay(day, [ev("brunch", new Date(2027, m, d, 10).getTime(), new Date(2027, m, d, 11).getTime())]);
    expect([p.top, p.height]).toEqual([10 * HOUR, HOUR]);
  }
});

test("clicking the 10:00 row and the now-line go by the clock too", () => {
  const day = new Date(2027, 2, 28).getTime();
  expect(new Date(atClock(day, 10 * 60)).getHours()).toBe(10);
  expect(clockHours(new Date(2027, 2, 28, 15, 30).getTime(), day)).toBe(15.5);
  const back = new Date(2027, 9, 31).getTime();
  expect(new Date(atClock(back, 14 * 60 + 30)).toTimeString().slice(0, 5)).toBe("14:30");
});

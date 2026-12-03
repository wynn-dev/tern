import { expect, test } from "bun:test";
import { addDays, AWAY_MS, backToToday, noCalendarYet, startOfDay, useCal } from "./calendar";

const at = (d: string) => new Date(d).getTime();

test("the calendar comes back on today after an hour away, or the next day, and keeps its place after a moment", () => {
  const seen = at("2026-12-03T10:00:00");
  expect(backToToday(seen, seen + 5 * 60_000)).toBe(false);
  expect(backToToday(seen, seen + AWAY_MS + 1)).toBe(true);
  // just past midnight: yesterday isn't today any more, however short the time away
  expect(backToToday(at("2026-12-03T23:55:00"), at("2026-12-04T00:05:00"))).toBe(true);
});

test("coming back after a while puts today on screen and scrolls to now; a day just asked for stays", () => {
  const now = Date.now();
  const s = useCal.getState();
  s.setMode("days");
  s.setShown(3);
  // left on a week further on, a day ago
  s.setAnchor(addDays(now, 9));
  s.setSeen(now - 26 * 3600_000);
  const asked = s.reveal?.n ?? 0;
  useCal.getState().cameBack(now);
  expect(useCal.getState().anchor).toBe(startOfDay(now));
  expect(useCal.getState().reveal).toEqual({ at: now, n: asked + 1 });
  // See in Calendar sets the day just before the calendar opens: it isn't taken back to today
  useCal.getState().setAnchor(addDays(now, 4));
  useCal.getState().cameBack(Date.now());
  expect(useCal.getState().anchor).toBe(startOfDay(addDays(now, 4)));
});

test("with no account yet the calendar says so, as the inbox does; loading or with one, it's the calendar", () => {
  expect(noCalendarYet([])).toMatchObject({ title: "No Accounts Yet", icon: "calendar.badge.plus" });
  expect(noCalendarYet([])?.line).toContain("Tern on your computer");
  expect(noCalendarYet(undefined)).toBeNull();
  expect(noCalendarYet([{ id: "work" }])).toBeNull();
});

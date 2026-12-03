import { expect, test } from "bun:test";
import { addressLines, eventSteps, stepped } from "./a11y";

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const meeting = { start: at(3, 10), end: at(3, 11), all_day: 0 };

test("an event you can change offers VoiceOver the drag's steps: earlier, later, a day either way, longer, shorter", () => {
  expect(eventSteps(meeting).map((s) => s.label)).toEqual([
    "15 Minutes Earlier", "15 Minutes Later", "A Day Earlier", "A Day Later", "15 Minutes Longer", "15 Minutes Shorter",
  ]);
});

test("each step moves or resizes the event as a drag of one step would", () => {
  expect(stepped(meeting, "earlier")).toEqual({ start: at(3, 9, 45), end: at(3, 10, 45) });
  expect(stepped(meeting, "later")).toEqual({ start: at(3, 10, 15), end: at(3, 11, 15) });
  expect(stepped(meeting, "dayLater")).toEqual({ start: at(4, 10), end: at(4, 11) });
  expect(stepped(meeting, "dayEarlier")).toEqual({ start: at(2, 10), end: at(2, 11) });
  expect(stepped(meeting, "longer")).toEqual({ start: at(3, 10), end: at(3, 11, 15) });
  expect(stepped(meeting, "shorter")).toEqual({ start: at(3, 10), end: at(3, 10, 45) });
});

test("a quarter-hour event can't get shorter, an all-day one has no times to step, and an unknown step does nothing", () => {
  const quick = { start: at(3, 10), end: at(3, 10, 15), all_day: 0 };
  expect(eventSteps(quick).map((s) => s.name)).not.toContain("shorter");
  expect(stepped(quick, "shorter")).toBeNull();
  expect(eventSteps({ ...meeting, all_day: 1 })).toEqual([]);
  expect(stepped(meeting, "activate")).toBeNull();
});

test("an address wraps only at the accessibility text sizes", () => {
  expect(addressLines(1)).toBe(1);
  expect(addressLines(1.35)).toBe(1);
  expect(addressLines(1.6)).toBe(3);
  expect(addressLines(3.1)).toBe(3);
});

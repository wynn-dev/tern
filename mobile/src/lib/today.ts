import { startOfDay } from "./format";

/**
 * How long until the next day starts after `now`, plus a moment: what "Yesterday" and "9:41" say flips then. Days aren't
 * all 24 hours (the clocks changing), so it's the next midnight on the calendar, not now plus a day.
 */
export function untilTomorrow(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return next - now.getTime() + 1_000;
}

/** The start of today, by this phone's clock and time zone. */
export const today = (now = new Date()) => startOfDay(now);

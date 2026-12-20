import { expect, test } from "bun:test";
import { addDays, DAY, dayLabel, fromIsoDay, hourLabel, longDay, resetCalendarFormatters, startOfWeek, time } from "./calendar";
import { fullDate, listDate, messageDate, quoteDate, resetFormatters } from "./format";
import { pageOf, unwrapDocument } from "./html";
import { calendarWarmSpan, classifyEventBatch, createSelfEchoTracker, runBounded, sliceEventsForRange } from "./liveSync";
import type { CalEvent, TernEvent } from "./types";

test("self-echo tracker suppresses a single matching SSE echo without hiding subsequent external updates", () => {
  const tracker = createSelfEchoTracker(5_000);
  tracker.record("a1", "t1", 1_000);

  // First SSE echo for our own action is suppressed completely
  const first = classifyEventBatch([{ type: "threads", keys: [["a1", "t1"]] }], tracker, 1_250);
  expect(first).toEqual({
    threadKeys: [],
    invalidateLists: false,
    invalidateAccounts: false,
    invalidateCalendar: false,
    invalidateInvites: false,
  });

  // A second SSE event for the same thread (e.g. a new reply from Gmail) has 0 credits left and invalidates immediately
  const second = classifyEventBatch([{ type: "threads", keys: [["a1", "t1"]] }], tracker, 1_500);
  expect(second).toEqual({
    threadKeys: [["a1", "t1"]],
    invalidateLists: true,
    invalidateAccounts: true,
    invalidateCalendar: false,
    invalidateInvites: true,
  });
});

test("self-echo tracker expires credits after TTL, releases on error, and clears on pairing reset", () => {
  const tracker = createSelfEchoTracker(2_000);
  tracker.record("a1", "t1", 1_000);
  expect(tracker.consume("a1", "t1", 3_000)).toBe(false);

  tracker.record("a1", "t2", 1_000);
  tracker.record("a1", "t2", 1_100);
  tracker.release("a1", "t2");
  expect(tracker.consume("a1", "t2", 1_200)).toBe(true);
  expect(tracker.consume("a1", "t2", 1_300)).toBe(false);

  tracker.record("a1", "t3", 1_000);
  tracker.clear();
  expect(tracker.size(1_100)).toBe(0);
  expect(tracker.consume("a1", "t3", 1_100)).toBe(false);
});

test("mixed batches preserve external thread invalidations and sync/account/ai/calendar events", () => {
  const tracker = createSelfEchoTracker(5_000);
  tracker.record("a1", "mine", 1_000);
  const batch: TernEvent[] = [
    { type: "threads", keys: [["a1", "mine"], ["a1", "other"]] },
    { type: "ai", keys: [["a1", "mine"]] },
  ];
  const decision = classifyEventBatch(batch, tracker, 1_200);
  expect(decision.threadKeys).toEqual([["a1", "other"], ["a1", "mine"]]);
  expect(decision.invalidateLists).toBe(true);
  expect(decision.invalidateAccounts).toBe(true);
  expect(decision.invalidateInvites).toBe(true);
  expect(decision.invalidateCalendar).toBe(false);

  const calOnly = classifyEventBatch([{ type: "calendar", accountId: "a1" }], tracker, 1_300);
  expect(calOnly).toEqual({
    threadKeys: [],
    invalidateLists: false,
    invalidateAccounts: true,
    invalidateCalendar: true,
    invalidateInvites: false,
  });
});

test("calendarWarmSpan covers 6 weeks around today plus the 2-day widget range inside it", () => {
  const day = fromIsoDay("2026-12-20");
  const w0 = startOfWeek(day);
  const span = calendarWarmSpan(day);
  expect(span.from).toBe(addDays(w0, -14));
  expect(span.to).toBe(addDays(w0, 28));
  expect(span.weeks).toHaveLength(6);
  expect(span.weeks[0]).toEqual([addDays(w0, -14), addDays(w0, -7)]);
  expect(span.weeks[5]).toEqual([addDays(w0, 21), addDays(w0, 28)]);
  expect(span.widget).toEqual([day, addDays(day, 2)]);
  expect(span.widget[0]).toBeGreaterThanOrEqual(span.from);
  expect(span.widget[1]).toBeLessThanOrEqual(span.to);
});

test("sliceEventsForRange matches server eventsBetween predicate including all-day ±1d UTC buffer", () => {
  const weekStart = fromIsoDay("2026-12-14");
  const weekEnd = addDays(weekStart, 7);
  const mk = (overrides: Partial<CalEvent>): CalEvent => ({
    account_id: "a1",
    calendar_id: "c1",
    id: "e1",
    summary: "Event",
    start: weekStart + 3_600_000,
    end: weekStart + 7_200_000,
    all_day: 0,
    start_date: "",
    end_date: "",
    status: "confirmed",
    attendees: [],
    reminders: null,
    description: "",
    location: "",
    color: "",
    self_response: null,
    recurring_id: null,
    rrule: null,
    ...overrides,
  }) as CalEvent;

  const timedInside = mk({ id: "timed-in", start: weekStart, end: weekStart + 1000 });
  const timedBefore = mk({ id: "timed-before", start: weekStart - 3_600_000, end: weekStart });
  const timedAfter = mk({ id: "timed-after", start: weekEnd, end: weekEnd + 3_600_000 });
  // All-day event stored as UTC midnight slightly before local weekStart (within ±1 day buffer)
  const allDayEdgeLeft = mk({ id: "allday-left", all_day: 1, start: weekStart - 12 * 3_600_000, end: weekStart - 6 * 3_600_000 });
  const allDayFarLeft = mk({ id: "allday-far-left", all_day: 1, start: weekStart - 2 * DAY, end: weekStart - DAY });
  const allDayEdgeRight = mk({ id: "allday-right", all_day: 1, start: weekEnd + 12 * 3_600_000, end: weekEnd + 36 * 3_600_000 });
  const allDayFarRight = mk({ id: "allday-far-right", all_day: 1, start: weekEnd + DAY, end: weekEnd + 2 * DAY });

  const sliced = sliceEventsForRange(
    [timedInside, timedBefore, timedAfter, allDayEdgeLeft, allDayFarLeft, allDayEdgeRight, allDayFarRight],
    weekStart,
    weekEnd,
  );
  expect(sliced.map((e) => e.id)).toEqual(["timed-in", "allday-left", "allday-right"]);
});

test("runBounded enforces concurrency limit and stops early when cancelled", async () => {
  let active = 0;
  let peak = 0;
  const ran: number[] = [];
  let stop = false;
  await runBounded(
    [1, 2, 3, 4, 5, 6],
    2,
    async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      ran.push(n);
      if (n === 3) stop = true;
      active--;
    },
    () => stop,
  );
  expect(peak).toBeLessThanOrEqual(2);
  expect(ran.length).toBeLessThan(6);
});

test("cached Intl formatters match native Date formatting and survive reset", () => {
  const now = new Date(2026, 11, 20, 14, 0);
  const sample = new Date(2026, 11, 20, 9, 41).getTime();
  const prevYear = new Date(2024, 5, 1, 9, 41).getTime();

  expect(listDate(sample, now)).toBe(new Date(sample).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
  expect(messageDate(prevYear, now)).toBe(
    `${new Date(prevYear).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} at ${new Date(prevYear).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`,
  );
  expect(fullDate(sample)).toBe(
    `${new Date(sample).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} at ${new Date(sample).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`,
  );
  expect(quoteDate(sample)).toBe(
    `${new Date(sample).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} at ${new Date(sample).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`,
  );
  expect(time(sample)).toBe(new Date(sample).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
  expect(dayLabel(sample)).toBe(new Date(sample).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }));
  expect(longDay(sample)).toBe(new Date(sample).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }));
  expect(hourLabel(14, "en-US")).toMatch(/2.*PM/i);
  expect(hourLabel(14, "de-DE")).toMatch(/14:00/);

  resetFormatters();
  resetCalendarFormatters();
  expect(listDate(sample, now)).toBe(new Date(sample).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
  expect(hourLabel(9, "en-US")).toMatch(/9.*AM/i);
});

test("fast pageOf matches unwrapDocument(html).page across body color formats", () => {
  const cases = [
    '<body bgcolor="#efe9df"><table width="600"></table></body>',
    '<body style="margin:0;background:#f4f4f5"><p>x</p></body>',
    '<body bgcolor="#fff" style="background-color:#111"><p>x</p></body>',
    '<body style="background:transparent"><p>x</p></body>',
    '<body bgcolor="red;}</style><script>">x</body>',
    "<p>no body</p>",
  ];
  for (const html of cases) {
    expect(pageOf(html)).toBe(unwrapDocument(html).page);
  }
});

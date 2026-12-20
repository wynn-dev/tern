import { describe, expect, test } from "bun:test";
import { eventSteps } from "@/lib/a11y";
import { addDays, agendaDays, DAY, dayLabel, hourLabel, layoutDay, longDay, startOfDay, startOfWeek, stripStatus, time, whenText } from "@/lib/calendar";
import type { CalEvent } from "@/lib/types";
import { bucketWindowEvents, buildAgendaSections, clampRenderRange, createWeekBatcher, sameEventList, sliceWeekEvents, stepRenderRange } from "./buckets";
import { cachedEventSteps, fastDayLabel, fastHourLabels, fastLongDay, fastMonthTitle, fastStripStatus, fastTime, fastWhenText, opaqueTint, resetFormatCaches } from "./format";

let nextId = 1;
const mk = (over: Partial<CalEvent> = {}): CalEvent => ({
  account_id: "a1",
  calendar_id: "c1",
  id: `ev-${nextId++}`,
  ical_uid: "",
  recurring_id: null,
  summary: "Meeting",
  description: "",
  location: "",
  start: 0,
  end: 0,
  all_day: 0,
  start_date: "",
  end_date: "",
  status: "confirmed",
  busy: 1,
  organizer: null,
  self_response: "accepted",
  attendees: [],
  link: "",
  meet: "",
  color: null,
  updated: 0,
  reminders: null,
  rrule: null,
  ...over,
});

const dayAt = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min, 0, 0).getTime();

describe("sliceWeekEvents & createWeekBatcher", () => {
  test("sliceWeekEvents matches server eventsBetween overlap semantics for timed and all-day events", () => {
    const w = startOfWeek(dayAt(2026, 3, 18)); // Mon Mar 16
    const wEnd = addDays(w, 7); // Mon Mar 23
    const inside = mk({ id: "in", start: addDays(w, 2) + 9 * 3600_000, end: addDays(w, 2) + 10 * 3600_000 });
    const endsAtStart = mk({ id: "ends-at-w", start: w - 3600_000, end: w });
    const startsAtEnd = mk({ id: "starts-at-wEnd", start: wEnd, end: wEnd + 3600_000 });
    const straddlesStart = mk({ id: "straddle-start", start: w - 3600_000, end: w + 3600_000 });
    const straddlesEnd = mk({ id: "straddle-end", start: wEnd - 3600_000, end: wEnd + 3600_000 });
    // all-day event whose UTC bounds sit within the ±1 day buffer for west/east of UTC timezones
    const allDayNearStart = mk({ id: "ad-near-start", all_day: 1, start: w - 2 * DAY, end: w - 12 * 3600_000, start_date: "2026-03-14", end_date: "2026-03-16" });
    const allDayTooEarly = mk({ id: "ad-early", all_day: 1, start: w - 3 * DAY, end: w - DAY, start_date: "2026-03-13", end_date: "2026-03-15" });
    const allDayNearEnd = mk({ id: "ad-near-end", all_day: 1, start: wEnd + 12 * 3600_000, end: wEnd + 2 * DAY, start_date: "2026-03-23", end_date: "2026-03-25" });
    const allDayTooLate = mk({ id: "ad-late", all_day: 1, start: wEnd + DAY, end: wEnd + 2 * DAY, start_date: "2026-03-24", end_date: "2026-03-25" });

    const sliced = sliceWeekEvents(
      [inside, endsAtStart, startsAtEnd, straddlesStart, straddlesEnd, allDayNearStart, allDayTooEarly, allDayNearEnd, allDayTooLate],
      w,
      wEnd,
    );
    expect(sliced.map((e) => e.id)).toEqual(["in", "straddle-start", "straddle-end", "ad-near-start", "ad-near-end"]);
  });

  test("createWeekBatcher coalesces contiguous/nearby weeks into one HTTP call and slices accurately", async () => {
    const calls: { from: number; to: number }[] = [];
    const w0 = startOfWeek(dayAt(2026, 4, 6));
    const w1 = addDays(w0, 7);
    const w2 = addDays(w0, 14);
    const w3 = addDays(w0, 21);

    const e0 = mk({ id: "w0-only", start: w0 + 10 * 3600_000, end: w0 + 11 * 3600_000 });
    const eSpan = mk({ id: "w1-w2-span", start: w2 - 2 * 3600_000, end: w2 + 2 * 3600_000 });
    const e3 = mk({ id: "w3-only", start: w3 + 9 * 3600_000, end: w3 + 10 * 3600_000 });

    const fetchWeek = createWeekBatcher(async (from, to) => {
      calls.push({ from, to });
      return { events: sliceWeekEvents([e0, eSpan, e3], from, to) };
    });

    // Queue out of order in the same microtask
    const [r2, r0, r3, r1] = await Promise.all([
      fetchWeek(w2, addDays(w2, 7)),
      fetchWeek(w0, addDays(w0, 7)),
      fetchWeek(w3, addDays(w3, 7)),
      fetchWeek(w1, addDays(w1, 7)),
    ]);

    expect(calls).toEqual([{ from: w0, to: addDays(w3, 7) }]);
    expect(r0.events.map((e) => e.id)).toEqual(["w0-only"]);
    expect(r1.events.map((e) => e.id)).toEqual(["w1-w2-span"]);
    expect(r2.events.map((e) => e.id)).toEqual(["w1-w2-span"]);
    expect(r3.events.map((e) => e.id)).toEqual(["w3-only"]);
  });

  test("createWeekBatcher splits requests across >14d gaps and propagates errors per group", async () => {
    const calls: { from: number; to: number }[] = [];
    const w0 = startOfWeek(dayAt(2026, 4, 6));
    const wFar = addDays(w0, 42); // 35-day gap from w0+7

    const fetchWeek = createWeekBatcher(async (from, to) => {
      calls.push({ from, to });
      if (from === wFar) throw new Error("network boom");
      return { events: [] };
    });

    const pNear = fetchWeek(w0, addDays(w0, 7));
    const pFar1 = fetchWeek(wFar, addDays(wFar, 7));
    const pFar2 = fetchWeek(addDays(wFar, 7), addDays(wFar, 14));

    const [near, far1, far2] = await Promise.allSettled([pNear, pFar1, pFar2]);
    expect(calls).toEqual([
      { from: w0, to: addDays(w0, 7) },
      { from: wFar, to: addDays(wFar, 14) },
    ]);
    expect(near.status).toBe("fulfilled");
    expect(far1.status).toBe("rejected");
    expect(far2.status).toBe("rejected");
  });
});

describe("bucketWindowEvents & sameEventList", () => {
  test("buckets multi-day, midnight-ending, zero-length, clipped, and all-day events identically to layoutDay", () => {
    const from = dayAt(2026, 3, 7); // crosses spring DST in US/EU zones if local uses DST
    const to = addDays(from, 5);
    const d0 = from;
    const d1 = addDays(from, 1);
    const d2 = addDays(from, 2);
    const d3 = addDays(from, 3);
    const d4 = addDays(from, 4);

    const events = [
      mk({ id: "normal", start: dayAt(2026, 3, 7, 9, 0), end: dayAt(2026, 3, 7, 10, 0) }),
      mk({ id: "ends-midnight", start: dayAt(2026, 3, 7, 22, 0), end: d1 }),
      mk({ id: "multi-day", start: dayAt(2026, 3, 8, 21, 0), end: dayAt(2026, 3, 10, 8, 0) }),
      mk({ id: "zero-midday", start: dayAt(2026, 3, 9, 12, 0), end: dayAt(2026, 3, 9, 12, 0) }),
      mk({ id: "zero-midnight", start: d3, end: d3 }),
      mk({ id: "starts-before", start: addDays(from, -2), end: dayAt(2026, 3, 7, 6, 0) }),
      mk({ id: "outside-after", start: to, end: to + 3600_000 }),
      mk({ id: "all-day", all_day: 1, start: d1, end: d3, start_date: "2026-03-08", end_date: "2026-03-10" }),
      mk({ id: "all-day-out", all_day: 1, start: addDays(to, 1), end: addDays(to, 2), start_date: "2026-03-13", end_date: "2026-03-14" }),
    ];

    const { byDay, allDay } = bucketWindowEvents(events, from, to);
    expect(allDay.map((e) => e.id)).toEqual(["all-day"]);

    // Verify every single day produces the EXACT same layoutDay result from bucketed events vs full array
    for (const d of [d0, d1, d2, d3, d4]) {
      const fromBucket = layoutDay(d, byDay.get(d) ?? [], { hour: 60, minHeight: 26, maxCols: 3 });
      const fromFull = layoutDay(d, events, { hour: 60, minHeight: 26, maxCols: 3 });
      expect(fromBucket.placed.map((p) => p.e.id)).toEqual(fromFull.placed.map((p) => p.e.id));
      expect(fromBucket.more.length).toBe(fromFull.more.length);
    }

    // Explicit sanity checks on midnight-ending & multi-day
    expect((byDay.get(d0) ?? []).map((e) => e.id)).toEqual(["normal", "ends-midnight", "starts-before"]);
    expect((byDay.get(d1) ?? []).map((e) => e.id)).toEqual(["multi-day"]);
    expect((byDay.get(d2) ?? []).map((e) => e.id)).toEqual(["multi-day", "zero-midday"]);
    expect((byDay.get(d3) ?? []).map((e) => e.id)).toEqual(["multi-day"]);
    expect(byDay.get(d4)).toBeUndefined();
  });

  test("sameEventList checks element-wise pointer equality", () => {
    const a = mk({ id: "a" });
    const b = mk({ id: "b" });
    expect(sameEventList([a, b], [a, b])).toBe(true);
    expect(sameEventList([a, b], [a, { ...b }])).toBe(false);
    expect(sameEventList([a], [a, b])).toBe(false);
    expect(sameEventList(undefined, undefined)).toBe(true);
    expect(sameEventList([], undefined)).toBe(false);
  });
});

describe("buildAgendaSections matches agendaDays verbatim", () => {
  test("matches agendaDays across timed, multi-day, all-day, unsorted, and empty today", () => {
    const from = dayAt(2026, 5, 1);
    const to = addDays(from, 28);
    const todayEmpty = addDays(from, 5);
    const todayBusy = addDays(from, 2);

    const events = [
      mk({ id: "z-late", summary: "Zebra", start: dayAt(2026, 5, 3, 14, 0), end: dayAt(2026, 5, 3, 15, 0) }),
      mk({ id: "a-same", summary: "Alpha", start: dayAt(2026, 5, 3, 14, 0), end: dayAt(2026, 5, 3, 15, 0) }),
      mk({ id: "early", summary: "Standup", start: dayAt(2026, 5, 3, 9, 0), end: dayAt(2026, 5, 3, 9, 30) }),
      mk({ id: "allday-multi", all_day: 1, summary: "Offsite", start: dayAt(2026, 5, 2), end: dayAt(2026, 5, 5), start_date: "2026-05-02", end_date: "2026-05-05" }),
      mk({ id: "timed-multi", summary: "Overnight", start: dayAt(2026, 5, 10, 22, 0), end: dayAt(2026, 5, 12, 6, 0) }),
      mk({ id: "ends-midnight", summary: "Late Night", start: dayAt(2026, 5, 15, 23, 0), end: dayAt(2026, 5, 16, 0, 0) }),
      mk({ id: "out-before", summary: "Old", start: dayAt(2026, 4, 20, 9, 0), end: dayAt(2026, 4, 20, 10, 0) }),
      mk({ id: "out-after", summary: "Future", start: dayAt(2026, 6, 10, 9, 0), end: dayAt(2026, 6, 10, 10, 0) }),
    ];

    for (const today of [todayEmpty, todayBusy]) {
      const expected = agendaDays(from, to, events, today).map(({ day, events: list }) => ({
        day,
        data: list.length ? list : [null],
      }));
      const actual = buildAgendaSections(from, to, events, today);
      expect(actual).toEqual(expected);
    }
  });
});

describe("format.ts matches lib/calendar.ts and lib/a11y.ts verbatim", () => {
  test("fastTime, fastDayLabel, fastLongDay, fastHourLabels, fastStripStatus, fastWhenText, fastMonthTitle", () => {
    resetFormatCaches();
    const d1 = dayAt(2026, 3, 18, 9, 30);
    const d2 = dayAt(2026, 3, 18, 17, 45);
    const d3 = dayAt(2026, 3, 20, 0, 5);
    const d4 = dayAt(2026, 4, 2, 13, 0);

    for (const ms of [d1, d2, d3, d4]) {
      expect(fastTime(ms)).toBe(time(ms));
      expect(fastTime(ms)).toBe(time(ms)); // second hit from cache
      expect(fastLongDay(ms)).toBe(longDay(ms));
      expect(fastDayLabel(ms, "short")).toBe(dayLabel(ms));
      expect(fastDayLabel(ms, "narrow")).toBe(dayLabel(ms, { weekday: "narrow" }));
      expect(fastDayLabel(ms, "weekdayLong")).toBe(dayLabel(ms, { weekday: "long" }));
      expect(fastDayLabel(ms, "weekdayShort")).toBe(dayLabel(ms, { weekday: "short" }));
      expect(fastDayLabel(ms, "dayMonth")).toBe(dayLabel(ms, { day: "numeric", month: "long" }));
    }

    const hours = fastHourLabels();
    expect(hours.length).toBe(24);
    for (let h = 0; h < 24; h++) {
      expect(hours[h]).toBe(hourLabel(h));
    }

    const baseDay = startOfDay(d1);
    expect(fastStripStatus(baseDay, 1)).toBe(stripStatus(baseDay, 1));
    expect(fastStripStatus(baseDay, 3)).toBe(stripStatus(baseDay, 3));
    expect(fastStripStatus(baseDay, 7)).toBe(stripStatus(baseDay, 7));

    const samples = [
      mk({ start: d1, end: d2 }),
      mk({ start: d1, end: d3 }),
      mk({ all_day: 1, start: baseDay, end: addDays(baseDay, 1), start_date: "2026-03-18", end_date: "2026-03-19" }),
      mk({ all_day: 1, start: baseDay, end: addDays(baseDay, 3), start_date: "2026-03-18", end_date: "2026-03-21" }),
    ];
    for (const e of samples) {
      expect(fastWhenText(e, false)).toBe(whenText(e, false));
      expect(fastWhenText(e, true)).toBe(whenText(e, true));
    }

    // fastMonthTitle same-month & cross-month
    const sameRef = new Date(baseDay).toLocaleDateString(undefined, { month: "long", year: "numeric" });
    expect(fastMonthTitle(baseDay, addDays(baseDay, 2))).toBe(sameRef);
    const crossEnd = dayAt(2026, 4, 2);
    const crossRef = `${new Date(baseDay).toLocaleDateString(undefined, { month: "short" })} – ${new Date(crossEnd).toLocaleDateString(undefined, { month: "short", year: "numeric" })}`;
    expect(fastMonthTitle(baseDay, crossEnd)).toBe(crossRef);

    // resetFormatCaches still formats identically
    resetFormatCaches();
    expect(fastTime(d1)).toBe(time(d1));
    expect(fastLongDay(d1)).toBe(longDay(d1));
    expect(fastHourLabels()[14]).toBe(hourLabel(14));
  });

  test("cachedEventSteps matches eventSteps verbatim and returns stable references", () => {
    const allDay = { start: 0, end: DAY, all_day: 1 };
    const shortEv = { start: 0, end: 15 * 60_000, all_day: 0 };
    const longEv = { start: 0, end: 60 * 60_000, all_day: 0 };

    for (const ev of [allDay, shortEv, longEv]) {
      expect(cachedEventSteps(ev, false)).toEqual([]);
      expect(cachedEventSteps(ev, true)).toEqual(eventSteps(ev));
    }
    expect(cachedEventSteps(longEv, true)).toBe(cachedEventSteps(longEv, true));
    expect(cachedEventSteps(allDay, true)).toBe(cachedEventSteps(allDay, true));
    expect(cachedEventSteps(longEv, false)).toBe(cachedEventSteps(shortEv, false));
  });
  test("opaqueTint pre-blends hex colors identically over light (#fff) and dark (#000) backgrounds", () => {
    // pure blue #007aff over white at 0.22: R=Math.round(0*0.22 + 255*0.78)=199, G=Math.round(122*0.22 + 255*0.78)=226, B=Math.round(255*0.22 + 255*0.78)=255
    expect(opaqueTint("#007aff", 0.22, false)).toBe("rgb(199,226,255)");
    // pure blue #007aff over black at 0.22: R=0, G=Math.round(122*0.22)=27, B=Math.round(255*0.22)=56
    expect(opaqueTint("#007aff", 0.22, true)).toBe("rgb(0,27,56)");
    // 3-digit hex expands cleanly
    expect(opaqueTint("#f00", 0.5, false)).toBe("rgb(255,128,128)");
    expect(opaqueTint("#f00", 0.5, true)).toBe("rgb(128,0,0)");
    // invalid hex falls back to system gray (142, 142, 147) matching lib/calendar.ts tint()
    expect(opaqueTint("xyz", 1, false)).toBe("rgb(142,142,147)");
    // repeated hits return identical cached string
    expect(opaqueTint("#007aff", 0.22, false)).toBe("rgb(199,226,255)");
  });
});

describe("clampRenderRange & stepRenderRange", () => {
  test("initial mount starts with visible days + 1 neighbor and steps 1 column per frame to full stripWindow", () => {
    const lo = 724, hi = 739, first = 730, columns = 3; // 3-day grid, 15 cols total
    let r = clampRenderRange(null, lo, hi, first, columns);
    expect(r).toEqual({ lo: 729, hi: 734 }); // visible [730..732] + 1 each side
    const steps: { lo: number; hi: number }[] = [];
    while (r.lo > lo || r.hi < hi) {
      const next = stepRenderRange(r, lo, hi, 1);
      // each step adds exactly 1 total column so no single frame mounts 2-6 busy columns
      expect((next.hi - next.lo) - (r.hi - r.lo)).toBe(1);
      r = next;
      steps.push(r);
    }
    expect(steps.length).toBe(10);
    expect(steps[0]).toEqual({ lo: 729, hi: 735 }); // ties favor forward/right
    expect(steps[1]).toEqual({ lo: 728, hi: 735 }); // then balances left
    expect(steps[steps.length - 1]).toEqual({ lo: 724, hi: 739 });
    // stable reference once converged
    expect(clampRenderRange(r, lo, hi, first + 1, columns)).toBe(r);
    expect(stepRenderRange(r, lo, hi, 1)).toBe(r);
  });

  test("swipe settle shift trims old tail, preserves mounted middle, and expands new tail 1 column per frame", () => {
    // Previously full [724, 739), swipe 3 days right -> target [727, 742), first = 733
    const prev = { lo: 724, hi: 739 };
    const clamped = clampRenderRange(prev, 727, 742, 733, 3);
    expect(clamped).toEqual({ lo: 727, hi: 739 }); // trimmed left 3, kept 12 mounted untouched
    const s1 = stepRenderRange(clamped, 727, 742, 1);
    expect(s1).toEqual({ lo: 727, hi: 740 });
    const s2 = stepRenderRange(s1, 727, 742, 1);
    expect(s2).toEqual({ lo: 727, hi: 741 });
    const s3 = stepRenderRange(s2, 727, 742, 1);
    expect(s3).toEqual({ lo: 727, hi: 742 });
    expect(stepRenderRange(s3, 727, 742, 1)).toBe(s3);
  });

  test("far jump with non-overlapping window resets cleanly to new visible core + 1 neighbor", () => {
    const prev = { lo: 724, hi: 739 };
    const jumped = clampRenderRange(prev, 820, 835, 826, 3);
    expect(jumped).toEqual({ lo: 825, hi: 830 });
  });
});

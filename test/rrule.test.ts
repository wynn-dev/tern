import { expect, test } from "bun:test";
import { expandRule, ruleProblem, untilMs } from "../src/server/rrule";

const TZ = "Europe/Amsterdam";
const H = 3600_000;
/** Amsterdam wall-clock dates of the times: "2027-03-26 09:30". */
const local = (ms: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, dateStyle: "short", timeStyle: "short" }).format(ms);
const times = (rule: string, startIso: string, opts: { allDay?: boolean; to?: string; max?: number } = {}) => {
  const start = Date.parse(startIso);
  return expandRule(rule, { start, end: start + H, allDay: !!opts.allDay }, { to: Date.parse(opts.to ?? "2028-01-01T00:00:00Z"), timeZone: TZ, max: opts.max ?? 8 });
};

test("Repeat's rules pass; anything Google's Repeat can't say from a phone, or that isn't a rule, says why", () => {
  for (const ok of ["FREQ=DAILY", "FREQ=WEEKLY;INTERVAL=2", "FREQ=MONTHLY;UNTIL=20270305", "RRULE:FREQ=YEARLY;UNTIL=20270305T225959Z", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "FREQ=MONTHLY;BYDAY=3FR", "FREQ=MONTHLY;BYDAY=-1SU;COUNT=4"])
    expect([ok, ruleProblem(ok)]).toEqual([ok, null]);
  expect(ruleProblem("FREQ=SECONDLY")).toContain("every day, week, month or year");
  expect(ruleProblem("FREQ=DAILY;INTERVAL=0")).toContain("1 to 999");
  expect(ruleProblem("FREQ=DAILY;FREQ=WEEKLY")).toContain("isn't a repeat rule");
  expect(ruleProblem("FREQ=DAILY;X-NAME=1")).toContain("isn't a repeat rule");
  expect(ruleProblem("FREQ=DAILY\nEXDATE:20270101")).toContain("isn't a repeat rule");
  expect(ruleProblem("FREQ=DAILY;UNTIL=2027-03-05")).toContain("end isn't a date");
  expect(ruleProblem("FREQ=DAILY;UNTIL=20270305;COUNT=2")).toContain("not both");
});

test("an UNTIL with a time is that moment; a date alone takes in its whole day", () => {
  expect(untilMs("20270305T225959Z")).toBe(Date.parse("2027-03-05T22:59:59Z"));
  expect(untilMs("20270305", 0)).toBe(Date.parse("2027-03-06T00:00:00Z") - 1);
  expect(untilMs(undefined)).toBe(Infinity);
});

test("every weekday keeps its clock time across the change to summer time", () => {
  // Friday 26 March 2027, the clocks go forward on Sunday the 28th
  expect(times("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "2027-03-26T08:30:00Z", { max: 3 }).map((t) => local(t.start))).toEqual(["2027-03-26 09:30", "2027-03-29 09:30", "2027-03-30 09:30"]);
});

test("every 2 weeks on Tue and Thu until a date, the first week from the event's own day", () => {
  // Thursday 7 January 2027
  expect(times("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;UNTIL=20270205T225959Z", "2027-01-07T15:00:00Z").map((t) => local(t.start))).toEqual([
    "2027-01-07 16:00", "2027-01-19 16:00", "2027-01-21 16:00", "2027-02-02 16:00", "2027-02-04 16:00",
  ]);
});

test("monthly on the 3rd Friday or the last Sunday; on the 31st, a month without one is skipped", () => {
  expect(times("FREQ=MONTHLY;BYDAY=3FR", "2027-01-15T18:00:00Z", { max: 3 }).map((t) => local(t.start).slice(0, 10))).toEqual(["2027-01-15", "2027-02-19", "2027-03-19"]);
  expect(times("FREQ=MONTHLY;BYDAY=-1SU", "2027-01-31T10:00:00Z", { max: 3 }).map((t) => local(t.start).slice(0, 10))).toEqual(["2027-01-31", "2027-02-28", "2027-03-28"]);
  expect(times("FREQ=MONTHLY", "2027-01-31T10:00:00Z", { max: 3 }).map((t) => local(t.start).slice(0, 10))).toEqual(["2027-01-31", "2027-03-31", "2027-05-31"]);
});

test("a yearly all-day event by its dates; COUNT and the window end it", () => {
  const all = times("FREQ=YEARLY;COUNT=3", "2026-12-12T00:00:00Z", { allDay: true, to: "2040-01-01T00:00:00Z" });
  expect(all.map((t) => new Date(t.start).toISOString())).toEqual(["2026-12-12T00:00:00.000Z", "2027-12-12T00:00:00.000Z", "2028-12-12T00:00:00.000Z"]);
  expect(all[0].end - all[0].start).toBe(H);
  expect(times("FREQ=DAILY;UNTIL=20270103", "2027-01-01T00:00:00Z", { allDay: true })).toHaveLength(3);
  expect(times("FREQ=DAILY", "2027-01-01T09:00:00Z", { to: "2027-01-04T00:00:00Z" })).toHaveLength(3);
});

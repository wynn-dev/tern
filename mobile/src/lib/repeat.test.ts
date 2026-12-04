import { expect, test } from "bun:test";
import { defaultEnd, eventRepeatText, endNotBefore, REPEATS, repeatChoice, repeatEnd, repeatText, untilDay, withChoice, withEnd } from "./repeat";

const at = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();
const NOW = at(2026, 12, 4, 12);
const START = at(2026, 12, 1, 9, 30); // a Tuesday
const on = (ms: number, year = false) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "long", ...(year && { year: "numeric" }) });
const say = (rule: string, start = START, allDay = false) => repeatText(rule, start, allDay, NOW);

test("how often, in Calendar's words", () => {
  expect(say("FREQ=DAILY")).toBe("Every day");
  expect(say("FREQ=DAILY;INTERVAL=3")).toBe("Every 3 days");
  expect(say("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")).toBe("Every weekday");
  expect(say("FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR")).toBe("Every weekday");
  expect(say("FREQ=WEEKLY")).toBe("Every week");
  // the event's own weekday says nothing more
  expect(say("FREQ=WEEKLY;BYDAY=TU")).toBe("Every week");
  expect(say("FREQ=WEEKLY;INTERVAL=2")).toBe("Every 2 weeks");
  expect(say("FREQ=WEEKLY;BYDAY=TH")).toBe("Every week on Thursday");
  // Monday first, whatever order Google sends them in
  expect(say("FREQ=WEEKLY;INTERVAL=2;BYDAY=TH,TU;WKST=SU")).toBe("Every 2 weeks on Tue, Thu");
  expect(say("FREQ=MONTHLY")).toBe("Every month");
  expect(say("FREQ=MONTHLY;BYMONTHDAY=1")).toBe("Every month");
  expect(say("FREQ=MONTHLY;BYMONTHDAY=15")).toBe("Monthly on the 15th");
  expect(say("FREQ=MONTHLY;BYDAY=3FR")).toBe("Monthly on the 3rd Friday");
  expect(say("FREQ=MONTHLY;BYDAY=FR;BYSETPOS=1")).toBe("Monthly on the 1st Friday");
  expect(say("FREQ=MONTHLY;INTERVAL=2;BYDAY=-1SU")).toBe("Every 2 months on the last Sunday");
  expect(say("FREQ=YEARLY")).toBe("Every year");
  expect(say("FREQ=YEARLY;INTERVAL=2")).toBe("Every 2 years");
  expect(say("FREQ=YEARLY;BYMONTH=11;BYDAY=4TH")).toBe("Yearly on the 4th Thursday of November");
  expect(say("RRULE:FREQ=DAILY")).toBe("Every day");
});

test("what it can't put in words says only that it repeats", () => {
  expect(say("FREQ=HOURLY")).toBeNull();
  expect(say("FREQ=WEEKLY;BYWEEKNO=20")).toBeNull();
  expect(say("FREQ=DAILY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR")).toBeNull();
  expect(say("FREQ=MONTHLY;BYDAY=MO,FR")).toBeNull();
  expect(say("")).toBeNull();
});

test("how it ends: on a day (its year when not this one's), after so many times", () => {
  expect(say("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20261231T225959Z")).toBe(`Every weekday, until ${on(at(2026, 12, 31))}`);
  expect(say("FREQ=WEEKLY;UNTIL=20270305")).toBe(`Every week, until ${on(at(2027, 3, 5), true)}`);
  expect(say("FREQ=DAILY;COUNT=10")).toBe("Every day, 10 times");
  expect(say("FREQ=DAILY;COUNT=1")).toBe("Every day, once");
});

test("an end at a time before the event's clock time is the day before's", () => {
  // Google ends a series cut at a time with the last second before it
  const until = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, "");
  expect(untilDay(until(new Date(at(2027, 3, 5, 9, 29) + 59_000)), START, false)).toBe(at(2027, 3, 4));
  expect(untilDay(until(new Date(at(2027, 3, 5, 23, 59))), START, false)).toBe(at(2027, 3, 5));
  expect(untilDay("20270305", START, false)).toBe(at(2027, 3, 5));
  expect(untilDay("20270305", at(2026, 12, 1), true)).toBe(at(2027, 3, 5));
  expect(untilDay("20270305T093000", START, false)).toBe(at(2027, 3, 5));
  expect(untilDay("soon", START, false)).toBeNull();
});

test("Repeat's choices: which one a rule is, the end aside", () => {
  const label = (rule: string) => repeatChoice(rule, START)?.label ?? null;
  expect(label("")).toBe("Never");
  expect(label("FREQ=DAILY;INTERVAL=1")).toBe("Every Day");
  expect(label("FREQ=WEEKLY;BYDAY=TU;UNTIL=20270305T225959Z")).toBe("Every Week");
  expect(label("FREQ=WEEKLY;WKST=MO;INTERVAL=2")).toBe("Every 2 Weeks");
  expect(label("FREQ=MONTHLY;BYMONTHDAY=1;COUNT=5")).toBe("Every Month");
  expect(label("FREQ=YEARLY")).toBe("Every Year");
  // more than Repeat's choices say: shown as it is, kept unless another is picked
  expect(label("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")).toBeNull();
  expect(label("FREQ=WEEKLY;BYDAY=TH")).toBeNull();
  expect(label("FREQ=MONTHLY;BYDAY=3FR")).toBeNull();
  expect(REPEATS.map((r) => r.label)).toEqual(["Never", "Every Day", "Every Week", "Every 2 Weeks", "Every Month", "Every Year"]);
});

test("another choice keeps the end; Never drops it all", () => {
  expect(withChoice("FREQ=WEEKLY;BYDAY=TU;UNTIL=20270305T225959Z", "FREQ=MONTHLY")).toBe("FREQ=MONTHLY;UNTIL=20270305T225959Z");
  expect(withChoice("FREQ=DAILY;COUNT=4", "FREQ=WEEKLY;INTERVAL=2")).toBe("FREQ=WEEKLY;INTERVAL=2;COUNT=4");
  expect(withChoice("", "FREQ=YEARLY")).toBe("FREQ=YEARLY");
  expect(withChoice("FREQ=DAILY;COUNT=4", "")).toBe("");
});

test("End Repeat: the whole of the day picked, until it's taken off", () => {
  const day = at(2027, 3, 5);
  const timed = withEnd("FREQ=WEEKLY;COUNT=3", day, false);
  expect(timed).toMatch(/^FREQ=WEEKLY;UNTIL=\d{8}T\d{6}Z$/);
  expect(repeatEnd(timed, START, false)).toEqual({ day });
  // the day's last second here, written in UTC
  const stamp = timed.split("UNTIL=")[1];
  expect(Date.UTC(+stamp.slice(0, 4), +stamp.slice(4, 6) - 1, +stamp.slice(6, 8), +stamp.slice(9, 11), +stamp.slice(11, 13), +stamp.slice(13, 15))).toBe(at(2027, 3, 6) - 1000);
  expect(withEnd("FREQ=YEARLY", day, true)).toBe("FREQ=YEARLY;UNTIL=20270305");
  expect(repeatEnd("FREQ=YEARLY;UNTIL=20270305", at(2026, 12, 1), true)).toEqual({ day });
  expect(withEnd(timed, null, false)).toBe("FREQ=WEEKLY");
  expect(repeatEnd("FREQ=WEEKLY", START, false)).toEqual({ never: true });
  expect(repeatEnd("FREQ=WEEKLY;COUNT=3", START, false)).toEqual({ count: 3 });
});

test("End Repeat starts a month on for daily and weekly events, a year on for the others", () => {
  expect(defaultEnd("FREQ=WEEKLY;INTERVAL=2", START)).toBe(at(2027, 1, 1));
  expect(defaultEnd("FREQ=DAILY", START)).toBe(at(2027, 1, 1));
  expect(defaultEnd("FREQ=MONTHLY", START)).toBe(at(2027, 12, 1));
});

test("a start moved past the end takes the end with it", () => {
  const rule = withEnd("FREQ=DAILY", at(2026, 12, 10), false);
  expect(endNotBefore(rule, START, false)).toBe(rule);
  expect(repeatEnd(endNotBefore(rule, at(2026, 12, 20, 9, 30), false), at(2026, 12, 20, 9, 30), false)).toEqual({ day: at(2026, 12, 20) });
  expect(endNotBefore("FREQ=DAILY;COUNT=2", at(2027, 1, 1), false)).toBe("FREQ=DAILY;COUNT=2");
});

test("the event's sheet says its rule, or that it repeats", () => {
  const e = { rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", all_day: 0, start: START, end: START + 900_000, start_date: "", end_date: "" };
  expect(eventRepeatText(e, NOW)).toBe("Every weekday");
  expect(eventRepeatText({ ...e, rrule: null }, NOW)).toBe("Repeats");
  expect(eventRepeatText({ ...e, rrule: "FREQ=SECONDLY" }, NOW)).toBe("Repeats");
  // an all-day one by its date, wherever the phone is
  const birthday = { rrule: "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=14", all_day: 1, start: Date.UTC(2027, 2, 14), end: Date.UTC(2027, 2, 15), start_date: "2027-03-14", end_date: "2027-03-15" };
  expect(eventRepeatText(birthday, NOW)).toBe("Every year");
});

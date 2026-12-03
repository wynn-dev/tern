// The demo's invite says the time its card shows: both are Amsterdam's 10:00, whatever zone the server runs in.
import { expect, test } from "bun:test";
import { demoInviteTime, demoInviteWords } from "../src/server/demo-calendar";

const amsterdam = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);

test("the invite is at 10:00–11:00 in Amsterdam on the next working day, in winter and in summer", () => {
  // Thursday evening in December (CET): Friday
  const winter = demoInviteTime(Date.parse("2026-12-03T19:00:00Z"));
  expect(new Date(winter.start).toISOString()).toBe("2026-12-04T09:00:00.000Z");
  expect([amsterdam(winter.start), amsterdam(winter.end)]).toEqual(["Fri 10:00", "Fri 11:00"]);
  // Friday in July (CEST): over the weekend to Monday
  const summer = demoInviteTime(Date.parse("2026-07-03T09:00:00Z"));
  expect(new Date(summer.start).toISOString()).toBe("2026-07-06T08:00:00.000Z");
  // late on Sunday in UTC is already Monday in Amsterdam: the next working day is Tuesday
  expect(amsterdam(demoInviteTime(Date.parse("2026-12-06T23:30:00Z")).start)).toBe("Tue 10:00");
});

test("the mail words the invite's own time, naming the zone as Google's does", () => {
  const t = demoInviteTime(Date.parse("2026-12-03T19:00:00Z"));
  expect(demoInviteWords(t, "short")).toBe("Fri 4 Dec 10:00 (CET)");
  expect(demoInviteWords(t, "long")).toBe("Friday 4 December · 10:00 – 11:00 (Central European Standard Time - Amsterdam)");
  expect(demoInviteWords(t, "summary")).toBe("Friday 4 December 10:00–11:00");
});

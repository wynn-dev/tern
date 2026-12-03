import { expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { createApi } from "./api";
import { atClock, dayOf, startOfDay } from "./calendar";
import { calendarKeys, createEvent, respondToEvent, respondToInvite } from "./calendar-data";
import type { CalEvent, Invite } from "./types";

// the phone's real API client over a fake server, and a real query cache: what the screens show is what's cached
type Call = { method: string; url: string; body: unknown };
function server(answer: (c: Call) => Response | Promise<Response> = () => json({ ok: true })) {
  const calls: Call[] = [];
  const f = async (url: string, init?: RequestInit) => {
    const c = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    expect((init?.headers as Record<string, string>)["x-tern"]).toBe("1");
    return answer(c);
  };
  return { calls, api: createApi(() => ({ server: "http://tern", token: "tok" }), { fetch: f }) };
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const day = startOfDay(new Date(2026, 11, 2).getTime());
const ev = (id: string, extra: Partial<CalEvent> = {}): CalEvent => ({
  account_id: "a1", calendar_id: "me@example.com", id, ical_uid: `${id}@x`, recurring_id: null, summary: id, description: "", location: "",
  start: atClock(day, 600), end: atClock(day, 660), all_day: 0, start_date: "", end_date: "", status: "confirmed", busy: 1, organizer: null,
  self_response: "needsAction", attendees: [], link: "", meet: "", color: null, updated: 0, ...extra,
});
const invite = (event: CalEvent | null): Invite => ({
  message_id: "m1", event, calendar: null, response: "needsAction", conflicts: [], granted: true,
  ics: { method: "REQUEST", uid: "standup@x", sequence: 0, summary: "Standup", description: "", location: "", start: 0, end: 0, all_day: false, start_date: "", end_date: "", organizer: null, attendees: [], rrule: "", status: "CONFIRMED" },
});
const cached = (qc: QueryClient, from: number, to: number) => qc.getQueryData<{ events: CalEvent[] }>(calendarKeys.events(from, to))!.events;

test("Yes on an event shows at once on every time it repeats, and tells Tern", async () => {
  const qc = new QueryClient();
  const series = [ev("standup_1", { recurring_id: "standup" }), ev("standup_2", { recurring_id: "standup" }), ev("other")];
  qc.setQueryData(calendarKeys.events(day, day + 7 * 86400_000), { events: series });
  // Tern answers only once the list has been looked at: it shows the answer before Tern has it
  let answer!: () => void;
  const { calls, api } = server(() => new Promise((r) => (answer = () => r(json({ ok: true })))));
  const done = respondToEvent(qc, api, series[1], "accepted");
  while (!calls.length) await new Promise((r) => setTimeout(r, 1));
  expect(cached(qc, day, day + 7 * 86400_000).map((e) => e.self_response)).toEqual(["accepted", "accepted", "needsAction"]);
  answer();
  await done;
  expect(calls).toEqual([{ method: "POST", url: "http://tern/api/calendar/events/a1/me%40example.com/standup_2/respond", body: { response: "accepted" } }]);
});

test("an answer Tern refuses is put back, and the error says why", async () => {
  const qc = new QueryClient();
  qc.setQueryData(calendarKeys.events(day, day + 86400_000), { events: [ev("e1")] });
  const { api } = server(() => json({ error: "Allow Tern to use me@example.com's calendar first." }, 409));
  const err = await respondToEvent(qc, api, ev("e1"), "declined").catch((e: Error) => e);
  expect(err).toBeInstanceOf(Error);
  expect((err as Error).message).toContain("Allow Tern");
  expect(cached(qc, day, day + 86400_000)[0].self_response).toBe("needsAction");
});

test("Maybe on an invite in mail answers its message, and the card and the calendar both show it", async () => {
  const qc = new QueryClient();
  const onCal = ev("standup");
  qc.setQueryData(calendarKeys.invites("a1", "t1"), { invites: [invite(onCal)] });
  qc.setQueryData(calendarKeys.events(day, day + 86400_000), { events: [onCal] });
  const { calls, api } = server();
  await respondToInvite(qc, api, "a1", "t1", invite(onCal), "tentative");
  expect(calls).toEqual([{ method: "POST", url: "http://tern/api/invites/a1/t1/m1/respond", body: { response: "tentative" } }]);
  expect(qc.getQueryData<{ invites: Invite[] }>(calendarKeys.invites("a1", "t1"))!.invites[0].response).toBe("tentative");
  expect(cached(qc, day, day + 86400_000)[0].self_response).toBe("tentative");
});

test("No on an invite Tern can't answer puts the card back", async () => {
  const qc = new QueryClient();
  qc.setQueryData(calendarKeys.invites("a1", "t1"), { invites: [invite(null)] });
  const { api } = server(() => json({ error: "This invite isn't on your Google Calendar" }, 409));
  await expect(respondToInvite(qc, api, "a1", "t1", invite(null), "declined")).rejects.toThrow("isn't on your Google Calendar");
  expect(qc.getQueryData<{ invites: Invite[] }>(calendarKeys.invites("a1", "t1"))!.invites[0].response).toBe("needsAction");
});

test("quick add creates the event on the calendar picked and lists it at once in the week it's in", async () => {
  const qc = new QueryClient();
  const week = calendarKeys.events(day, day + 7 * 86400_000);
  const nextWeek = calendarKeys.events(day + 7 * 86400_000, day + 14 * 86400_000);
  qc.setQueryData(week, { events: [] });
  qc.setQueryData(nextWeek, { events: [] });
  const created = ev("new1", { summary: "Lunch with Sam", self_response: null, start: atClock(day, 12 * 60 + 30), end: atClock(day, 13 * 60 + 30) });
  const { calls, api } = server(() => json({ event: created }));
  const out = await createEvent(qc, api, { summary: " Lunch with Sam ", allDay: false, start: created.start, end: created.end, lastDay: day, accountId: "a1", calendarId: "me@example.com" }, "Europe/London");
  expect(out.id).toBe("new1");
  expect(calls).toEqual([{
    method: "POST", url: "http://tern/api/calendar/events",
    body: { accountId: "a1", calendarId: "me@example.com", summary: "Lunch with Sam", allDay: false, start: created.start, end: created.end, timeZone: "Europe/London" },
  }]);
  expect(qc.getQueryData<{ events: CalEvent[] }>(week)!.events.map((e) => e.id)).toEqual(["new1"]);
  expect(qc.getQueryData<{ events: CalEvent[] }>(nextWeek)!.events).toEqual([]);
});

test("quick add of an all-day event sends its days", async () => {
  const qc = new QueryClient();
  const { calls, api } = server(() => json({ event: ev("x", { all_day: 1, start_date: "2026-12-02", end_date: "2026-12-04" }) }));
  await createEvent(qc, api, { summary: "Conference", allDay: true, start: day, end: day, lastDay: day + 86400_000, accountId: "a1", calendarId: "work" });
  expect(calls[0].body).toMatchObject({ allDay: true, startDate: "2026-12-02", endDate: "2026-12-03", calendarId: "work" });
});

test("quick add that Tern refuses (a view-only calendar) throws its words and lists nothing", async () => {
  const qc = new QueryClient();
  qc.setQueryData(calendarKeys.events(day, day + 86400_000), { events: [] });
  const { api } = server(() => json({ error: "Holidays is view-only: you can see its events but not add to it." }, 400));
  await expect(createEvent(qc, api, { summary: "x", allDay: false, start: atClock(day, 600), end: atClock(day, 660), lastDay: day, accountId: "a1", calendarId: "holidays" })).rejects.toThrow("view-only");
  expect(cached(qc, day, day + 86400_000)).toEqual([]);
});

test("an invite answer that doesn't reach Tern puts the calendar's copy back too", async () => {
  const qc = new QueryClient();
  const onCal = ev("standup");
  qc.setQueryData(calendarKeys.invites("a1", "t1"), { invites: [invite(onCal)] });
  qc.setQueryData(calendarKeys.events(day, day + 86400_000), { events: [onCal] });
  const api = createApi(() => ({ server: "http://tern", token: "t" }), { fetch: async () => { throw new TypeError("Network request failed"); } });
  await expect(respondToInvite(qc, api, "a1", "t1", invite(onCal), "declined")).rejects.toThrow();
  expect(qc.getQueryData<{ invites: Invite[] }>(calendarKeys.invites("a1", "t1"))!.invites[0].response).toBe("needsAction");
  expect(cached(qc, day, day + 86400_000)[0].self_response).toBe("needsAction");
});

test("after quick add of an all-day event west of UTC, the calendar lands on its day and lists it there", async () => {
  const tz = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const fri = new Date(2026, 11, 4).getTime();
    const qc = new QueryClient();
    const thu = calendarKeys.events(fri - 86400_000, fri);
    const friKey = calendarKeys.events(fri, fri + 86400_000);
    qc.setQueryData(thu, { events: [] });
    qc.setQueryData(friKey, { events: [] });
    // Tern sends an all-day event's start as UTC midnight: 19:00 on Thursday in New York
    const sent = ev("party", { all_day: 1, start_date: "2026-12-04", end_date: "2026-12-05", start: Date.parse("2026-12-04T00:00:00Z"), end: Date.parse("2026-12-05T00:00:00Z") });
    const { api } = server(() => json({ event: sent }));
    const out = await createEvent(qc, api, { summary: "Party", allDay: true, start: fri, end: fri, lastDay: fri, accountId: "a1", calendarId: "me@example.com" });
    expect(new Date(startOfDay(out.start)).getDate()).toBe(3);
    expect(new Date(dayOf(out)).getDate()).toBe(4);
    expect(dayOf(out)).toBe(fri);
    expect(cached(qc, fri, fri + 86400_000).map((e) => e.id)).toEqual(["party"]);
    expect(cached(qc, fri - 86400_000, fri)).toEqual([]);
  } finally {
    process.env.TZ = tz;
  }
});

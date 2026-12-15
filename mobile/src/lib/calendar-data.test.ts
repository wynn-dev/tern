import { expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { createApi } from "./api";
import { atClock, dayOf, movedAllDay, myNote, notedText, startOfDay } from "./calendar";
import { create } from "zustand";
import { calendarKeys, createEvent, deleteEvent, freshEvents, holdForUndo, respondToEvent, respondToInvite, updateEvent } from "./calendar-data";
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

test("the event sheet uses the newest copy across the widget window and an older cached week", () => {
  const qc = new QueryClient();
  const original = ev("breakfast");
  const changed = { ...original, summary: "Brunch" };
  const week = calendarKeys.events(day, day + 7 * 86400_000);
  qc.setQueryData(week, { events: [original] }, { updatedAt: 1 });
  qc.setQueryData(calendarKeys.events(day, day + 2 * 86400_000), { events: [changed] }, { updatedAt: 2 });
  expect(freshEvents(qc, [changed])).toEqual([changed]);
  qc.setQueryData(week, { events: [original] }, { updatedAt: 3 });
  expect(freshEvents(qc, [changed])).toEqual([original]);
});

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

const WEEK = 7 * 86400_000;

test("an event dragged into next week moves there at once, Tern hears only what changed, and a refusal puts it back", async () => {
  const qc = new QueryClient();
  const e = ev("e1");
  qc.setQueryData(calendarKeys.events(day, day + WEEK), { events: [e, ev("other")] });
  qc.setQueryData(calendarKeys.events(day + WEEK, day + 2 * WEEK), { events: [] });
  // a day into next week (whatever time zone an earlier test left the clock in)
  const next = { ...e, start: e.start + WEEK + 86400_000, end: e.end + WEEK + 86400_000 };
  let answer!: (r: Response) => void;
  const { calls, api } = server(() => new Promise((r) => (answer = r)));
  const done = updateEvent(qc, api, e, next, { start: next.start, end: next.end }, "one");
  while (!calls.length) await new Promise((r) => setTimeout(r, 1));
  expect(cached(qc, day, day + WEEK).map((x) => x.id)).toEqual(["other"]);
  expect(cached(qc, day + WEEK, day + 2 * WEEK)).toEqual([next]);
  expect(calls[0]).toEqual({ method: "PATCH", url: "http://tern/api/calendar/events/a1/me%40example.com/e1", body: { start: next.start, end: next.end, scope: "one" } });
  answer(json({ error: "Calendar is view-only: you can see its events but not change them." }, 400));
  expect(((await done.catch((x: Error) => x)) as Error).message).toContain("view-only");
  expect(cached(qc, day, day + WEEK).map((x) => x.id)).toEqual(["e1", "other"]);
  expect(cached(qc, day + WEEK, day + 2 * WEEK)).toEqual([]);
});

test("a change to this and later times of a series moves every later one shown, not the earlier ones", async () => {
  const qc = new QueryClient();
  const series = [0, 1, 2].map((i) => ev(`yoga_${i}`, { recurring_id: "yoga", start: atClock(day + i * 86400_000, 600), end: atClock(day + i * 86400_000, 660) }));
  qc.setQueryData(calendarKeys.events(day, day + WEEK), { events: series });
  const { calls, api } = server(() => json({ event: series[1] }));
  const next = { ...series[1], start: series[1].start + 3600_000, end: series[1].end + 3600_000, summary: "Yoga (late)" };
  await updateEvent(qc, api, series[1], next, { start: next.start, end: next.end, summary: next.summary }, "following");
  expect(calls[0].body).toMatchObject({ scope: "following" });
  // the cache is refetched after; what was shown meanwhile:
  expect(qc.getQueryState(calendarKeys.events(day, day + WEEK))?.isInvalidated).toBe(true);
  expect(cached(qc, day, day + WEEK).map((x) => [x.id, x.start - series[0].start, x.summary])).toEqual([
    ["yoga_0", 0, "yoga_0"], ["yoga_1", 86400_000 + 3600_000, "Yoga (late)"], ["yoga_2", 2 * 86400_000 + 3600_000, "Yoga (late)"],
  ]);
});

test("a new repeat from a time of a series shows that time with its rule at once; the later times wait for the new rule's", async () => {
  const qc = new QueryClient();
  const series = [0, 1, 2].map((i) => ev(`yoga_${i}`, { recurring_id: "yoga", rrule: "FREQ=DAILY", start: atClock(day + i * 86400_000, 600), end: atClock(day + i * 86400_000, 660) }));
  qc.setQueryData(calendarKeys.events(day, day + WEEK), { events: series });
  const { calls, api } = server(() => json({ event: series[1] }));
  const next = { ...series[1], rrule: "FREQ=WEEKLY" };
  await updateEvent(qc, api, series[1], next, { repeat: "FREQ=WEEKLY" }, "following", Promise.resolve(true));
  expect(calls[0].body).toMatchObject({ scope: "following", repeat: "FREQ=WEEKLY" });
  expect(cached(qc, day, day + WEEK).map((x) => [x.id, x.rrule])).toEqual([["yoga_0", "FREQ=DAILY"], ["yoga_1", "FREQ=WEEKLY"]]);
});

test("a deleted event goes at once, is deleted on Tern only once the Undo has passed, and Undo puts it back unsent", async () => {
  const qc = new QueryClient();
  qc.setQueryData(calendarKeys.events(day, day + WEEK), { events: [ev("e1"), ev("e2")] });
  const { calls, api } = server();
  let go!: (v: boolean) => void;
  const done = deleteEvent(qc, api, ev("e1"), "one", new Promise((r) => (go = r)));
  await new Promise((r) => setTimeout(r, 5));
  expect(cached(qc, day, day + WEEK).map((x) => x.id)).toEqual(["e2"]);
  expect(calls).toEqual([]);
  go(true);
  expect(await done).toBe(true);
  expect(calls).toEqual([{ method: "DELETE", url: "http://tern/api/calendar/events/a1/me%40example.com/e1?scope=one", body: undefined }]);

  const qc2 = new QueryClient();
  qc2.setQueryData(calendarKeys.events(day, day + WEEK), { events: [ev("e1"), ev("e2")] });
  const s2 = server();
  expect(await deleteEvent(qc2, s2.api, ev("e1"), "one", Promise.resolve(false))).toBe(false);
  expect(cached(qc2, day, day + WEEK).map((x) => x.id)).toEqual(["e1", "e2"]);
  expect(s2.calls).toEqual([]);
});

test("deleting this and later times of a series takes the later ones off too; a refusal brings them all back", async () => {
  const qc = new QueryClient();
  const series = [0, 1, 2].map((i) => ev(`yoga_${i}`, { recurring_id: "yoga", start: atClock(day + i * 86400_000, 600), end: atClock(day + i * 86400_000, 660) }));
  qc.setQueryData(calendarKeys.events(day, day + WEEK), { events: series });
  const { api } = server(() => json({ error: "nope" }, 500));
  const err = await deleteEvent(qc, api, series[1], "following").catch((x: Error) => x);
  expect(err).toBeInstanceOf(Error);
  expect(cached(qc, day, day + WEEK).map((x) => x.id)).toEqual(["yoga_0", "yoga_1", "yoga_2"]);
  const ok = server();
  await deleteEvent(qc, ok.api, series[1], "following");
  expect(cached(qc, day, day + WEEK).map((x) => x.id)).toEqual(["yoga_0"]);
});

test("a change to this and later times waits for its Undo: shown at once, sent once the Undo has passed, and Undo drops it unsent", async () => {
  const series = [0, 1, 2].map((i) => ev(`yoga_${i}`, { recurring_id: "yoga", start: atClock(day + i * 86400_000, 600), end: atClock(day + i * 86400_000, 660) }));
  const next = { ...series[1], start: series[1].start + 3600_000, end: series[1].end + 3600_000 };
  const edit = { start: next.start, end: next.end };
  // the Undo passes: sent then, with what Tern made of it back
  const qc = new QueryClient();
  qc.setQueryData(calendarKeys.events(day, day + WEEK), { events: series });
  const { calls, api } = server(() => json({ event: { ...next, id: "yoga_split" } }));
  let go!: (v: boolean) => void;
  const done = updateEvent(qc, api, series[1], next, edit, "following", new Promise((r) => (go = r)));
  await new Promise((r) => setTimeout(r, 5));
  expect(cached(qc, day, day + WEEK).map((x) => x.start - series[0].start)).toEqual([0, 86400_000 + 3600_000, 2 * 86400_000 + 3600_000]);
  expect(calls).toEqual([]);
  go(true);
  expect((await done)?.id).toBe("yoga_split");
  expect(calls.map((c) => c.body)).toEqual([{ ...edit, scope: "following" }]);
  // Undo: every time back where it was, and Tern never hears of it
  const qc2 = new QueryClient();
  qc2.setQueryData(calendarKeys.events(day, day + WEEK), { events: series });
  const s2 = server();
  expect(await updateEvent(qc2, s2.api, series[1], next, edit, "following", Promise.resolve(false))).toBeNull();
  expect(cached(qc2, day, day + WEEK)).toEqual(series);
  expect(s2.calls).toEqual([]);
});

test("an all-day series dragged a day on moves its later days by their dates too", async () => {
  const days = ["2026-12-02", "2026-12-09", "2026-12-16"];
  const series = days.map((d, i) => ev(`off_${i}`, { recurring_id: "off", all_day: 1, start_date: d, end_date: `2026-12-${String(Number(d.slice(8)) + 1).padStart(2, "0")}`, start: Date.UTC(2026, 11, Number(d.slice(8))), end: Date.UTC(2026, 11, Number(d.slice(8)) + 1) }));
  const qc = new QueryClient();
  qc.setQueryData(calendarKeys.events(day, day + 3 * WEEK), { events: series });
  const { calls, api } = server(() => json({ event: series[1] }));
  const { next, edit } = movedAllDay(series[1], 1);
  await updateEvent(qc, api, series[1], next, edit, "following", Promise.resolve(true));
  expect(cached(qc, day, day + 3 * WEEK).map((x) => [x.id, x.start_date, x.end_date])).toEqual([
    ["off_0", "2026-12-02", "2026-12-03"], ["off_1", "2026-12-10", "2026-12-11"], ["off_2", "2026-12-17", "2026-12-18"],
  ]);
  expect(calls[0].body).toEqual({ allDay: true, startDate: "2026-12-10", endDate: "2026-12-10", scope: "following" });
});

test("a held change goes ahead once its pill goes or another takes its place, and not if Undo is tapped", async () => {
  const toast = () => create<{ text: string | null; undo: (() => void) | null; id: number; show: (t: string, u?: () => void) => void; hide: () => void }>((set) => ({
    text: null, undo: null, id: 0,
    show: (text, undo) => set((s) => ({ text, undo: undo ?? null, id: s.id + 1 })),
    hide: () => set({ text: null, undo: null }),
  }));
  // Undo tapped
  const a = toast();
  let undone = 0;
  const held = holdForUndo(a, "This and later moved to 11:00", () => undone++);
  expect(a.getState().text).toBe("This and later moved to 11:00");
  a.getState().undo!();
  expect(await held).toBe(false);
  expect(undone).toBe(1);
  expect(a.getState().text).toBeNull();
  // the pill goes by itself
  const b = toast();
  const gone = holdForUndo(b, "Event deleted");
  b.getState().hide();
  expect(await gone).toBe(true);
  // another pill takes its place
  const c = toast();
  const replaced = holdForUndo(c, "Event deleted");
  c.getState().show("Archived");
  expect(await replaced).toBe(true);
  // nowhere showing it: it goes ahead after the wait
  expect(await holdForUndo(toast(), "Event deleted", undefined, 5)).toBe(true);
});

test("a note sent with an answer goes to Tern with it, and the card and the calendar show it by your name at once", async () => {
  const qc = new QueryClient();
  const me = { name: "", email: "me@example.com", response: "accepted" as const, self: true };
  const onCal = ev("standup", { self_response: "accepted", attendees: [{ name: "Priya", email: "priya@x", response: "accepted", organizer: true }, me] });
  qc.setQueryData(calendarKeys.invites("a1", "t1"), { invites: [{ ...invite(onCal), response: "accepted" }] });
  qc.setQueryData(calendarKeys.events(day, day + 86400_000), { events: [onCal] });
  const { calls, api } = server();
  await respondToInvite(qc, api, "a1", "t1", invite(onCal), "accepted", "Running 5 late");
  expect(calls[0].body).toEqual({ response: "accepted", note: "Running 5 late" });
  expect(myNote(qc.getQueryData<{ invites: Invite[] }>(calendarKeys.invites("a1", "t1"))!.invites[0].event)).toBe("Running 5 late");
  expect(myNote(cached(qc, day, day + 86400_000)[0])).toBe("Running 5 late");
  // only yours: the organizer's row is as it was
  expect(cached(qc, day, day + 86400_000)[0].attendees[0]).not.toHaveProperty("comment");

  // from the event sheet: an empty note takes it back
  await respondToEvent(qc, api, cached(qc, day, day + 86400_000)[0], "accepted", "");
  expect(calls[1].body).toEqual({ response: "accepted", note: "" });
  expect(myNote(cached(qc, day, day + 86400_000)[0])).toBe("");
  // an answer alone sends no note, and keeps one there was
  const noted = ev("x", { attendees: [{ ...me, comment: "Kept" }] });
  qc.setQueryData(calendarKeys.events(day, day + 86400_000), { events: [noted] });
  await respondToEvent(qc, api, noted, "declined");
  expect(calls[2].body).toEqual({ response: "declined" });
  expect(myNote(cached(qc, day, day + 86400_000)[0])).toBe("Kept");
});

test("what the toast says once a note has gone", () => {
  expect(notedText("Running late", "Priya Natarajan")).toBe("Note sent to Priya Natarajan");
  expect(notedText("Running late")).toBe("Note sent");
  expect(notedText("  ")).toBe("Note removed");
});

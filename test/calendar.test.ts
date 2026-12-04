import { afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeCalendar } from "./fake-calendar";
import { FakeGmail } from "./fake-gmail";

const dir = mkdtempSync(join(tmpdir(), "tern-cal-"));
process.env.TERN_HOME = dir;
const db = await import("../src/server/db");
const cdb = await import("../src/server/calendar-db");
const { seal } = await import("../src/server/crypto");
const { CALENDAR_SCOPES, quota } = await import("../src/server/gmail");
const { calendarQuota, CALENDAR_LIMITED, captureInvite, editEvent, googleRefused, CalendarError, respondToInvite, syncCalendar, threadInvites } = await import("../src/server/calendar");
const { syncAccount } = await import("../src/server/sync");
const { createApp } = await import("../src/server/app");

beforeAll(() => db.openDb(join(dir, "cal.db")));

const app = createApp({ demo: false });
const call = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(path, { method, headers: { "x-tern": "1", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as any };
};

const uninstall: (() => void)[] = [];
afterEach(() => {
  while (uninstall.length) uninstall.pop()!();
});

const GRANTED = ["https://www.googleapis.com/auth/gmail.modify", ...CALENDAR_SCOPES].join(" ");
let n = 0;
/** A connected account, its own fake Calendar answering for its token. */
function connect(opts: { scopes?: string | null; setup?: (g: FakeCalendar) => void } = {}) {
  const id = `cal${++n}`;
  const email = `${id}@example.com`;
  const token = seal(JSON.stringify({ access_token: `at-${id}`, refresh_token: "rt", expires_at: Date.now() + 3_600_000 }));
  db.upsertAccount({ id, email, name: id, token });
  db.updateAccount(id, { scopes: opts.scopes === undefined ? GRANTED : opts.scopes });
  const g = new FakeCalendar(email, `at-${id}`);
  opts.setup?.(g);
  uninstall.push(g.install());
  return { id, email, g };
}

const H = 3600_000;
const at = (ms: number) => ({ dateTime: new Date(ms).toISOString() });
// whole hours, so tests don't depend on the minute they run in
const base = Math.ceil(Date.now() / H) * H + 24 * H;

const IMPORTED = "8c1f0e7a5b2d4c3e@import.calendar.google.com";
const SHARED = "jordan.lee@example.org";
const HOLIDAYS = "en.dutch#holiday@group.v.calendar.google.com";

/** An account like a real one: its primary calendar, a subscribed iCal feed, someone's free/busy share and holidays. */
function richAccount() {
  return connect({
    setup: (g) => {
      g.addCalendar({ id: IMPORTED, summary: "iCloud – Climbing", accessRole: "reader", backgroundColor: "#b99aff", selected: true });
      g.addCalendar({ id: SHARED, summary: "Jordan Lee", accessRole: "freeBusyReader", backgroundColor: "#f691b2", selected: true });
      g.addCalendar({ id: HOLIDAYS, summary: "Holidays in the Netherlands", accessRole: "reader", backgroundColor: "#16a765", selected: true });
      g.put(g.email, { id: "standup", summary: "Standup", start: at(base + 9 * H), end: at(base + 9.5 * H) });
      g.put(IMPORTED, { id: "climb", iCalUID: "climb-uid@icloud.com", summary: "Bouldering", location: "Monk", start: at(base + 18 * H), end: at(base + 20 * H) });
      g.put(SHARED, { id: "busy1", summary: "Private: dentist", start: at(base + 10 * H), end: at(base + 11 * H) });
      const day = new Date(base + 2 * 24 * H).toISOString().slice(0, 10);
      const next = new Date(base + 3 * 24 * H).toISOString().slice(0, 10);
      g.put(HOLIDAYS, { id: "sint", summary: "Sinterklaas", start: { date: day }, end: { date: next }, transparency: "transparent" });
    },
  });
}

test("every calendar on the list syncs, a subscribed iCal feed and a free/busy share included, with Google's colours and roles", async () => {
  const { id, g } = richAccount();
  await syncCalendar(id);
  const cals = cdb.listCalendars(id);
  expect(cals.map((c) => [c.id, c.kind, c.access, c.color])).toEqual([
    [g.email, "primary", "owner", "#9fc6e7"],
    [IMPORTED, "subscribed", "reader", "#b99aff"],
    [SHARED, "shared", "freeBusyReader", "#f691b2"],
    [HOLIDAYS, "holiday", "reader", "#16a765"],
  ]);
  const evs = cdb.eventsBetween(base, base + 4 * 24 * H, { account: id });
  expect(evs.map((e) => [e.calendar_id, e.summary])).toEqual([
    [g.email, "Standup"],
    [SHARED, ""], // free/busy only: Google sends no title, the UI says Busy
    [IMPORTED, "Bouldering"],
    [HOLIDAYS, "Sinterklaas"],
  ]);
  const climb = evs.find((e) => e.id === "climb")!;
  expect(climb).toMatchObject({ ical_uid: "climb-uid@icloud.com", location: "Monk", start: base + 18 * H, end: base + 20 * H, all_day: 0 });
  expect(evs.find((e) => e.id === "sint")).toMatchObject({ all_day: 1, busy: 0 });
  expect(cdb.calendarAccount(id)).toMatchObject({ status: "idle", error: null });

  // the API says which ones are view-only
  const { json } = await call("GET", "/api/calendars");
  const mine = json.calendars.filter((c: any) => c.account_id === id);
  expect(mine.map((c: any) => c.writable)).toEqual([true, false, false, false]);
});

test("the next sync asks only for what changed, with each calendar's sync token, and applies edits and deletions", async () => {
  const { id, g } = richAccount();
  await syncCalendar(id);
  g.calls = [];
  g.put(IMPORTED, { id: "climb", summary: "Bouldering (moved)", start: at(base + 19 * H), end: at(base + 21 * H) });
  g.put(IMPORTED, { id: "climb2", summary: "Lead climbing", start: at(base + 42 * H), end: at(base + 44 * H) });
  g.cancel(g.email, "standup");
  await syncCalendar(id);
  // no full fetch: every events call carried a sync token, and none a time window
  const evCalls = g.calls.filter((c) => c.path.endsWith("/events"));
  expect(evCalls.length).toBe(4);
  expect(evCalls.every((c) => c.query.syncToken && !c.query.timeMin)).toBe(true);
  const evs = cdb.eventsBetween(base, base + 4 * 24 * H, { account: id });
  expect(evs.find((e) => e.id === "climb")).toMatchObject({ summary: "Bouldering (moved)", start: base + 19 * H });
  expect(evs.some((e) => e.id === "climb2")).toBe(true);
  expect(evs.some((e) => e.id === "standup")).toBe(false);
});

test("an expired sync token (410 Gone) falls back to a full fetch of that calendar", async () => {
  const { id, g } = richAccount();
  await syncCalendar(id);
  g.expireTokens();
  g.cancel(IMPORTED, "climb");
  g.put(IMPORTED, { id: "climb3", summary: "Campus board", start: at(base + 30 * H), end: at(base + 31 * H) });
  g.calls = [];
  await syncCalendar(id);
  expect(cdb.calendarAccount(id)).toMatchObject({ status: "idle", error: null });
  const evs = cdb.eventsBetween(base, base + 4 * 24 * H, { account: id });
  expect(evs.filter((e) => e.calendar_id === IMPORTED).map((e) => e.summary)).toEqual(["Campus board"]);
  // asked with the old token, was refused, then fetched whole
  expect(g.calls.some((c) => c.path === "users/me/calendarList" && !c.query.syncToken)).toBe(true);
  expect(g.calls.filter((c) => c.path === `calendars/${IMPORTED}/events`).map((c) => (c.query.syncToken ? "token" : c.query.singleEvents === "false" ? "far" : "full"))).toEqual(["token", "full", "far"]);
  // and the next one is incremental again
  g.calls = [];
  await syncCalendar(id);
  expect(g.calls.filter((c) => c.path.endsWith("/events")).every((c) => c.query.syncToken)).toBe(true);
});

test("a calendar removed from the list in Google goes, with its events", async () => {
  const { id, g } = richAccount();
  await syncCalendar(id);
  g.removeCalendar(IMPORTED);
  await syncCalendar(id);
  expect(cdb.listCalendars(id).map((c) => c.id)).not.toContain(IMPORTED);
  expect(cdb.eventsBetween(base, base + 4 * 24 * H, { account: id, all: true }).some((e) => e.calendar_id === IMPORTED)).toBe(false);
});

test("turning a calendar off hides its events and keeps them; turning it on brings them back at once", async () => {
  const { id } = richAccount();
  await syncCalendar(id);
  const off = await call("PATCH", `/api/calendars/${id}/${encodeURIComponent(IMPORTED)}`, { shown: false });
  expect(off.status).toBe(200);
  const { json } = await call("GET", `/api/calendar/events?from=${base}&to=${base + 4 * 24 * H}&account=${id}`);
  expect(json.events.some((e: any) => e.calendar_id === IMPORTED)).toBe(false);
  // a sync leaves the choice alone
  await syncCalendar(id, { force: true });
  expect(cdb.listCalendars(id).find((c) => c.id === IMPORTED)!.shown).toBe(0);
  await call("PATCH", `/api/calendars/${id}/${encodeURIComponent(IMPORTED)}`, { shown: true });
  const back = await call("GET", `/api/calendar/events?from=${base}&to=${base + 4 * 24 * H}&account=${id}`);
  expect(back.json.events.some((e: any) => e.calendar_id === IMPORTED)).toBe(true);
});

test("events from every account land in one week", async () => {
  const a = richAccount();
  const b = connect({ setup: (g) => g.put(g.email, { id: "lunch", summary: "Lunch with Ana", start: at(base + 12 * H), end: at(base + 13 * H) }) });
  await Promise.all([syncCalendar(a.id), syncCalendar(b.id)]);
  const { json } = await call("GET", `/api/calendar/events?from=${base}&to=${base + 7 * 24 * H}`);
  const titles = json.events.filter((e: any) => e.account_id === a.id || e.account_id === b.id).map((e: any) => e.summary);
  expect(titles).toEqual(["Standup", "", "Lunch with Ana", "Bouldering", "Sinterklaas"]);
});

test("an account that hasn't granted the calendar keeps its mail and never calls the Calendar API", async () => {
  const mail = new FakeGmail({ messages: 5, minuteMs: 6_000 });
  quota.minuteMs = mail.minuteMs;
  uninstall.push(mail.install());
  const { id, g } = connect({ scopes: null });
  await syncCalendar(id);
  await syncAccount(id);
  expect(g.calls).toEqual([]);
  expect(db.getAccount(id)).toMatchObject({ status: "idle", error: null });
  const { json } = await call("GET", "/api/accounts");
  expect(json.accounts.find((a: any) => a.id === id).calendar).toEqual({ granted: false, status: "idle", error: null });
  quota.minuteMs = 60_000;
});

test("a calendar scope Google says isn't there after all turns into the prompt to allow it, not an error on the account", async () => {
  const { id, g } = connect();
  g.noScope = true;
  await syncCalendar(id);
  const acc = db.getAccount(id)!;
  expect(acc.status).toBe("idle");
  const { json } = await call("GET", "/api/accounts");
  expect(json.accounts.find((a: any) => a.id === id).calendar).toMatchObject({ granted: false, error: null });
});

test("when Google Calendar rate-limits, sync says so plainly, waits it out and finishes", async () => {
  calendarQuota.minuteMs = 400;
  const { id, g } = richAccount();
  g.blockAfter = { served: 3, ms: 300 };
  const seen: string[] = [];
  const off = (await import("../src/server/events")).events.on((e) => e.type === "calendar" && seen.push(cdb.calendarAccount(id).status));
  await syncCalendar(id);
  off();
  calendarQuota.minuteMs = 60_000;
  expect(g.refused).toBeGreaterThan(0);
  expect(seen).toContain("limited");
  expect(cdb.calendarAccount(id)).toMatchObject({ status: "idle", error: null });
  expect(cdb.eventsBetween(base, base + 4 * 24 * H, { account: id }).length).toBe(4);
  expect(CALENDAR_LIMITED).not.toMatch(/Gmail/);
}, 15_000);

test("creating an event: on your own calendar it goes to Google and shows at once; a read-only one says it's view-only", async () => {
  const { id, g } = richAccount();
  await syncCalendar(id);
  const made = await call("POST", "/api/calendar/events", {
    accountId: id, calendarId: g.email, summary: "  Coffee with Priya ", start: base + 15 * H, end: base + 15.5 * H, timeZone: "Europe/Amsterdam",
  });
  expect(made.status).toBe(200);
  const insert = g.calls.find((c) => c.method === "POST")!;
  expect(insert.body).toEqual({
    summary: "Coffee with Priya",
    start: { dateTime: new Date(base + 15 * H).toISOString(), timeZone: "Europe/Amsterdam" },
    end: { dateTime: new Date(base + 15.5 * H).toISOString(), timeZone: "Europe/Amsterdam" },
  });
  expect(cdb.eventsBetween(base, base + 24 * H, { account: id }).map((e) => e.summary)).toContain("Coffee with Priya");

  const allDay = await call("POST", "/api/calendar/events", { accountId: id, calendarId: g.email, summary: "Offsite", allDay: true, startDate: "2027-01-11", endDate: "2027-01-12" });
  expect(allDay.status).toBe(200);
  expect(g.calls.filter((c) => c.method === "POST").at(-1)!.body).toMatchObject({ start: { date: "2027-01-11" }, end: { date: "2027-01-13" } });

  g.calls = [];
  const ro = await call("POST", "/api/calendar/events", { accountId: id, calendarId: IMPORTED, summary: "Nope", start: base, end: base + H });
  expect(ro.status).toBe(400);
  expect(ro.json.error).toMatch(/iCloud – Climbing is view-only/);
  expect(g.calls).toEqual([]);
  expect((await call("POST", "/api/calendar/events", { accountId: id, calendarId: g.email, summary: "Backwards", start: base + H, end: base })).json.error).toMatch(/end after/);
  expect((await call("POST", "/api/calendar/events", { accountId: id, calendarId: g.email, summary: "", start: base, end: base + H })).json.error).toMatch(/title/);
});

/** A Google Calendar invite as Gmail's API returns it: the event inline as text/calendar, and again as invite.ics. */
function inviteMail(id: string, threadId: string, ics: string) {
  const data = Buffer.from(ics).toString("base64url");
  return {
    id, threadId, labelIds: ["INBOX", "UNREAD"], internalDate: String(Date.now()),
    payload: {
      mimeType: "multipart/mixed",
      headers: [{ name: "From", value: "Priya Natarajan <priya@northwind.io>" }, { name: "Subject", value: "Invitation: Planning @ Mon" }],
      parts: [
        { mimeType: "multipart/alternative", parts: [
          { mimeType: "text/plain", body: { data: Buffer.from("Planning").toString("base64url") } },
          { mimeType: "text/calendar", headers: [{ name: "Content-Type", value: 'text/calendar; charset="UTF-8"; method=REQUEST' }], body: { data, size: ics.length } },
        ] },
        { mimeType: "application/ics", filename: "invite.ics", body: { attachmentId: "att1", size: ics.length } },
      ],
    },
  };
}

const ics = (uid: string, start: number, end: number, email: string, method = "REQUEST") => [
  "BEGIN:VCALENDAR", "PRODID:-//Google Inc//Google Calendar 70.9054//EN", "VERSION:2.0", "CALSCALE:GREGORIAN", `METHOD:${method}`, "BEGIN:VEVENT",
  `DTSTART:${new Date(start).toISOString().replace(/[-:]|\.\d+/g, "")}`, `DTEND:${new Date(end).toISOString().replace(/[-:]|\.\d+/g, "")}`,
  "ORGANIZER;CN=Priya Natarajan:mailto:priya@northwind.io", `UID:${uid}`,
  "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Priya Natarajan;X-NUM-GUESTS=0:mailto:priya@northwind.io",
  `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;CN=${email};X-NUM-GUESTS=0:mailto:${email}`,
  "SUMMARY:Search infra planning", "LOCATION:Room 4.2 \\, Amsterdam", "SEQUENCE:0", "STATUS:CONFIRMED", "END:VEVENT", "END:VCALENDAR", "",
].join("\r\n");

test("an invite in the reader: the event, your answer, conflicts from any account; Yes reaches Google and the calendar", async () => {
  // a day no other test uses, so their events don't count as conflicts
  const base = Math.ceil(Date.now() / H) * H + 6 * 24 * H;
  const { id, email, g } = connect({
    setup: (g) => {
      g.put(g.email, {
        id: "plan", iCalUID: "plan-uid@google.com", summary: "Search infra planning", start: at(base + 10 * H), end: at(base + 11 * H),
        organizer: { email: "priya@northwind.io", displayName: "Priya Natarajan" },
        attendees: [
          { email: "priya@northwind.io", displayName: "Priya Natarajan", responseStatus: "accepted", organizer: true },
          { email: g.email, responseStatus: "needsAction", self: true },
        ],
      });
    },
  });
  // something at the same time on another account's calendar, and a free one that doesn't count
  const other = connect({
    setup: (g) => {
      g.put(g.email, { id: "dentist", summary: "Dentist", start: at(base + 10.5 * H), end: at(base + 11.5 * H) });
      g.put(g.email, { id: "wfh", summary: "Working from home", start: at(base + 9 * H), end: at(base + 17 * H), transparency: "transparent" });
    },
  });
  await Promise.all([syncCalendar(id), syncCalendar(other.id)]);

  const m = inviteMail("inv1", "t-inv", ics("plan-uid@google.com", base + 10 * H, base + 11 * H, email));
  expect(captureInvite(id, m)).toBe(true);
  const { fromGmail } = await import("../src/server/mime");
  db.upsertMessages([fromGmail(id, m)]);

  const got = await call("GET", `/api/invites/${id}/t-inv`);
  expect(got.status).toBe(200);
  const [inv] = got.json.invites;
  expect(inv).toMatchObject({
    message_id: "inv1", response: "needsAction", granted: true,
    ics: { method: "REQUEST", summary: "Search infra planning", location: "Room 4.2 , Amsterdam", start: base + 10 * H, end: base + 11 * H },
    event: { id: "plan", calendar_id: email },
  });
  expect(inv.conflicts.map((e: any) => e.summary)).toEqual(["Dentist"]);

  const yes = await call("POST", `/api/invites/${id}/t-inv/inv1/respond`, { response: "accepted" });
  expect(yes.status).toBe(200);
  const patch = g.calls.find((c) => c.method === "PATCH")!;
  expect(patch.query.sendUpdates).toBe("all");
  expect(patch.body.attendees.find((a: any) => a.self).responseStatus).toBe("accepted");
  // Priya's own answer is untouched
  expect(patch.body.attendees.find((a: any) => a.organizer).responseStatus).toBe("accepted");
  expect(g.event(email, "plan")!.attendees!.find((a) => a.self)!.responseStatus).toBe("accepted");
  expect(cdb.getEvent(id, email, "plan")!.self_response).toBe("accepted");
  expect((await call("GET", `/api/invites/${id}/t-inv`)).json.invites[0].response).toBe("accepted");

  expect((await call("POST", `/api/invites/${id}/t-inv/inv1/respond`, { response: "sure" })).status).toBe(400);
});

test("on someone else's shared calendar, Google's `self` is its owner: their invites aren't yours to answer", async () => {
  const COLLEAGUE = "sam.ortiz@example.org";
  const { id, email, g } = connect({
    setup: (g) => {
      g.addCalendar({ id: COLLEAGUE, summary: "Sam Ortiz", accessRole: "reader", backgroundColor: "#f691b2", selected: true });
      const organizer = { email: "priya@northwind.io", organizer: true, responseStatus: "accepted" as const };
      // Sam's copy of a meeting Sam is asked to; Google marks Sam as self, since it's Sam's calendar
      g.put(COLLEAGUE, { id: "sams", summary: "Vendor call", start: at(base + 14 * H), end: at(base + 15 * H), attendees: [organizer, { email: COLLEAGUE, self: true, responseStatus: "needsAction" }] });
      // a meeting you're both on: on Sam's copy you're just a guest by address
      g.put(COLLEAGUE, { id: "both", summary: "Roadmap", start: at(base + 16 * H), end: at(base + 17 * H), attendees: [organizer, { email: COLLEAGUE, self: true, responseStatus: "accepted" }, { email: g.email, responseStatus: "tentative" }] });
    },
  });
  await syncCalendar(id);
  const sams = cdb.getEvent(id, COLLEAGUE, "sams")!;
  expect(sams.self_response).toBeNull();
  expect(sams.attendees.some((a) => a.self)).toBe(false);
  // a meeting you're on shows you among Sam's guests, but your answer lives on your own calendar's copy, not Sam's
  const both = cdb.getEvent(id, COLLEAGUE, "both")!;
  expect(both.self_response).toBeNull();
  expect(both.attendees.find((a) => a.self)!.email).toBe(email);

  // answering Sam's invite doesn't touch Sam's answer
  expect((await call("POST", `/api/calendar/events/${id}/${encodeURIComponent(COLLEAGUE)}/sams/respond`, { response: "accepted" })).status).toBe(400);
  expect(g.calls.some((c) => c.method === "PATCH")).toBe(false);

  // rows synced before this was right are put right when Tern starts
  const d = db.getDb();
  d.query("UPDATE events SET self_response = 'needsAction', attendees = ? WHERE account_id = ? AND id = 'sams'").run(
    JSON.stringify([{ name: "", email: COLLEAGUE, response: "needsAction", self: true }]), id,
  );
  d.query("UPDATE events SET self_response = 'tentative' WHERE account_id = ? AND id = 'both'").run(id);
  cdb.migrateCalendar(d);
  expect(cdb.getEvent(id, COLLEAGUE, "sams")!.self_response).toBeNull();
  expect(cdb.getEvent(id, COLLEAGUE, "sams")!.attendees[0].self).toBeUndefined();
  expect(cdb.getEvent(id, COLLEAGUE, "both")!.self_response).toBeNull();
  expect(cdb.getEvent(id, COLLEAGUE, "both")!.attendees.find((a) => a.self)!.email).toBe(email);
});

test("a meeting you and a colleague are both on: answering from their read-only calendar's copy answers on yours", async () => {
  const COLLEAGUE = "sam.ortiz@example.org";
  const organizer = { email: "priya@northwind.io", organizer: true, responseStatus: "accepted" as const };
  const ev = { iCalUID: "roadmap-uid@google.com", summary: "Roadmap", start: at(base + 16 * H), end: at(base + 17 * H) };
  const { id, email, g } = connect({
    setup: (g) => {
      g.addCalendar({ id: COLLEAGUE, summary: "Sam Ortiz", accessRole: "reader", backgroundColor: "#f691b2", selected: true });
      // Google puts the meeting on both calendars: yours (you're self) and Sam's (Sam is self, you're a guest by address)
      g.put(g.email, { id: "roadmap", ...ev, attendees: [organizer, { email: COLLEAGUE, responseStatus: "accepted" }, { email: g.email, self: true, responseStatus: "needsAction" }] });
      g.put(COLLEAGUE, { id: "roadmap", ...ev, attendees: [organizer, { email: COLLEAGUE, self: true, responseStatus: "accepted" }, { email: g.email, responseStatus: "needsAction" }] });
    },
  });
  // as real Google does: a reader can't change an event on a calendar it only reads
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input instanceof Request ? input.url : input);
    if ((init?.method ?? "GET") === "PATCH" && url.includes(`/calendars/${encodeURIComponent(COLLEAGUE)}/`))
      return new Response(JSON.stringify({ error: { code: 403, message: "You need to have writer access to this calendar.", errors: [{ reason: "requiredAccessLevel" }] } }), { status: 403, headers: { "content-type": "application/json" } });
    return inner(input, init);
  }) as typeof fetch;
  uninstall.push(() => void (globalThis.fetch = inner));

  await syncCalendar(id);
  expect(cdb.getEvent(id, email, "roadmap")!.self_response).toBe("needsAction");
  expect(cdb.getEvent(id, COLLEAGUE, "roadmap")!.self_response).toBeNull();
  // the UI offers Going? only on your own copy; an answer sent from Sam's still goes on yours
  const yes = await call("POST", `/api/calendar/events/${id}/${encodeURIComponent(COLLEAGUE)}/roadmap/respond`, { response: "accepted" });
  expect(yes.status).toBe(200);
  expect(g.event(email, "roadmap")!.attendees!.find((a) => a.self)!.responseStatus).toBe("accepted");
  expect(cdb.getEvent(id, email, "roadmap")!.self_response).toBe("accepted");
});

test("an invite to a meeting already on a colleague's shared calendar can be answered before your own calendar's copy syncs", async () => {
  const COLLEAGUE = "sam.ortiz@example.org";
  const ev = { id: "roadmap", iCalUID: "roadmap-shared-uid@google.com", summary: "Roadmap", start: at(base + 16 * H), end: at(base + 17 * H), organizer: { email: COLLEAGUE } };
  const { id, email, g } = connect({
    setup: (g) => {
      g.addCalendar({ id: COLLEAGUE, summary: "Sam Ortiz", accessRole: "reader", backgroundColor: "#f691b2", selected: true });
      // Sam put the meeting on their calendar earlier; Tern syncs it from Sam's shared calendar
      g.put(COLLEAGUE, { ...ev, attendees: [{ email: COLLEAGUE, self: true, organizer: true, responseStatus: "accepted" }] });
    },
  });
  await syncCalendar(id);
  // Sam now adds you: Google puts it on your calendar and mails you the invite; mail syncs before the calendar's next minute
  const sam = { email: COLLEAGUE, organizer: true, responseStatus: "accepted" as const };
  g.put(COLLEAGUE, { ...ev, attendees: [{ ...sam, self: true }, { email, responseStatus: "needsAction" }] });
  g.put(email, { ...ev, attendees: [sam, { email, self: true, responseStatus: "needsAction" }] });
  const m = inviteMail("inv-sf", "t-sf", ics(ev.iCalUID, base + 16 * H, base + 17 * H, email));
  captureInvite(id, m);
  db.upsertMessages([(await import("../src/server/mime")).fromGmail(id, m)]);
  expect((await call("GET", `/api/invites/${id}/t-sf`)).json.invites[0].event.calendar_id).toBe(COLLEAGUE);
  const yes = await call("POST", `/api/invites/${id}/t-sf/inv-sf/respond`, { response: "accepted" });
  expect(yes.status).toBe(200);
  expect(g.event(email, "roadmap")!.attendees!.find((a) => a.self)!.responseStatus).toBe("accepted");
  expect(g.calls.some((c) => c.method === "PATCH" && c.path.includes("sam.ortiz"))).toBe(false);
});

test("answering an invite that arrived before the calendar synced finds it on Google by its UID", async () => {
  const { id, email, g } = connect();
  await syncCalendar(id);
  // Google adds the invite to the calendar as it arrives; Tern hasn't synced it yet
  g.put(email, {
    id: "late", iCalUID: "late-uid@google.com", summary: "Retro", start: at(base + 14 * H), end: at(base + 15 * H),
    attendees: [{ email: "priya@northwind.io", organizer: true, responseStatus: "accepted" }, { email, self: true, responseStatus: "needsAction" }],
  });
  const m = inviteMail("inv2", "t-late", ics("late-uid@google.com", base + 14 * H, base + 15 * H, email));
  captureInvite(id, m);
  db.upsertMessages([(await import("../src/server/mime")).fromGmail(id, m)]);
  expect((await call("GET", `/api/invites/${id}/t-late`)).json.invites[0]).toMatchObject({ event: null, response: "needsAction" });
  const no = await call("POST", `/api/invites/${id}/t-late/inv2/respond`, { response: "declined" });
  expect(no.status).toBe(200);
  expect(g.calls.some((c) => c.query.iCalUID === "late-uid@google.com")).toBe(true);
  expect(g.event(email, "late")!.attendees!.find((a) => a.self)!.responseStatus).toBe("declined");
  // the answer shows at once, without waiting for the next sync
  expect((await call("GET", `/api/invites/${id}/t-late`)).json.invites[0]).toMatchObject({ event: { id: "late" }, response: "declined" });
});

test("answering an invite before the account's first calendar sync doesn't fail after Google took the answer", async () => {
  // the calendar was just allowed: Google has the invite, Tern has no calendars yet
  const { id, email, g } = connect();
  g.put(email, {
    id: "early", iCalUID: "early-uid@google.com", summary: "Retro", start: at(base + 14 * H), end: at(base + 15 * H),
    attendees: [{ email: "priya@northwind.io", organizer: true, responseStatus: "accepted" }, { email, self: true, responseStatus: "needsAction" }],
  });
  const m = inviteMail("inv-early", "t-early", ics("early-uid@google.com", base + 14 * H, base + 15 * H, email));
  captureInvite(id, m);
  db.upsertMessages([(await import("../src/server/mime")).fromGmail(id, m)]);
  expect(cdb.listCalendars(id)).toEqual([]);
  const yes = await call("POST", `/api/invites/${id}/t-early/inv-early/respond`, { response: "accepted" });
  expect(yes).toMatchObject({ status: 200 });
  expect(g.event(email, "early")!.attendees!.find((a) => a.self)!.responseStatus).toBe("accepted");
  // the primary calendar by its address, as Google names it in the list
  expect(g.calls.find((c) => c.method === "PATCH")!.path).toBe(`calendars/${email}/events/early`);
  // the sync it starts brings the calendar and the answered event
  await syncCalendar(id);
  expect(cdb.getEvent(id, email, "early")!.self_response).toBe("accepted");
});

test("in the demo, answering an invite to a repeating event answers the series it's on", async () => {
  const { id, email, g } = connect({
    setup: (g) => g.put(g.email, {
      id: "weekly_1", recurringEventId: "weekly", iCalUID: "weekly-uid@google.com", summary: "Weekly sync", start: at(base + 11 * H), end: at(base + 12 * H),
      attendees: [{ email: "priya@northwind.io", organizer: true, responseStatus: "accepted" }, { email: g.email, self: true, responseStatus: "needsAction" }],
    }),
  });
  await syncCalendar(id);
  const m = inviteMail("inv-w", "t-w", ics("weekly-uid@google.com", base + 11 * H, base + 12 * H, email));
  captureInvite(id, m);
  db.upsertMessages([(await import("../src/server/mime")).fromGmail(id, m)]);
  const calls = g.calls.length;
  await respondToInvite(id, "inv-w", "t-w", "tentative", true);
  expect(cdb.getEvent(id, email, "weekly_1")!.self_response).toBe("tentative");
  expect(g.calls.length).toBe(calls); // the demo never calls Google
});

test("an invite in mail synced before Tern kept them is read from its .ics attachment, once", async () => {
  const { id, email } = connect();
  const text = ics("old-uid@google.com", base + 3 * H, base + 4 * H, email);
  let fetched = 0;
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "gmail.googleapis.com" && url.pathname.endsWith("/attachments/att9")) {
      fetched++;
      return Response.json({ data: Buffer.from(text).toString("base64url"), size: text.length });
    }
    return real(input, init);
  }) as typeof fetch;
  uninstall.push(() => void (globalThis.fetch = real));
  db.upsertMessages([{
    id: "old1", account_id: id, thread_id: "t-old", internal_date: Date.now(), from_name: "Priya", from_email: "priya@northwind.io", to: [], cc: [],
    subject: "Retro", snippet: "", text: "", html: "", labels: ["INBOX"], message_id: "", references: "",
    attachments: [{ id: "att9", filename: "invite.ics", mimeType: "application/ics", size: 900 }],
  }]);
  // the message has an .ics, so Gmail is asked for its calendar part; this fake Gmail serves only the attachment
  cdb.saveInvite(id, "old1", null, "att9");
  expect((await threadInvites(id, "t-old"))[0].ics.uid).toBe("old-uid@google.com");
  await threadInvites(id, "t-old");
  expect(fetched).toBe(1);
});

test("a thread without an invite has none, and costs Gmail nothing", async () => {
  const { id } = connect();
  db.upsertMessages([{
    id: "plain", account_id: id, thread_id: "t-plain", internal_date: Date.now(), from_name: "Bo", from_email: "bo@x.io", to: [], cc: [],
    subject: "Lunch?", snippet: "", text: "", html: "", labels: ["INBOX"], message_id: "", references: "", attachments: [],
  }]);
  expect(await threadInvites(id, "t-plain")).toEqual([]);
});

test("bad calendar input is a 400, unknown ones a 404", async () => {
  const { id } = connect();
  expect((await call("GET", "/api/calendar/events?from=10&to=5")).status).toBe(400);
  expect((await call("GET", "/api/calendar/events?from=x&to=5")).status).toBe(400);
  expect((await call("PATCH", `/api/calendars/${id}/nope`, { shown: false })).status).toBe(404);
  expect((await call("POST", "/api/calendar/events", { accountId: id, calendarId: "nope", summary: "x", start: 1, end: 2 })).status).toBe(404);
  expect((await call("POST", `/api/calendar/events/${id}/nope/nope/respond`, { response: "accepted" })).status).toBe(404);
  expect((await call("GET", `/api/invites/${id}/nope`)).status).toBe(404);
});

// ---------- what the review found ----------

test("an account that connected without the calendar syncs it once it is allowed later", async () => {
  const { id, g } = connect({ scopes: "https://www.googleapis.com/auth/gmail.modify" });
  await syncCalendar(id, { force: true }); // what completeOAuth does on the first connect
  db.updateAccount(id, { scopes: GRANTED }); // the in-app re-consent
  g.put(g.email, { id: "standup", summary: "Standup", start: at(base + 9 * H), end: at(base + 10 * H) });
  await syncCalendar(id, { force: true });
  expect(g.calls.length).toBeGreaterThan(0);
  expect(cdb.listCalendars(id).map((c) => c.id)).toEqual([g.email]);
});

test("removing an account while its calendar syncs doesn't reject (an unhandled rejection exits the server)", async () => {
  const { id, g } = connect();
  g.put(g.email, { id: "e1", summary: "x", start: at(base), end: at(base + H) });
  const handle = g.handle.bind(g);
  g.handle = async (url, init) => {
    if (url.pathname.endsWith("/events")) db.deleteAccount(id);
    return handle(url, init);
  };
  await expect(syncCalendar(id)).resolves.toBeUndefined();
});

test("a one-off event 13 months out that exists before the first sync is there from the start", async () => {
  const { id, g } = connect();
  const far = base + 400 * 24 * H;
  g.put(g.email, { id: "far", summary: "Wedding", start: at(far), end: at(far + H) });
  // a repeating event's series isn't taken for a one-off: its instances come as the window reaches them
  g.put(g.email, { id: "weekly", summary: "Weekly", start: at(base), end: at(base + H), series: true });
  await syncCalendar(id);
  g.put(g.email, { id: "other", summary: "Other", start: at(base + 2 * H), end: at(base + 3 * H) });
  await syncCalendar(id, { force: true });
  expect(cdb.eventsBetween(far - H, far + 2 * H, { account: id }).map((e) => e.summary)).toEqual(["Wedding"]);
  expect(cdb.getEvent(id, g.email, "weekly")).toBeNull();
});

test("the window moves on: instances of a repeating event come as it nears them, the sync token kept", async () => {
  const { id, g } = connect();
  const later = Date.now() + 340 * 24 * H;
  // an instance of a series made long before: no change for the sync token to bring
  g.put(g.email, { id: "weekly_340", recurringEventId: "weekly", summary: "Weekly", start: at(later), end: at(later + H) });
  await syncCalendar(id);
  const token = cdb.getCalendar(id, g.email)!.sync_token;
  // as if the first sync were 40 days ago: its window ends 325 days from now, short of the instance
  const windowTo = Date.now() + 325 * 24 * H;
  cdb.setCalendarSync(id, g.email, { window_to: windowTo });
  cdb.applyEvents(id, g.email, [], ["weekly_340"]);
  const since = g.calls.length;
  await syncCalendar(id);
  const extend = g.calls.slice(since).find((c) => c.query.timeMin && !c.query.syncToken)!;
  expect(Date.parse(extend.query.timeMin)).toBe(windowTo);
  expect(cdb.getEvent(id, g.email, "weekly_340")?.summary).toBe("Weekly");
  expect(cdb.getCalendar(id, g.email)!.sync_token).not.toBeNull();
  expect(cdb.getCalendar(id, g.email)!.window_to).toBeGreaterThan(Date.now() + 364 * 24 * H);
  expect(token).not.toBeNull();
  // and not again until it nears the end once more
  const again = g.calls.length;
  await syncCalendar(id, { force: true });
  expect(g.calls.slice(again).filter((c) => c.query.timeMin)).toEqual([]);
});

test("the calendar's routes leave /api/events to the live updates", async () => {
  const res = await app.request("/api/events", { headers: { accept: "text/event-stream" } });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  await res.body?.cancel();
});

// ---------- changing and deleting events ----------

const path = (id: string, cal: string, ev: string) => `/api/calendar/events/${id}/${encodeURIComponent(cal)}/${encodeURIComponent(ev)}`;
/** Your own weekly series of six, starting tomorrow, with a guest (so Google tells them of changes). */
function withSeries(setup?: (g: FakeCalendar) => void) {
  return connect({
    setup: (g) => {
      g.putSeries(g.email, {
        id: "weekly", summary: "Team sync", start: { ...at(base + 10 * H), timeZone: "Europe/Amsterdam" }, end: { ...at(base + 11 * H), timeZone: "Europe/Amsterdam" },
        recurrence: ["RRULE:FREQ=WEEKLY;COUNT=6"], attendees: [{ email: g.email, self: true, organizer: true, responseStatus: "accepted" }, { email: "dana@northwind.io", responseStatus: "accepted" }],
      });
      setup?.(g);
    },
  });
}
const times = (id: string, cal: string, series: string) => cdb.eventsBySeries(id, cal, series).map((e) => (e.start - base) / H);

test("changing an event of your own sends Google only what changed, and Google tells the guests", async () => {
  const { id, g } = connect({
    setup: (g) => g.put(g.email, { id: "lunch", summary: "Lunch", location: "Canteen", start: at(base + 12 * H), end: at(base + 13 * H), organizer: { email: g.email, self: true }, attendees: [{ email: "ana@example.org", responseStatus: "accepted" }] }),
  });
  await syncCalendar(id);
  g.calls = [];
  const r = await call("PATCH", path(id, g.email, "lunch"), { summary: "Lunch", location: "Café", start: base + 12.5 * H, end: base + 13.5 * H, timeZone: "Europe/Amsterdam" });
  expect(r.status).toBe(200);
  expect(g.calls).toHaveLength(1);
  expect(g.calls[0]).toMatchObject({ method: "PATCH", query: { sendUpdates: "all" } });
  expect(g.calls[0].body).toEqual({ location: "Café", start: { dateTime: new Date(base + 12.5 * H).toISOString(), timeZone: "Europe/Amsterdam" }, end: { dateTime: new Date(base + 13.5 * H).toISOString(), timeZone: "Europe/Amsterdam" } });
  expect(r.json.event).toMatchObject({ id: "lunch", location: "Café", start: base + 12.5 * H });
  expect(cdb.getEvent(id, g.email, "lunch")).toMatchObject({ location: "Café", start: base + 12.5 * H, end: base + 13.5 * H });
  // nothing that differs: nothing sent
  g.calls = [];
  expect((await call("PATCH", path(id, g.email, "lunch"), { summary: " Lunch ", location: "Café" })).status).toBe(200);
  expect(g.calls).toEqual([]);
  expect((await call("PATCH", path(id, g.email, "lunch"), { start: base + 14 * H, end: base + 13 * H })).json.error).toMatch(/end after/);
  expect((await call("PATCH", path(id, g.email, "lunch"), { summary: "  " })).json.error).toMatch(/title/);
  expect((await call("PATCH", path(id, g.email, "lunch") + "?x", { summary: "x", scope: "all" })).status).toBe(400);
  expect((await call("PATCH", path(id, g.email, "nope"), { summary: "x" })).status).toBe(404);
});

test("a view-only calendar's events, and a guest's copy of someone else's, can't be changed or deleted: Google is never asked", async () => {
  const { id, g } = richAccount();
  g.put(g.email, { id: "theirs", summary: "Planning", start: at(base + 15 * H), end: at(base + 16 * H), organizer: { email: "priya@northwind.io", displayName: "Priya" }, attendees: [{ email: g.email, self: true, responseStatus: "accepted" }] });
  await syncCalendar(id);
  g.calls = [];
  const ro = await call("PATCH", path(id, IMPORTED, "climb"), { summary: "Moved" });
  expect(ro.status).toBe(400);
  expect(ro.json.error).toBe("iCloud – Climbing is view-only: you can see its events but not change them.");
  expect((await call("DELETE", path(id, IMPORTED, "climb"))).json.error).toBe("iCloud – Climbing is view-only: you can see its events but not delete them.");
  expect((await call("PATCH", path(id, g.email, "theirs"), { summary: "Mine now" })).json.error).toBe("Priya organizes this event, so only they can change it.");
  expect((await call("DELETE", path(id, g.email, "theirs"))).json.error).toMatch(/only they can delete it. Answer No/);
  expect(g.calls).toEqual([]);
  expect(cdb.getEvent(id, IMPORTED, "climb")!.summary).toBe("Bouldering");
});

test("one time of a repeating event: only that time changes, or is deleted", async () => {
  const { id, g } = withSeries();
  await syncCalendar(id);
  expect(times(id, g.email, "weekly")).toEqual([10, 178, 346, 514, 682, 850]);
  const third = cdb.eventsBySeries(id, g.email, "weekly")[2];
  g.calls = [];
  const r = await call("PATCH", path(id, g.email, third.id), { start: third.start + H, end: third.end + H, scope: "one" });
  expect(r.status).toBe(200);
  expect(g.calls.map((c) => [c.method, c.path])).toEqual([["PATCH", `calendars/${g.email}/events/${third.id}`]]);
  expect(times(id, g.email, "weekly")).toEqual([10, 178, 347, 514, 682, 850]);
  // the sheet it goes back to still says how it repeats: Google's copy of one time leaves the rule out
  expect(r.json.event).toMatchObject({ id: third.id, recurring_id: "weekly", rrule: third.rrule });
  expect(third.rrule).toBeTruthy();

  g.calls = [];
  expect((await call("DELETE", path(id, g.email, third.id) + "?scope=one")).status).toBe(200);
  expect(g.calls.map((c) => [c.method, c.path, c.query.sendUpdates])).toEqual([["DELETE", `calendars/${g.email}/events/${third.id}`, "all"]]);
  expect(times(id, g.email, "weekly")).toEqual([10, 178, 514, 682, 850]);
  // deleted on Google already (in another app): the same
  expect((await call("DELETE", path(id, g.email, cdb.eventsBySeries(id, g.email, "weekly")[0].id))).status).toBe(200);
});

test("only your alerts, from a later time on: the series splits and only guests on other calendar apps are told", async () => {
  const { id, g } = withSeries();
  await syncCalendar(id);
  const third = cdb.eventsBySeries(id, g.email, "weekly")[2];
  g.calls = [];
  expect((await call("PATCH", path(id, g.email, third.id), { alerts: [30], scope: "following" })).status).toBe(200);
  const sent = g.calls.filter((c) => c.method !== "GET");
  expect(sent.map((c) => [c.method, c.query.sendUpdates])).toEqual([["PATCH", "externalOnly"], ["POST", "externalOnly"]]);
  expect(sent[1].body.reminders).toEqual({ useDefault: false, overrides: [{ method: "popup", minutes: 30 }] });
});

test("this and following times: the series ends before this one and a new one takes the rest, with the change and the times left", async () => {
  const { id, g } = withSeries();
  await syncCalendar(id);
  const third = cdb.eventsBySeries(id, g.email, "weekly")[2];
  g.calls = [];
  const r = await call("PATCH", path(id, g.email, third.id), { summary: "Team sync (new time)", start: third.start + H, end: third.end + H, timeZone: "Europe/Amsterdam", scope: "following" });
  expect(r.status).toBe(200);
  const cut = g.calls.find((c) => c.method === "PATCH")!;
  expect(cut.path).toBe(`calendars/${g.email}/events/weekly`);
  expect(cut.body).toEqual({ recurrence: [`RRULE:FREQ=WEEKLY;UNTIL=${new Date(third.start - 1000).toISOString().replace(/[-:]|\.\d+/g, "")}`] });
  const fresh = g.calls.find((c) => c.method === "POST")!;
  expect(fresh.query.sendUpdates).toBe("all");
  // six in all: two before, so four from here
  expect(fresh.body).toMatchObject({ summary: "Team sync (new time)", recurrence: ["RRULE:FREQ=WEEKLY;COUNT=4"], start: { dateTime: new Date(third.start + H).toISOString() } });
  expect(fresh.body.attendees.map((a: { email: string }) => a.email)).toContain("dana@northwind.io");
  expect(times(id, g.email, "weekly")).toEqual([10, 178]);
  const newId = r.json.event.recurring_id;
  expect(newId).not.toBe("weekly");
  expect(times(id, g.email, newId)).toEqual([347, 515, 683, 851]);
  expect(r.json.event).toMatchObject({ start: third.start + H, summary: "Team sync (new time)" });
});

test("this and following from the first time changes the whole series; deleting from it deletes the series", async () => {
  const { id, g } = withSeries();
  await syncCalendar(id);
  const first = cdb.eventsBySeries(id, g.email, "weekly")[0];
  g.calls = [];
  expect((await call("PATCH", path(id, g.email, first.id), { location: "Room 2", scope: "following" })).status).toBe(200);
  expect(g.calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.path, c.body])).toEqual([["PATCH", `calendars/${g.email}/events/weekly`, { location: "Room 2" }]]);
  expect(cdb.eventsBySeries(id, g.email, "weekly").map((e) => e.location)).toEqual(Array(6).fill("Room 2"));

  g.calls = [];
  expect((await call("DELETE", path(id, g.email, first.id) + "?scope=following")).status).toBe(200);
  expect(g.calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.path, c.query.sendUpdates])).toEqual([["DELETE", `calendars/${g.email}/events/weekly`, "all"]]);
  expect(times(id, g.email, "weekly")).toEqual([]);
});

test("deleting this and following times ends the series before this one", async () => {
  const { id, g } = withSeries();
  await syncCalendar(id);
  const fourth = cdb.eventsBySeries(id, g.email, "weekly")[3];
  g.calls = [];
  expect((await call("DELETE", path(id, g.email, fourth.id) + "?scope=following")).status).toBe(200);
  expect(g.calls.find((c) => c.method === "PATCH")!.body).toEqual({ recurrence: [`RRULE:FREQ=WEEKLY;UNTIL=${new Date(fourth.start - 1000).toISOString().replace(/[-:]|\.\d+/g, "")}`] });
  expect(g.calls.some((c) => c.method === "DELETE")).toBe(false);
  expect(times(id, g.email, "weekly")).toEqual([10, 178, 346]);
  expect((await call("DELETE", path(id, g.email, fourth.id) + "?scope=every")).status).toBe(400);
});

test("in the demo, a change or delete is Tern's alone: this and later times move together, Google is never called", async () => {
  const { id, g } = withSeries();
  await syncCalendar(id);
  const [, second] = cdb.eventsBySeries(id, g.email, "weekly");
  g.calls = [];
  const saved = await editEvent(id, g.email, second.id, { start: second.start + 2 * H, end: second.end + 2 * H }, "following", true);
  expect(saved.start).toBe(second.start + 2 * H);
  expect(times(id, g.email, "weekly")).toEqual([10, 180, 348, 516, 684, 852]);
  const demo = createApp({ demo: true });
  const res = await demo.request(path(id, g.email, second.id) + "?scope=following", { method: "DELETE", headers: { "x-tern": "1" } });
  expect(res.status).toBe(200);
  expect(times(id, g.email, "weekly")).toEqual([10]);
  expect(g.calls).toEqual([]);
});

test("a note sent with an answer reaches Google with it and shows by your name; an answer without one keeps it, an empty one takes it back", async () => {
  const base = Math.ceil(Date.now() / H) * H + 9 * 24 * H;
  const { id, email, g } = connect({
    setup: (g) => {
      g.put(g.email, {
        id: "retro", iCalUID: "retro-uid@google.com", summary: "Retro", start: at(base + 14 * H), end: at(base + 15 * H),
        organizer: { email: "priya@northwind.io", displayName: "Priya Natarajan" },
        attendees: [
          { email: "priya@northwind.io", displayName: "Priya Natarajan", responseStatus: "accepted", organizer: true, comment: "Bring the numbers" },
          { email: g.email, responseStatus: "needsAction", self: true },
        ],
      });
    },
  });
  await syncCalendar(id);
  // a guest's note comes with the event
  expect(cdb.getEvent(id, email, "retro")!.attendees.find((a) => a.organizer)!.comment).toBe("Bring the numbers");
  const url = `/api/calendar/events/${id}/${encodeURIComponent(email)}/retro/respond`;
  const mine = () => cdb.getEvent(id, email, "retro")!.attendees.find((a) => a.self)!;
  const sent = () => g.calls.filter((c) => c.method === "PATCH").at(-1)!.body.attendees.find((a: any) => a.self);

  expect((await call("POST", url, { response: "tentative", note: "  Might be 10 minutes late  " })).status).toBe(200);
  expect(sent()).toMatchObject({ responseStatus: "tentative", comment: "Might be 10 minutes late" });
  expect(mine()).toMatchObject({ response: "tentative", comment: "Might be 10 minutes late" });

  // a change of answer alone leaves the note as it was
  expect((await call("POST", url, { response: "accepted" })).status).toBe(200);
  expect(sent()).toMatchObject({ responseStatus: "accepted", comment: "Might be 10 minutes late" });

  // an empty one takes it back
  expect((await call("POST", url, { response: "accepted", note: "" })).status).toBe(200);
  expect(sent().comment).toBe("");
  expect(mine().comment).toBeUndefined();

  expect((await call("POST", url, { response: "accepted", note: 12 })).status).toBe(400);
});

test("guests and alerts on a new event: invitations go out only when there are guests, and alerts replace the calendar's own", async () => {
  const { id, g } = connect();
  await syncCalendar(id);
  g.calls = [];
  const made = await call("POST", "/api/calendar/events", {
    accountId: id, calendarId: g.email, summary: "Kickoff", start: base + 10 * H, end: base + 11 * H,
    guests: [" Ana@Example.org", "ana@example.org", g.email, { email: "bo@example.org", name: " Bo Lund " }], alerts: [10, 60, 10],
  });
  expect(made.status).toBe(200);
  const insert = g.calls.find((c) => c.method === "POST")!;
  expect(insert.query.sendUpdates).toBe("all");
  // each guest once, you not among them, by the name they were picked by; alerts as phone notifications, soonest last
  expect(insert.body.attendees).toEqual([{ email: "ana@example.org" }, { email: "bo@example.org", displayName: "Bo Lund" }]);
  expect(insert.body.reminders).toEqual({ useDefault: false, overrides: [{ method: "popup", minutes: 60 }, { method: "popup", minutes: 10 }] });
  expect(made.json.event.attendees.map((a: { email: string; name: string }) => [a.email, a.name])).toEqual([["ana@example.org", ""], ["bo@example.org", "Bo Lund"]]);
  expect(made.json.event.reminders).toEqual(insert.body.reminders);

  // no guests: no invitation, and no alerts asked for keeps the calendar's own
  g.calls = [];
  expect((await call("POST", "/api/calendar/events", { accountId: id, calendarId: g.email, summary: "Gym", start: base + 18 * H, end: base + 19 * H, guests: [] })).status).toBe(200);
  const plain = g.calls.find((c) => c.method === "POST")!;
  expect(plain.query.sendUpdates).toBe("none");
  expect(plain.body.attendees).toBeUndefined();
  expect(plain.body.reminders).toBeUndefined();

  g.calls = [];
  expect((await call("POST", "/api/calendar/events", { accountId: id, calendarId: g.email, summary: "x", start: base, end: base + H, guests: ["not an address"] })).json.error).toMatch(/“not an address” isn't an email address/);
  expect((await call("POST", "/api/calendar/events", { accountId: id, calendarId: g.email, summary: "x", start: base, end: base + H, alerts: [-5] })).json.error).toMatch(/four weeks/);
  expect(g.calls).toEqual([]);
});

test("changing guests sends Google the whole list, rooms and answers kept; changing only your alerts tells no one", async () => {
  const room = { email: "c_room42@resource.calendar.google.com", resource: true, responseStatus: "accepted" as const };
  const { id, g } = connect({
    setup: (g) =>
      g.put(g.email, {
        id: "sync", summary: "Sync", start: at(base + 9 * H), end: at(base + 10 * H), organizer: { email: g.email, self: true },
        attendees: [{ email: g.email, self: true, organizer: true, responseStatus: "accepted" }, { email: "ana@example.org", responseStatus: "accepted", comment: "Will be late" }, { email: "bo@example.org", responseStatus: "declined" }, room],
        reminders: { useDefault: false, overrides: [{ method: "email", minutes: 1440 }, { method: "popup", minutes: 10 }] },
      }),
  });
  await syncCalendar(id);
  expect(cdb.getEvent(id, g.email, "sync")!.reminders).toEqual({ useDefault: false, overrides: [{ method: "email", minutes: 1440 }, { method: "popup", minutes: 10 }] });

  g.calls = [];
  const r = await call("PATCH", path(id, g.email, "sync"), { guests: ["ana@example.org", { email: "cy@example.org", name: "Cy Park" }] });
  expect(r.status).toBe(200);
  const patch = g.calls.find((c) => c.method === "PATCH")!;
  expect(patch.query.sendUpdates).toBe("all");
  expect(patch.body.attendees.map((a: { email: string }) => a.email)).toEqual([g.email, "ana@example.org", room.email, "cy@example.org"]);
  // Ana's answer and note stay hers; Cy goes by the name picked
  expect(patch.body.attendees[1]).toMatchObject({ responseStatus: "accepted", comment: "Will be late" });
  expect(patch.body.attendees[3]).toEqual({ email: "cy@example.org", displayName: "Cy Park", responseStatus: "needsAction" });
  expect(cdb.getEvent(id, g.email, "sync")!.attendees.map((a) => a.email)).toEqual([g.email, "ana@example.org", "cy@example.org"]);

  // the same guests: nothing sent
  g.calls = [];
  expect((await call("PATCH", path(id, g.email, "sync"), { guests: ["cy@example.org", "ana@example.org"] })).status).toBe(200);
  expect(g.calls).toEqual([]);

  // alerts only: the email reminder stays, and the guests hear nothing
  const a = await call("PATCH", path(id, g.email, "sync"), { alerts: [30] });
  expect(a.status).toBe(200);
  const alerts = g.calls.find((c) => c.method === "PATCH")!;
  expect(alerts.query.sendUpdates).toBe("none");
  expect(alerts.body).toEqual({ reminders: { useDefault: false, overrides: [{ method: "email", minutes: 1440 }, { method: "popup", minutes: 30 }] } });
  // back to the calendar's own
  g.calls = [];
  expect((await call("PATCH", path(id, g.email, "sync"), { alerts: null })).status).toBe(200);
  expect(g.calls.find((c) => c.method === "PATCH")!.body).toEqual({ reminders: { useDefault: true } });
  expect(cdb.getEvent(id, g.email, "sync")!.reminders).toEqual({ useDefault: true });
});

test("a calendar's own alerts come with it from Google's list", async () => {
  const { id, g } = connect({ setup: (g) => g.addCalendar({ id: "team@group.calendar.google.com", summary: "Team", accessRole: "writer", defaultReminders: [{ method: "popup", minutes: 15 }] }) });
  await syncCalendar(id);
  expect(cdb.getCalendar(id, "team@group.calendar.google.com")!.default_reminders).toEqual([{ method: "popup", minutes: 15 }]);
  expect(cdb.listCalendars(id).find((c) => c.id === g.email)!.default_reminders).toEqual([]);
});

test("Google refusing an event change reads as what it means, not its own terse words", async () => {
  const { GmailError } = await import("../src/server/gmail");
  const g = (status: number, message: string, reason?: string) => new GmailError(status, message, false, reason ? { error: { errors: [{ reason }] } } : {});
  const said = (e: unknown, what: "add" | "change" | "delete" = "change") => (googleRefused(e, what) as Error).message;
  expect(said(g(403, "Forbidden", "forbidden"), "add")).toBe("Google won't let you add events on this calendar.");
  expect(said(g(403, "Calendar usage limits exceeded.", "quotaExceeded"))).toMatch(/limiting how many changes/);
  expect(said(new GmailError(429, CALENDAR_LIMITED, true))).toMatch(/limiting how many changes/);
  expect(said(g(410, "Resource has been deleted"), "delete")).toMatch(/isn't on Google Calendar any more/);
  expect(said(g(400, "Invalid attendee email."))).toMatch(/guests' addresses/);
  expect(said(g(503, "Backend Error"))).toMatch(/isn't answering/);
  expect(said(new TypeError("fetch failed"))).toMatch(/couldn't reach Google/);
  expect((googleRefused(g(403, "Forbidden"), "change") as InstanceType<typeof CalendarError>).status).toBe(409);
  // Tern's own words, and what Google said that isn't one of these, pass as they were
  const own = new CalendarError("Give the event a title");
  expect(googleRefused(own, "add")).toBe(own);
  expect(said(g(400, "Bad recurrence rule"))).toBe("Bad recurrence rule");
});

// ---------- repeating events' rules ----------

const rruleOf = (id: string, cal: string, series: string) => cdb.eventsBySeries(id, cal, series)[0]?.rrule;
const stampOf = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, "");

test("a series' rule comes with its times: from the first sync, after a change on Google, and goes with the series", async () => {
  const { id, g } = withSeries((g) => g.put(g.email, { id: "lunch", summary: "Lunch", start: at(base + 12 * H), end: at(base + 13 * H) }));
  await syncCalendar(id);
  expect(rruleOf(id, g.email, "weekly")).toBe("FREQ=WEEKLY;COUNT=6");
  expect(cdb.eventsBetween(base, base + 2 * 24 * H, { account: id }).map((e) => [e.id, e.rrule])).toEqual([["weekly_" + stampOf(base + 10 * H), "FREQ=WEEKLY;COUNT=6"], ["lunch", null]]);
  // one list call brings every series' rule: no call per series
  expect(g.calls.filter((c) => c.path === `calendars/${g.email}/events/weekly`)).toEqual([]);

  // the rule changed in Google Calendar: its times come in the next page, and the rule is asked for again
  const master = g.event(g.email, "weekly")!;
  const until = stampOf(base + 10 * H + 14 * 24 * H);
  g.put(g.email, { ...master, recurrence: [`RRULE:FREQ=WEEKLY;UNTIL=${until}`] });
  for (const e of cdb.eventsBySeries(id, g.email, "weekly").slice(3)) g.cancel(g.email, e.id);
  g.calls = [];
  await syncCalendar(id, { force: true });
  expect(g.calls.filter((c) => c.path === `calendars/${g.email}/events/weekly`).map((c) => c.method)).toEqual(["GET"]);
  expect(rruleOf(id, g.email, "weekly")).toBe(`FREQ=WEEKLY;UNTIL=${until}`);

  // deleted on Google: the rule goes with its times
  g.cancel(g.email, "weekly");
  for (const e of cdb.eventsBySeries(id, g.email, "weekly")) g.cancel(g.email, e.id);
  await syncCalendar(id, { force: true });
  expect(cdb.seriesRules(id, g.email, "weekly")).toBeNull();
});

test("a series Google lists without its rule (its times only) gets it with a call of its own", async () => {
  const { id, g } = connect();
  // as an older Tern had it: the times, no rule; a full fetch brings it
  g.putSeries(g.email, { id: "daily", summary: "Water plants", start: at(base + 8 * H), end: at(base + 8.25 * H), recurrence: ["RRULE:FREQ=DAILY;INTERVAL=2;COUNT=4"] });
  await syncCalendar(id);
  cdb.setSeries(id, g.email, "daily", null);
  expect(cdb.seriesWithoutRules(id, g.email)).toEqual(["daily"]);
  g.expireTokens();
  await syncCalendar(id, { force: true });
  expect(rruleOf(id, g.email, "daily")).toBe("FREQ=DAILY;INTERVAL=2;COUNT=4");
  expect(cdb.seriesWithoutRules(id, g.email)).toEqual([]);
});

test("a new repeating event: Google gets the rule, and Tern lists its times with it at once", async () => {
  const { id, g } = connect();
  await syncCalendar(id);
  g.calls = [];
  const r = await call("POST", "/api/calendar/events", { accountId: id, calendarId: g.email, summary: "Piano", start: base + 17 * H, end: base + 18 * H, timeZone: "Europe/Amsterdam", repeat: "FREQ=WEEKLY;COUNT=3" });
  expect(r.status).toBe(200);
  expect(g.calls.find((c) => c.method === "POST")!.body.recurrence).toEqual(["RRULE:FREQ=WEEKLY;COUNT=3"]);
  const series = r.json.event.recurring_id;
  expect(series).toBeTruthy();
  expect(r.json.event).toMatchObject({ start: base + 17 * H, rrule: "FREQ=WEEKLY;COUNT=3" });
  expect(times(id, g.email, series)).toEqual([17, 185, 353]);

  for (const [repeat, why] of [
    ["FREQ=HOURLY", "every day, week, month or year"],
    ["FREQ=WEEKLY;BYHOUR=9", "isn't a repeat rule"],
    ["FREQ=WEEKLY;UNTIL=tomorrow", "end isn't a date"],
    [`FREQ=DAILY;UNTIL=${stampOf(base)}`, "end after the event starts"],
    ["FREQ=DAILY;COUNT=2;UNTIL=20991231", "not both"],
  ]) {
    const bad = await call("POST", "/api/calendar/events", { accountId: id, calendarId: g.email, summary: "Piano", start: base + 17 * H, end: base + 18 * H, repeat });
    expect([bad.status, bad.json.error]).toEqual([400, expect.stringContaining(why)]);
  }
});

test("Repeat on an event: one starts repeating, a series changes from this time on (never this time alone), and stops", async () => {
  const { id, g } = withSeries((g) => g.put(g.email, { id: "lunch", summary: "Lunch", start: at(base + 12 * H), end: at(base + 13 * H) }));
  await syncCalendar(id);

  // a one-off event starts repeating: it's the series' first time
  const r = await call("PATCH", path(id, g.email, "lunch"), { repeat: "FREQ=DAILY;COUNT=3" });
  expect(r.status).toBe(200);
  expect(g.calls.at(-2)).toMatchObject({ method: "PATCH", body: { recurrence: ["RRULE:FREQ=DAILY;COUNT=3"] }, query: { sendUpdates: "all" } });
  expect(r.json.event).toMatchObject({ recurring_id: "lunch", rrule: "FREQ=DAILY;COUNT=3", start: base + 12 * H });
  expect(times(id, g.email, "lunch")).toEqual([12, 36, 60]);
  expect(cdb.getEvent(id, g.email, "lunch")).toBeNull();

  // the same rule again is no change: Google isn't asked
  g.calls = [];
  expect((await call("PATCH", path(id, g.email, r.json.event.id), { repeat: "FREQ=DAILY;COUNT=3", scope: "following" })).status).toBe(200);
  expect(g.calls).toEqual([]);

  const third = cdb.eventsBySeries(id, g.email, "weekly")[2];
  const once = await call("PATCH", path(id, g.email, third.id), { repeat: "FREQ=DAILY;COUNT=2", scope: "one" });
  expect([once.status, once.json.error]).toEqual([400, expect.stringContaining("future events")]);

  // from a later time: the series ends before it, and a new one repeats by the new rule from here
  const split = await call("PATCH", path(id, g.email, third.id), { repeat: "FREQ=DAILY;COUNT=2", scope: "following" });
  expect(split.status).toBe(200);
  expect(g.calls.find((c) => c.method === "POST")!.body.recurrence).toEqual(["RRULE:FREQ=DAILY;COUNT=2"]);
  expect(times(id, g.email, "weekly")).toEqual([10, 178]);
  expect(rruleOf(id, g.email, "weekly")).toBe(`FREQ=WEEKLY;UNTIL=${stampOf(third.start - 1000)}`);
  expect(split.json.event).toMatchObject({ start: third.start, rrule: "FREQ=DAILY;COUNT=2" });
  expect(times(id, g.email, split.json.event.recurring_id)).toEqual([346, 370]);

  // Never, from the first time: one event is left, repeating no more
  const first = cdb.eventsBySeries(id, g.email, "weekly")[0];
  const stop = await call("PATCH", path(id, g.email, first.id), { repeat: "", scope: "following" });
  expect(stop.status).toBe(200);
  expect(g.calls.at(-1)).toMatchObject({ method: "PATCH", path: `calendars/${g.email}/events/weekly`, body: { recurrence: [] } });
  expect(stop.json.event).toMatchObject({ id: "weekly", recurring_id: null, rrule: null, start: base + 10 * H });
  expect(times(id, g.email, "weekly")).toEqual([]);
  expect(cdb.seriesRules(id, g.email, "weekly")).toBeNull();
});

test("deleting this and later times leaves the earlier ones with the series' new end", async () => {
  const { id, g } = withSeries();
  await syncCalendar(id);
  const fourth = cdb.eventsBySeries(id, g.email, "weekly")[3];
  expect((await call("DELETE", path(id, g.email, fourth.id) + "?scope=following")).status).toBe(200);
  expect(rruleOf(id, g.email, "weekly")).toBe(`FREQ=WEEKLY;UNTIL=${stampOf(fourth.start - 1000)}`);
});

test("in the demo, a repeating event's times come from its rule; a new repeat from a later time ends the series before it", async () => {
  const { id, g } = connect();
  await syncCalendar(id);
  g.calls = [];
  const { createEvent } = await import("../src/server/calendar");
  const made = await createEvent({ accountId: id, calendarId: g.email, summary: "Book club", start: base + 19 * H, end: base + 21 * H, timeZone: "Europe/Amsterdam", repeat: "FREQ=WEEKLY;INTERVAL=2;COUNT=3" }, true);
  expect(made).toMatchObject({ start: base + 19 * H, rrule: "FREQ=WEEKLY;INTERVAL=2;COUNT=3" });
  const series = made.recurring_id!;
  expect(times(id, g.email, series)).toEqual([19, 355, 691]);

  const second = cdb.eventsBySeries(id, g.email, series)[1];
  const saved = await editEvent(id, g.email, second.id, { repeat: "" }, "following", true);
  expect(saved).toMatchObject({ id: second.id, recurring_id: null, rrule: null, start: second.start });
  expect(times(id, g.email, series)).toEqual([19]);
  expect(rruleOf(id, g.email, series)).toBe(`FREQ=WEEKLY;INTERVAL=2;COUNT=3;UNTIL=${stampOf(second.start - 1000)}`.replace(";COUNT=3", ""));
  expect(g.calls).toEqual([]);
});

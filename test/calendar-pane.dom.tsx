import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GlobalWindow } from "happy-dom";

// the calendar's side pane against copies on other people's calendars, and all-day events either side of today
const win = new GlobalWindow({ url: "http://localhost/" });
const g = globalThis as Record<string, unknown>;
for (const k of Object.getOwnPropertyNames(win)) {
  if (k in globalThis && !/^(Event|EventTarget|\w+Event)$/.test(k)) continue;
  try {
    g[k] = (win as unknown as Record<string, unknown>)[k];
  } catch {}
}
Object.assign(g, { window: win, document: win.document, navigator: win.navigator, location: win.location, history: win.history, IS_REACT_ACT_ENVIRONMENT: true });
for (let p = win.HTMLElement.prototype; p; p = Object.getPrototypeOf(p)) delete (p as { animate?: unknown }).animate;
g.EventSource = class {
  close() {}
};
afterAll(() => void win.happyDOM.close());

process.env.TERN_HOME = mkdtempSync(join(tmpdir(), "tern-cal-pane-"));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const db = await import("../src/server/db");
const cdb = await import("../src/server/calendar-db");
const { seal } = await import("../src/server/crypto");
const { fromGoogle, respond, writable } = await import("../src/server/calendar");
const { CALENDAR_SCOPES } = await import("../src/server/gmail");
const { CalendarView } = await import("../src/web/components/calendar");
const { TooltipProvider } = await import("../src/web/components/ui/tooltip");
const { useCal, eventKey, isoDay, addDays, startOfDay } = await import("../src/web/lib/calendar");
const { useStore } = await import("../src/web/lib/store");

db.openDb(":memory:");
db.upsertAccount({ id: "a", email: "me@x.io", name: "Me", color: "#888", token: seal(JSON.stringify({ access_token: "tok", expiry_date: Date.now() + 3600_000 })) });
db.updateAccount("a", { scopes: CALENDAR_SCOPES.join(" ") });
const minesRow = { account_id: "a", id: "me@x.io", name: "me@x.io", description: "", color: "#4285f4", access: "owner" as const, kind: "primary" as const, time_zone: "UTC", position: 0, selected: true };
const samsRow = { account_id: "a", id: "sam@x.io", name: "Sam", description: "", color: "#0b8043", access: "reader" as const, kind: "shared" as const, time_zone: "UTC", position: 1, selected: true };
cdb.upsertCalendar(minesRow);
cdb.upsertCalendar(samsRow);
const mine = { ...cdb.getCalendar("a", "me@x.io")!, writable: writable(minesRow) };
const sams = { ...cdb.getCalendar("a", "sam@x.io")!, writable: writable(samsRow) };
const account = { id: "a", email: "me@x.io", name: "Me", color: "#888", status: "idle", error: null, connected: true, calendar: { granted: true, status: "idle", error: null } };

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
/** What the app's API answers with for events, and the answers it was sent. */
let events: () => unknown[] = () => [];
const posted: string[] = [];
const app = async (url: string, init?: RequestInit) => {
  const path = new URL(url, "http://localhost").pathname;
  if (init?.method === "POST" && path.endsWith("/respond")) {
    posted.push(decodeURIComponent(path));
    return json({ error: "You need to have writer access to this calendar." }, 500);
  }
  if (path === "/api/calendar/events") return json({ events: events() });
  if (path === "/api/calendars") return json({ calendars: [mine, sams] });
  if (path === "/api/accounts") return json({ accounts: [account], counts: { accounts: {}, categories: {} }, labels: [] });
  return json({ ok: true });
};
g.fetch = app;

let unmount = async () => {};
afterEach(async () => {
  await unmount();
  posted.length = 0;
  g.fetch = app;
});
async function open(anchor: number, mode: "week" | "agenda") {
  useStore.setState({ view: "calendar" } as never);
  useCal.setState({ anchor, mode, selected: null, draft: null });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  await act(async () => root.render(<QueryClientProvider client={qc}><TooltipProvider><CalendarView /></TooltipProvider></QueryClientProvider>));
  await settle();
  unmount = async () => {
    await act(async () => root.unmount());
    el.remove();
  };
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const waitingRows = () => [...document.querySelectorAll("h3")].find((h) => h.textContent === "Waiting for your answer")?.parentElement?.querySelectorAll("li").length ?? 0;

const start = startOfDay(Date.now()) + 86400_000 + 10 * 3600_000;

test("today's pane lists today's all-day events, not yesterday's or tomorrow's", async () => {
  const today = startOfDay(Date.now());
  const mk = (id: string, summary: string, off: number) => {
    const s = isoDay(addDays(today, off)), e = isoDay(addDays(today, off + 1));
    return {
      account_id: "a", calendar_id: "me@x.io", id, ical_uid: id, recurring_id: null, summary, description: "", location: "", start: Date.parse(`${s}T00:00:00Z`), end: Date.parse(`${e}T00:00:00Z`),
      all_day: 1, start_date: s, end_date: e, status: "confirmed", busy: 1, organizer: null, self_response: null, attendees: [], link: "", meet: "", color: null, updated: 0,
    };
  };
  cdb.applyEvents("a", "me@x.io", [mk("yest", "Yesterday Holiday", -1), mk("tod", "Today Event", 0), mk("tom", "Tomorrow Holiday", 1)], []);
  // the API pads all-day events by a day either side, for other time zones, as the server does
  events = () => cdb.eventsBetween(today, addDays(today, 1));
  await open(today, "week");
  const items = [...document.querySelectorAll('aside[aria-label="Today"] li button')].map((b) => b.textContent);
  expect(items.some((t) => t?.includes("Today Event"))).toBe(true);
  expect(items.filter((t) => t?.includes("Yesterday") || t?.includes("Tomorrow"))).toEqual([]);
});

test("a read-only calendar's event you're a guest on offers no answer, and the server sends none to Google", async () => {
  const attendees = [{ email: "priya@x.io", organizer: true, responseStatus: "accepted" as const }, { email: "sam@x.io", self: true, responseStatus: "accepted" as const }, { email: "me@x.io", responseStatus: "needsAction" as const }];
  const ev = fromGoogle("a", "sam@x.io", { id: "both", summary: "Roadmap", start: { dateTime: new Date(start).toISOString() }, end: { dateTime: new Date(start + 3600_000).toISOString() }, attendees })!;
  // even as rows synced before Tern knew better had it: your answer on Sam's copy
  const stale = { ...ev, self_response: "needsAction" as const, attendees: ev.attendees.map((a) => (a.email === "me@x.io" ? { ...a, self: true } : a)) };
  events = () => [stale];
  await open(start, "agenda");
  expect(waitingRows()).toBe(0);
  await act(async () => useCal.getState().select(eventKey(ev)));
  const pane = document.querySelector('aside[aria-label="Event"]')!;
  expect(pane.textContent).toContain("View only.");
  expect(pane.textContent).not.toContain("Going?");
  await act(async () => void document.body.dispatchEvent(new win.KeyboardEvent("keydown", { key: "y", bubbles: true }) as unknown as Event));
  await settle();
  expect(posted).toEqual([]);

  // and asked anyway, the server finds no copy of yours to answer on: nothing reaches Sam's calendar
  expect(ev.self_response).toBeNull();
  cdb.applyEvents("a", "sam@x.io", [ev], []);
  const google: string[] = [];
  g.fetch = async (url: string, init?: RequestInit) => {
    const u = new URL(url, "http://localhost");
    if (u.hostname === "www.googleapis.com") google.push(`${init?.method ?? "GET"} ${u.pathname}`);
    return json({ id: "both", attendees });
  };
  await expect(respond("a", "sam@x.io", "both", "accepted")).rejects.toThrow(/isn't yours/);
  expect(google.filter((c) => c.startsWith("PATCH"))).toEqual([]);
});

test("a meeting I'm on, seen on a colleague's read-only calendar too, is answered once, on my calendar", async () => {
  const copy = (calendar_id: string) => ({
    account_id: "a", calendar_id, id: "roadmap", ical_uid: "roadmap-uid", recurring_id: null, summary: "Roadmap", description: "", location: "", start, end: start + 3600_000,
    all_day: 0, start_date: "", end_date: "", status: "confirmed", busy: 1, organizer: { name: "", email: "hr@x.io" }, self_response: "needsAction",
    attendees: [{ name: "", email: "hr@x.io", response: "accepted", organizer: true }, { name: "Sam", email: "sam@x.io", response: "accepted" }, { name: "", email: "me@x.io", response: "needsAction", self: true }],
    link: "", meet: "", color: null, updated: 0,
  });
  const both = [copy(mine.id), copy(sams.id)];
  events = () => both;
  await open(start, "agenda");
  expect(waitingRows()).toBe(1);
  await act(async () => useCal.getState().select(eventKey(both[1] as never)));
  expect(document.querySelector('aside[aria-label="Event"]')?.textContent).not.toContain("Going?");
  await act(async () => void document.body.dispatchEvent(new win.KeyboardEvent("keydown", { key: "y", bubbles: true }) as unknown as Event));
  await settle();
  expect(posted.every((p) => !p.includes("sam@x.io"))).toBe(true);
  // on my own copy, it's mine to answer
  await act(async () => useCal.getState().select(eventKey(both[0] as never)));
  expect(document.querySelector('aside[aria-label="Event"]')?.textContent).toContain("Going?");
  await act(async () => void document.body.dispatchEvent(new win.KeyboardEvent("keydown", { key: "y", bubbles: true }) as unknown as Event));
  await settle();
  expect(posted).toEqual(["/api/calendar/events/a/me@x.io/roadmap/respond"]);
});

test("phone-wide, the grid keeps the width: today's list and an event come over it when asked for, and Escape puts each away", async () => {
  const media = g.matchMedia;
  g.matchMedia = (query: string) => ({ matches: query.includes("768"), addEventListener() {}, removeEventListener() {} });
  const escape = (on: Element) => act(async () => void on.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as unknown as Event));
  try {
    const ev = fromGoogle("a", "me@x.io", { id: "standup", summary: "Standup", start: { dateTime: new Date(start).toISOString() }, end: { dateTime: new Date(start + 1800_000).toISOString() } })!;
    events = () => [ev];
    await open(start, "agenda");
    // nothing beside the grid until asked for
    expect(document.querySelector("aside")).toBeNull();
    const trigger = document.getElementById("calendar-today")!;
    expect(trigger.getAttribute("aria-label")).toBe("Today's events");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await act(async () => trigger.click());
    await settle();
    expect(document.querySelector('aside[aria-label="Today"]')).not.toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    // the keyboard goes in with it
    expect(document.activeElement?.closest("aside")).not.toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");

    // an event opened from it closes back to the list, then the list closes, and the keyboard is back on its button
    await act(async () => useCal.getState().select(eventKey(ev)));
    expect(document.querySelector('aside[aria-label="Event"]')).not.toBeNull();
    await escape(document.body);
    expect(document.querySelector('aside[aria-label="Today"]')).not.toBeNull();
    const close = [...document.querySelectorAll<HTMLButtonElement>('aside[aria-label="Today"] button')].find((b) => b.getAttribute("aria-label") === "Close")!;
    close.focus();
    await escape(close);
    await settle();
    expect(document.querySelector("aside")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // an event chosen in the grid comes over it on its own
    await act(async () => useCal.getState().select(eventKey(ev)));
    expect(document.querySelector('aside[aria-label="Event"]')).not.toBeNull();
    await escape(document.body);
    expect(document.querySelector("aside")).toBeNull();
  } finally {
    g.matchMedia = media;
  }
});

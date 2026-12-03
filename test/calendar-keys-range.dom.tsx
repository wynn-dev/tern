import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GlobalWindow } from "happy-dom";

// j and k with nothing picked start from the days on screen, not from the weeks the grid keeps loaded around them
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

process.env.TERN_HOME = mkdtempSync(join(tmpdir(), "tern-cal-keys-"));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CalendarView } = await import("../src/web/components/calendar");
const { TooltipProvider } = await import("../src/web/components/ui/tooltip");
const { useCal, addDays, eventKey, startOfDay, startOfWeek } = await import("../src/web/lib/calendar");
const { useStore } = await import("../src/web/lib/store");

const cal = { account_id: "a", id: "me@x.io", name: "me@x.io", description: "", color: "#4285f4", access: "owner", kind: "primary", time_zone: "UTC", position: 0, shown: 1, writable: true };
const account = { id: "a", email: "me@x.io", name: "Me", color: "#888", status: "idle", error: null, connected: true, calendar: { granted: true, status: "idle", error: null } };
const ev = (id: string, start: number) => ({
  account_id: "a", calendar_id: "me@x.io", id, ical_uid: id, recurring_id: null, summary: id, description: "", location: "", start, end: start + 3600_000,
  all_day: 0, start_date: "", end_date: "", status: "confirmed", busy: 1, organizer: null, self_response: null, attendees: [], link: "", meet: "", color: null, updated: 0,
});
const week = startOfWeek(Date.now());
// one event in the week on screen, one three weeks on
const onScreen = ev("on-screen", addDays(week, 2) + 10 * 3600_000);
const later = ev("three-weeks-on", addDays(week, 23) + 10 * 3600_000);
const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { "content-type": "application/json" } });
g.fetch = async (url: string) => {
  const u = new URL(url, "http://localhost");
  if (u.pathname === "/api/calendar/events") {
    const from = Number(u.searchParams.get("from")), to = Number(u.searchParams.get("to"));
    return json({ events: [onScreen, later].filter((e) => e.end > from && e.start < to) });
  }
  if (u.pathname === "/api/calendars") return json({ calendars: [cal] });
  if (u.pathname === "/api/accounts") return json({ accounts: [account], counts: { accounts: {}, categories: {} }, labels: [] });
  return json({ ok: true });
};
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const key = (k: string) => act(async () => void document.body.dispatchEvent(new win.KeyboardEvent("keydown", { key: k, bubbles: true }) as unknown as Event));

for (const k of ["k", "ArrowUp"]) {
  test(`${k} with nothing picked, this week on screen, picks an event on screen and keeps the week`, async () => {
    useStore.setState({ view: "calendar" } as never);
    useCal.setState({ anchor: week, mode: "week", cols: 7, selected: null, draft: null });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const el = document.createElement("div");
    document.body.append(el);
    const root = createRoot(el);
    await act(async () => root.render(<QueryClientProvider client={qc}><TooltipProvider><CalendarView /></TooltipProvider></QueryClientProvider>));
    try {
      await settle();
      await key(k);
      await settle();
      expect(useCal.getState().selected).toBe(eventKey(onScreen));
      expect(startOfDay(useCal.getState().anchor)).toBe(week);
    } finally {
      await act(async () => root.unmount());
      el.remove();
    }
  });
}

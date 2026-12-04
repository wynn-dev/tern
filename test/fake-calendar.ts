/**
 * A fake Google Calendar API for one user, with what Tern relies on: calendarList and events.list with sync tokens
 * (incremental pages carry deletions as cancelled events; an expired token is a 410), singleEvents expansion,
 * iCalUID lookup, events.get / patch / insert / delete, a series' instances (a rule of DAILY or WEEKLY with INTERVAL,
 * COUNT or UNTIL is expanded; a new UNTIL cancels the times after it), and Google's real refusals (rate limits, a
 * missing scope).
 * Calendars are whatever the test adds, so a subscribed iCal feed (…@import.calendar.google.com, reader) and
 * someone's shared one (freeBusyReader) sit next to the primary calendar.
 */
import type { GCalendar, GEvent } from "../src/server/calendar";

type Stored = GEvent & { seq: number; /** a repeating event's series: left out of singleEvents listings */ series?: boolean };

export const RATE_LIMIT_403 = {
  error: { errors: [{ domain: "usageLimits", reason: "rateLimitExceeded", message: "Rate Limit Exceeded" }], code: 403, message: "Rate Limit Exceeded" },
};
export const NO_SCOPE_403 = {
  error: {
    code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED",
    errors: [{ message: "Insufficient Permission", domain: "global", reason: "insufficientPermissions" }],
    details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT", domain: "googleapis.com" }],
  },
};

const when = (d?: { date?: string; dateTime?: string }) => Date.parse(d?.dateTime ?? `${d?.date}T00:00:00Z`);
/** The last moment a rule's UNTIL lets a time start at (an all-day UNTIL takes in its whole day). */
const untilOf = (rule: string) => {
  const u = /(?:^|[:;])UNTIL=([^;]+)/.exec(rule)?.[1];
  if (!u) return Infinity;
  return u.length === 8 ? Date.parse(`${u.slice(0, 4)}-${u.slice(4, 6)}-${u.slice(6)}T23:59:59Z`) : Date.parse(u.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
};

export class FakeCalendar {
  private seq = 1;
  /** Sync tokens from before this are expired: Google answers 410 Gone. */
  minValidSeq = 0;
  calendars = new Map<string, { entry: GCalendar; events: Map<string, Stored>; seq: number; deleted?: boolean }>();
  calls: { method: string; path: string; query: Record<string, string>; body?: any }[] = [];
  /** Refuse everything until then, as Google does once the per-minute quota is spent. */
  blockedUntil = 0;
  /** Once this many calls have been served, refuse for `ms`. */
  blockAfter?: { served: number; ms: number };
  served = 0;
  refused = 0;
  /** The token doesn't carry the calendar scope: every call is a 403 insufficientPermissions. */
  noScope = false;
  /** Fewer per page than Google's 2,500, so paging gets exercised. */
  pageSize = 50;

  /** `accessToken`: the account it answers for; calls with another token go on to the next fake (or the network). */
  constructor(readonly email = "me@example.com", readonly accessToken?: string) {
    this.addCalendar({ id: email, summary: email, accessRole: "owner", primary: true, backgroundColor: "#9fc6e7", timeZone: "Europe/Amsterdam" });
  }

  addCalendar(c: GCalendar) {
    this.calendars.set(c.id, { entry: c, events: new Map(), seq: this.seq++ });
    return c.id;
  }

  removeCalendar(id: string) {
    const c = this.calendars.get(id)!;
    c.deleted = true;
    c.seq = this.seq++;
  }

  /** Add or change an event; it shows up in the next incremental page. */
  put(calendarId: string, e: GEvent & { series?: boolean }) {
    const cal = this.calendars.get(calendarId)!;
    const prev = cal.events.get(e.id);
    const ev: Stored = { status: "confirmed", iCalUID: `${e.id}@google.com`, ...prev, ...e, seq: this.seq++, updated: new Date().toISOString() };
    cal.events.set(e.id, ev);
    return ev;
  }

  /** Delete an event: kept as a cancelled tombstone, as Google does for sync. */
  cancel(calendarId: string, id: string) {
    const cal = this.calendars.get(calendarId)!;
    cal.events.set(id, { ...cal.events.get(id)!, status: "cancelled", seq: this.seq++ });
  }

  /** Every sync token handed out so far stops working. */
  expireTokens() {
    this.minValidSeq = ++this.seq;
  }

  event(calendarId: string, id: string) {
    return this.calendars.get(calendarId)?.events.get(id);
  }

  private token(kind: string) {
    return `${kind}:${this.seq}`;
  }

  /** The seq a token was issued at, or null when it has expired. */
  private since(token: string): number | null {
    const n = Number(token.split(":").at(-1));
    return Number.isFinite(n) && n >= this.minValidSeq ? n : null;
  }

  private page<T>(items: T[], q: URLSearchParams, kind: string) {
    const from = Number(q.get("pageToken") ?? 0);
    const size = Math.min(Number(q.get("maxResults") ?? 250), this.pageSize);
    const slice = items.slice(from, from + size);
    const more = from + size < items.length;
    return { items: slice, ...(more ? { nextPageToken: String(from + size) } : { nextSyncToken: this.token(kind) }) };
  }

  /**
   * A repeating event: the series (with its rule) and its times, each `<series>_<start>` with its originalStartTime,
   * as Google expands them. Only what Tern's tests need: DAILY or WEEKLY, INTERVAL, COUNT, UNTIL; at most 60 times.
   */
  putSeries(calendarId: string, e: GEvent & { recurrence: string[] }) {
    const master = this.put(calendarId, { ...e, series: true });
    this.expand(calendarId, master);
    return master;
  }

  private expand(calendarId: string, master: Stored) {
    const rule = master.recurrence?.find((r) => r.startsWith("RRULE:"));
    if (!rule) return;
    const part = (k: string) => new RegExp(`(?:^|[:;])${k}=([^;]+)`).exec(rule)?.[1];
    const step = (part("FREQ") === "DAILY" ? 1 : 7) * Number(part("INTERVAL") ?? 1) * 86400_000;
    const count = Number(part("COUNT") ?? 60);
    const until = untilOf(rule);
    const allDay = !!master.start?.date;
    const t0 = allDay ? Date.parse(`${master.start!.date}T00:00:00Z`) : Date.parse(master.start!.dateTime!);
    const len = (allDay ? Date.parse(`${master.end!.date}T00:00:00Z`) : Date.parse(master.end!.dateTime!)) - t0;
    const at = (ms: number) => (allDay ? { date: new Date(ms).toISOString().slice(0, 10) } : { dateTime: new Date(ms).toISOString(), ...(master.start!.timeZone && { timeZone: master.start!.timeZone }) });
    const { seq: _, series: __, recurrence: ___, ...fields } = master;
    for (let i = 0; i < Math.min(count, 60); i++) {
      const t = t0 + i * step;
      if (t > until) break;
      const id = `${master.id}_${new Date(t).toISOString().replace(/[-:]|\.\d+/g, "").replace(/T000000Z$/, allDay ? "" : "T000000Z")}`;
      if (this.event(calendarId, id)) continue;
      this.put(calendarId, { ...fields, id, iCalUID: master.iCalUID, recurringEventId: master.id, originalStartTime: at(t), start: at(t), end: at(t + len) });
    }
  }

  // a series lists with its rule, as Google's do
  private strip = ({ seq: _, series, ...e }: Stored): GEvent => (series && !e.recurrence ? { ...e, recurrence: ["RRULE:FREQ=WEEKLY"] } : e);

  async handle(url: URL, init?: RequestInit): Promise<Response> {
    // "primary" names the user's own calendar, as in Google's API
    const path = decodeURIComponent(url.pathname.replace(/^\/calendar\/v3\//, "")).replace(/^calendars\/primary\//, `calendars/${this.email}/`);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const q = url.searchParams;
    const json = (b: unknown, status = 200) => Response.json(b, { status });
    if (this.noScope) return json(NO_SCOPE_403, 403);
    if (Date.now() < this.blockedUntil) {
      this.refused++;
      return json(RATE_LIMIT_403, 403);
    }
    this.served++;
    if (this.blockAfter && this.served >= this.blockAfter.served) {
      this.blockedUntil = Date.now() + this.blockAfter.ms;
      this.blockAfter = undefined;
    }
    this.calls.push({ method, path, query: Object.fromEntries(q), body });

    if (path === "users/me/calendarList") {
      const token = q.get("syncToken");
      let list = [...this.calendars.values()];
      if (token) {
        const since = this.since(token);
        if (since === null) return json({ error: { code: 410, message: "Sync token is no longer valid, a full sync is required." } }, 410);
        list = list.filter((c) => c.seq >= since);
      } else list = list.filter((c) => !c.deleted);
      return json(this.page(list.map((c) => (c.deleted ? { id: c.entry.id, deleted: true } : c.entry)), q, "list"));
    }

    const m = /^calendars\/([^/]+)\/events(?:\/([^/]+)(\/instances)?)?$/.exec(path);
    const cal = m && this.calendars.get(m[1]);
    if (!m || !cal || cal.deleted) return json({ error: { code: 404, message: "Not Found" } }, 404);
    const [, calId, id, instances] = m;
    const writer = cal.entry.accessRole === "owner" || cal.entry.accessRole === "writer";
    const busyOnly = cal.entry.accessRole === "freeBusyReader";
    const view = (e: Stored): GEvent => (busyOnly ? { id: e.id, status: e.status, start: e.start, end: e.end } : this.strip(e));

    if (!id && method === "GET") {
      let list = [...cal.events.values()];
      const uid = q.get("iCalUID");
      if (uid) return json({ items: list.filter((e) => e.iCalUID === uid && !e.recurringEventId).map(view) });
      // instances, or else each series once (with its rule) and no instances
      list = list.filter((e) => (q.get("singleEvents") === "true" ? !e.series : !e.recurringEventId));
      const token = q.get("syncToken");
      if (token) {
        if (q.has("timeMin") || q.has("timeMax")) return json({ error: { code: 400, message: "Bad Request" } }, 400);
        const since = this.since(token);
        if (since === null) return json({ error: { code: 410, message: "Sync token is no longer valid, a full sync is required." } }, 410);
        list = list.filter((e) => e.seq >= since);
      } else {
        list = list.filter((e) => e.status !== "cancelled");
        const min = q.get("timeMin") ? Date.parse(q.get("timeMin")!) : -Infinity;
        const max = q.get("timeMax") ? Date.parse(q.get("timeMax")!) : Infinity;
        const at = (d?: { date?: string; dateTime?: string }) => Date.parse(d?.dateTime ?? `${d?.date}T00:00:00Z`);
        // a series lists when any time of it falls in the window: it runs to its last time, or on without an end
        const ends = (e: Stored) => {
          if (!e.series) return at(e.end);
          const rule = e.recurrence?.find((r) => r.startsWith("RRULE:")) ?? "";
          const times = [...cal.events.values()].filter((i) => i.recurringEventId === e.id && i.status !== "cancelled");
          return /UNTIL=|COUNT=/.test(rule) ? Math.max(at(e.end), ...times.map((i) => at(i.end))) : Infinity;
        };
        list = list.filter((e) => at(e.start) < max && ends(e) > min);
      }
      list.sort((a, b) => a.seq - b.seq);
      return json(this.page(list.map(view), q, `events:${calId}`));
    }
    if (!id && method === "POST") {
      if (!writer) return json({ error: { code: 403, message: "Forbidden" } }, 403);
      const fresh = { ...body, id: `new${this.seq}` };
      const e = body.recurrence?.length ? this.putSeries(calId, fresh) : this.put(calId, fresh);
      return json(this.strip(e));
    }
    const e = id ? cal.events.get(id) : undefined;
    if (!e || e.status === "cancelled") return json({ error: { code: 404, message: "Not Found" } }, 404);
    const times = () => [...cal.events.values()].filter((i) => i.recurringEventId === e.id);
    if (instances && method === "GET") {
      const at = when;
      const min = q.get("timeMin") ? Date.parse(q.get("timeMin")!) : -Infinity;
      const max = q.get("timeMax") ? Date.parse(q.get("timeMax")!) : Infinity;
      const list = times()
        .filter((i) => (q.get("showDeleted") === "true" || i.status !== "cancelled") && at(i.start) < max && at(i.end) > min)
        .sort((a, b) => at(a.originalStartTime ?? a.start) - at(b.originalStartTime ?? b.start));
      return json(this.page(list.map(view), q, `instances:${e.id}`));
    }
    if (method !== "GET" && !writer) return json({ error: { code: 403, message: "Forbidden" } }, 403);
    if (method === "GET") return json(view(e));
    if (method === "PATCH") {
      // a rule on an event that didn't repeat makes it a series; none on a series leaves its first time alone
      if (!e.series && body.recurrence?.length) return json(this.strip(this.putSeries(calId, { ...e, ...body, id: e.id })));
      if (e.series && body.recurrence && !body.recurrence.length) {
        for (const i of times()) this.cancel(calId, i.id);
        return json(this.strip(this.put(calId, { ...e, ...body, id: e.id, series: false })));
      }
      const next = this.put(calId, { ...e, ...body, id: e.id });
      // a guest's answer reaches every instance of the series
      if (body.attendees) for (const i of times()) this.put(calId, { ...i, attendees: body.attendees });
      if (e.series) {
        // the series' title, place or notes change on every time not changed on its own; a new rule ends or adds times
        const { start: _s, end: _e, recurrence: _r, attendees: _a, ...fields } = body;
        for (const i of times()) if (i.status !== "cancelled") this.put(calId, { ...i, ...fields });
        // an UNTIL ends the series there: the times after it are deleted
        const rule = body.recurrence?.find((r: string) => r.startsWith("RRULE:"));
        if (rule) for (const i of times()) if (i.status !== "cancelled" && when(i.originalStartTime ?? i.start) > untilOf(rule)) this.cancel(calId, i.id);
        // a new start for the series moves every time with it
        if (body.start && e.start) {
          const by = when(body.start) - when(e.start);
          const len = when(body.end ?? e.end) - when(body.start);
          const moved = (d: { date?: string; dateTime?: string; timeZone?: string } | undefined, ms: number) =>
            d?.date ? { date: new Date(when(d) + ms).toISOString().slice(0, 10) } : { ...d, dateTime: new Date(when(d) + ms).toISOString() };
          for (const i of times()) if (i.status !== "cancelled") this.put(calId, { ...i, start: moved(i.start, by), end: moved(i.start, by + len) });
        }
      }
      return json(this.strip(next));
    }
    if (method === "DELETE") {
      // an instance's id: that one time; a series': it and every time of it
      this.cancel(calId, e.id);
      for (const i of times()) this.cancel(calId, i.id);
      return new Response(null, { status: 204 });
    }
    return json({ error: { code: 405, message: "Method not allowed" } }, 405);
  }

  /** Route Tern's calls to www.googleapis.com/calendar here; returns a function that puts fetch back. */
  install() {
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const auth = new Headers(init?.headers).get("authorization");
      const mine = !this.accessToken || auth === `Bearer ${this.accessToken}`;
      return mine && url.hostname === "www.googleapis.com" && url.pathname.startsWith("/calendar/v3/") ? this.handle(url, init) : real(input, init);
    }) as typeof fetch;
    return () => void (globalThis.fetch = real);
  }
}

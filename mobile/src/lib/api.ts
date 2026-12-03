import type { AccountsResponse, Address, Action, CalEvent, Calendar, Invite, Message, NewEvent, Response as Answer, SendInput, Session, Stats, Thread } from "./types";
import type { PairingOffer } from "./pairing";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Connection = { server: string; token: string | null };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** fetch that gives up after `ms`, so an address that doesn't answer (the wrong network) fails fast. */
async function fetchWithin(f: Fetch, url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await f(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function errorOf(res: Response): Promise<ApiError> {
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  return new ApiError(res.status, json.error ?? `Tern answered ${res.status}`);
}

/**
 * Trades a pairing code for this phone's own token at the first of the offer's addresses that answers.
 * A refused code stops there: every address is the same server, and each wrong try counts against the code.
 */
export async function pair(offer: PairingOffer, name: string, f: Fetch = fetch, timeoutMs = 5000): Promise<{ server: string; token: string; deviceId: string }> {
  const unreachable: string[] = [];
  for (const server of offer.urls) {
    let res: Response;
    try {
      res = await fetchWithin(f, `${server}/api/pair`, {
        method: "POST",
        headers: { "x-tern": "1", "content-type": "application/json" },
        body: JSON.stringify({ code: offer.code, name }),
      }, timeoutMs);
    } catch {
      unreachable.push(server);
      continue;
    }
    if (res.status === 404) throw new ApiError(404, "This Tern is too old to pair with a phone. Update it from its Settings, then try again.");
    if (!res.ok) throw await errorOf(res);
    const { token, deviceId } = (await res.json()) as { token: string; deviceId: string };
    return { server, token, deviceId };
  }
  throw new ApiError(0, `Can't reach Tern at ${unreachable.join(" or ")}. Is the phone on the same network (or Tailscale) as the computer running Tern?`);
}

/** Ids as path segments: a calendar's id is an address, with an @ and sometimes a # in it. */
const path = (...parts: string[]) => parts.map(encodeURIComponent).join("/");

/** Tern's HTTP API, as the web app uses it, with this phone's token. `onUnauthorized`: the token was revoked. */
export function createApi(conn: () => Connection, opts: { fetch?: Fetch; onUnauthorized?: () => void } = {}) {
  const f = opts.fetch ?? ((url, init) => fetch(url, init));

  async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { server, token } = conn();
    let res: Response;
    try {
      res = await fetchWithin(f, server + path, {
        method,
        headers: {
          ...(method !== "GET" && { "x-tern": "1" }),
          ...(token && { authorization: `Bearer ${token}` }),
          ...(body !== undefined && { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }, 20_000);
    } catch {
      throw new ApiError(0, "Can't reach Tern. Check that it's running and that you're on its network.");
    }
    if (res.status === 401) {
      opts.onUnauthorized?.();
      throw await errorOf(res);
    }
    if (!res.ok) throw await errorOf(res);
    return (await res.json().catch(() => ({}))) as T;
  }

  return {
    session: () => req<Session>("GET", "/api/session"),
    accounts: () => req<AccountsResponse>("GET", "/api/accounts"),
    threads: (p: { view: string; account?: string; q?: string; unread?: boolean; cursor?: string; limit?: number }) => {
      const qs = Object.entries(p)
        .filter(([, v]) => v !== undefined && v !== "" && v !== false)
        .map(([k, v]) => `${k}=${encodeURIComponent(v === true ? "1" : String(v))}`)
        .join("&");
      return req<{ threads: Thread[]; next: string | null }>("GET", `/api/threads?${qs}`);
    },
    thread: (account: string, thread: string) => req<{ thread: Thread; messages: Message[] }>("GET", `/api/threads/${account}/${thread}`),
    act: (account: string, thread: string, action: Action, undo = false) => req<{ ok: true }>("POST", `/api/threads/${account}/${thread}/${action}${undo ? "?undo=1" : ""}`),
    /** `draft`: the composer's copy, which leaves Drafts once it's sent and is kept with a send that fails. */
    send: (m: SendInput, draft?: unknown) => req<{ id: string; threadId?: string; sendAt?: number }>("POST", "/api/send", { ...m, draft }),
    syncAll: () => req("POST", "/api/sync"),
    stats: (account: string | null) => req<Stats>("GET", `/api/stats${account ? `?account=${encodeURIComponent(account)}` : ""}`),
    /** Take back a send still held for Undo; refused (409) once it has gone. */
    cancelSend: (id: string) => req<{ ok: true }>("DELETE", `/api/send/${encodeURIComponent(id)}`),
    contacts: () => req<{ contacts: (Address & { score: number })[] }>("GET", "/api/contacts"),
    /** Keep the composer's draft in Drafts, copied on to Gmail's (`now`: at once). 409 once it's been sent or deleted. */
    saveDraft: (id: string, m: SendInput, draft: unknown, now = false) => req<{ ok: true }>("PUT", `/api/drafts/${encodeURIComponent(id)}${now ? "?now=1" : ""}`, { ...m, draft }),
    deleteDraft: (id: string) => req<{ ok: boolean }>("DELETE", `/api/drafts/${encodeURIComponent(id)}`),
    /** A draft in Drafts (Gmail's or Tern's), by its message or the newest in a thread, ready for the composer. */
    openDraft: (accountId: string, which: { messageId: string } | { threadId: string }) => req<{ draft: unknown }>("POST", "/api/drafts/open", { accountId, ...which }).then((r) => r.draft),

    // the calendar: every calendar of every account, as the web app's src/web/lib/calendar.ts asks for it
    calendars: () => req<{ calendars: Calendar[] }>("GET", "/api/calendars"),
    setShown: (c: { account_id: string; id: string }, shown: boolean) => req<{ ok: true }>("PATCH", `/api/calendars/${path(c.account_id, c.id)}`, { shown }),
    syncCalendars: () => req<{ ok: true }>("POST", "/api/calendars/sync"),
    events: (from: number, to: number) => req<{ events: CalEvent[] }>("GET", `/api/calendar/events?from=${from}&to=${to}`),
    createEvent: (e: NewEvent) => req<{ event: CalEvent }>("POST", "/api/calendar/events", e),
    /** Answer as yourself; for one time of a repeating event, Tern answers the whole series. */
    respond: (e: Pick<CalEvent, "account_id" | "calendar_id" | "id">, response: Answer) =>
      req<{ ok: true }>("POST", `/api/calendar/events/${path(e.account_id, e.calendar_id, e.id)}/respond`, { response }),
    invites: (account: string, thread: string) => req<{ invites: Invite[] }>("GET", `/api/invites/${path(account, thread)}`),
    respondInvite: (account: string, thread: string, message: string, response: Answer) =>
      req<{ ok: true }>("POST", `/api/invites/${path(account, thread, message)}/respond`, { response }),
  };
}

export type Api = ReturnType<typeof createApi>;

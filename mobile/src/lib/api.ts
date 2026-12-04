import type { AccountsResponse, Address, Action, CalEvent, Calendar, EventEdit, Invite, Message, NewEvent, Response as Answer, Scope, SendInput, Session, Stats, Thread } from "./types";
import type { PairingOffer } from "./pairing";
import type { OutboxSend } from "./sends";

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

/** Is this one of Tailscale's addresses (100.64.0.0/10) or MagicDNS names? */
export function isTailscale(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return /\.ts\.net$/i.test(h) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h);
  } catch {
    return false;
  }
}

/** Why pairing found no Tern at any of the offer's addresses, in words that say what to do. */
export function unreachableMessage(urls: string[]): string {
  const hosts = urls.map((u) => new URL(u).hostname);
  const tried = hosts.length > 1 ? `${hosts.slice(0, -1).join(", ")} or ${hosts[hosts.length - 1]}` : hosts[0];
  const how = urls.some(isTailscale)
    ? "Check that the computer is awake, and that Tailscale is on, on this iPhone too."
    : "Check that the computer is awake and that this iPhone is on the same Wi-Fi.";
  return `This iPhone can't reach Tern at ${tried}. ${how}`;
}

/**
 * Trades a pairing code for this phone's own token at the first of the offer's addresses that answers.
 * Every address is asked at once whether Tern is there, so a dead one (Tailscale off, another network) costs one
 * timeout rather than one each; the code then goes to the first, in the offer's order, that answered. A refused code
 * stops there: every address is the same Tern, and each wrong try counts against the code. Anything else that
 * answers (another server on that address, a Tern that doesn't know the name) moves on to the next.
 */
export async function pair(offer: PairingOffer, name: string, f: Fetch = fetch, timeoutMs = 5000): Promise<{ server: string; token: string; deviceId: string }> {
  const probes = offer.urls.map((server) =>
    fetchWithin(f, `${server}/api/session`, {}, timeoutMs).then(
      (r) => r.ok,
      () => false,
    ),
  );
  let answered: ApiError | null = null;
  for (const [i, server] of offer.urls.entries()) {
    if (!(await probes[i])) continue;
    let res: Response;
    try {
      res = await fetchWithin(f, `${server}/api/pair`, {
        method: "POST",
        headers: { "x-tern": "1", "content-type": "application/json" },
        body: JSON.stringify({ code: offer.code, name }),
      }, timeoutMs);
    } catch {
      continue;
    }
    if (res.ok) {
      const { token, deviceId } = (await res.json()) as { token: string; deviceId: string };
      return { server, token, deviceId };
    }
    // the code itself was refused (wrong, used, expired, too many tries)
    if (res.status === 401 || res.status === 429) throw await errorOf(res);
    answered ??= res.status === 404 ? new ApiError(404, "This Tern is too old to pair with a phone. Update it, then try again.") : await errorOf(res);
  }
  throw answered ?? new ApiError(0, unreachableMessage(offer.urls));
}

/** Ids as path segments: a calendar's id is an address, with an @ and sometimes a # in it. */
const path = (...parts: string[]) => parts.map(encodeURIComponent).join("/");

/** What a request that got no answer says: the computer is asleep or off, or this phone is on another network. */
export const UNREACHABLE = "Can't reach Tern. Check that the computer running it is awake, and that this iPhone is on its Wi-Fi or on Tailscale.";

/**
 * What a toast says about a request that failed. A toast has a line or two, and the whole why of an unanswered
 * request is the toolbar's offline button's to tell: cut to two lines, the advice was lost under an ellipsis.
 */
export const briefly = (e: unknown, otherwise: string) =>
  e instanceof ApiError && e.status === 0 ? "Can't reach Tern right now." : e instanceof Error ? e.message : otherwise;

// a read that hasn't answered in 10 s won't; a send may be carrying attachments over a slow link
const GET_TIMEOUT = 10_000;
const SEND_TIMEOUT = 30_000;
/**
 * How long a read waits. Once Tern is known not to answer, a list opened meanwhile (All Mail, a label) says so after
 * 3 s rather than spinning for the full 10: long enough still for the first answer over a Tailscale link waking up.
 */
export const readWait = (offline: boolean) => (offline ? 3_000 : GET_TIMEOUT);
/**
 * How long a change (a send, an action, a draft's save) waits. Once Tern is known not to answer, 5 s rather than 30:
 * one with no answer waits on the phone and is asked again once Tern answers (lib/client's untilAnswered, the Outbox),
 * and asking twice is safe (a send is known by its draft), so a Send offline needn't hold the composer for half a minute.
 */
export const writeWait = (offline: boolean) => (offline ? 5_000 : SEND_TIMEOUT);
/**
 * How long the check for Tern coming back waits: the full read wait, offline or not. It's what turns the phone online
 * again, so on a link slower than the offline read wait it would otherwise never get an answer in time, and the phone
 * would stay offline until it next came to the foreground.
 */
export const RECONNECT_WAIT = GET_TIMEOUT;

/**
 * Tern's HTTP API, as the web app uses it, with this phone's token. `onUnauthorized`: the token it sent was refused
 * (revoked). `onReachable`: whether Tern answered at all, after every request, with the token it was asked with, so an
 * answer that comes back after unpairing or pairing again can be told apart. `offline`: Tern is known not to answer
 * right now, so a read gives up sooner.
 */
export function createApi(
  conn: () => Connection,
  opts: { fetch?: Fetch; onUnauthorized?: (token: string | null) => void; onReachable?: (ok: boolean, token: string | null) => void; offline?: () => boolean } = {},
) {
  const f = opts.fetch ?? ((url, init) => fetch(url, init));

  async function req<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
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
      }, timeoutMs ?? (method === "GET" ? readWait : writeWait)(!!opts.offline?.()));
    } catch {
      opts.onReachable?.(false, token);
      throw new ApiError(0, UNREACHABLE);
    }
    opts.onReachable?.(true, token);
    if (res.status === 401) {
      opts.onUnauthorized?.(token);
      throw await errorOf(res);
    }
    if (!res.ok) throw await errorOf(res);
    return (await res.json().catch(() => ({}))) as T;
  }

  return {
    session: () => req<Session>("GET", "/api/session"),
    /** Is Tern there again? The check made while it's out of reach, with a wait of its own (RECONNECT_WAIT). */
    reconnect: () => req<Session>("GET", "/api/session", undefined, RECONNECT_WAIT),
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
    /** Ask Tern to check every account now. It answers at once (the checking goes on after), so `timeoutMs` can be short. */
    syncAll: (timeoutMs?: number) => req("POST", "/api/sync", undefined, timeoutMs),
    stats: (account: string | null) => req<Stats>("GET", `/api/stats${account ? `?account=${encodeURIComponent(account)}` : ""}`),
    /** Take back a send still held for Undo; refused (409) once it has gone. */
    cancelSend: (id: string) => req<{ ok: true }>("DELETE", `/api/send/${encodeURIComponent(id)}`),
    /** Held sends, and how the last ones went: for when the app wasn't listening as they settled. */
    outbox: () => req<{ sends: OutboxSend[] }>("GET", "/api/outbox").then((r) => r.sends),
    /** A failed send that's been dealt with (its draft opened, or closed): Tern stops keeping it. */
    dismissSend: (id: string) => req<{ ok: true }>("DELETE", `/api/outbox/${encodeURIComponent(id)}`),
    contacts: () => req<{ contacts: (Address & { score: number })[] }>("GET", "/api/contacts"),
    /** Keep the composer's draft in Drafts, copied on to Gmail's (`now`: at once). 409 once it's been sent or deleted. */
    saveDraft: (id: string, m: SendInput, draft: unknown, now = false) => req<{ ok: true }>("PUT", `/api/drafts/${encodeURIComponent(id)}${now ? "?now=1" : ""}`, { ...m, draft }),
    deleteDraft: (id: string) => req<{ ok: boolean }>("DELETE", `/api/drafts/${encodeURIComponent(id)}`),
    /** A draft in Drafts (Gmail's or Tern's), by its message or the newest in a thread, ready for the composer. */
    openDraft: (accountId: string, which: { messageId: string } | { threadId: string }) => req<{ draft: unknown }>("POST", "/api/drafts/open", { accountId, ...which }).then((r) => r.draft),
    /** Delete a draft in Drafts, here and in Gmail: by its message or the newest in a thread; the mail it answers stays. */
    discardDraft: (accountId: string, which: { messageId: string } | { threadId: string }) => req<{ ok: boolean; id?: string }>("POST", "/api/drafts/discard", { accountId, ...which }),

    // the calendar: every calendar of every account, as the web app's src/web/lib/calendar.ts asks for it
    calendars: () => req<{ calendars: Calendar[] }>("GET", "/api/calendars"),
    setShown: (c: { account_id: string; id: string }, shown: boolean) => req<{ ok: true }>("PATCH", `/api/calendars/${path(c.account_id, c.id)}`, { shown }),
    syncCalendars: () => req<{ ok: true }>("POST", "/api/calendars/sync"),
    events: (from: number, to: number) => req<{ events: CalEvent[] }>("GET", `/api/calendar/events?from=${from}&to=${to}`),
    createEvent: (e: NewEvent) => req<{ event: CalEvent }>("POST", "/api/calendar/events", e),
    /** Change an event you can write to; Tern sends Google only what differs, and Google tells the guests. */
    updateEvent: (e: Pick<CalEvent, "account_id" | "calendar_id" | "id">, edit: EventEdit, scope: Scope = "one") =>
      req<{ event: CalEvent }>("PATCH", `/api/calendar/events/${path(e.account_id, e.calendar_id, e.id)}`, { ...edit, scope }),
    deleteEvent: (e: Pick<CalEvent, "account_id" | "calendar_id" | "id">, scope: Scope = "one") =>
      req<{ ok: true }>("DELETE", `/api/calendar/events/${path(e.account_id, e.calendar_id, e.id)}?scope=${scope}`),
    /** Answer as yourself; for one time of a repeating event, Tern answers the whole series. */
    // `note`: a word for the organizer with the answer ("" takes yours back); left out, any note there was stays
    respond: (e: Pick<CalEvent, "account_id" | "calendar_id" | "id">, response: Answer, note?: string) =>
      req<{ ok: true }>("POST", `/api/calendar/events/${path(e.account_id, e.calendar_id, e.id)}/respond`, note === undefined ? { response } : { response, note }),
    invites: (account: string, thread: string) => req<{ invites: Invite[] }>("GET", `/api/invites/${path(account, thread)}`),
    respondInvite: (account: string, thread: string, message: string, response: Answer, note?: string) =>
      req<{ ok: true }>("POST", `/api/invites/${path(account, thread, message)}/respond`, note === undefined ? { response } : { response, note }),
  };
}

export type Api = ReturnType<typeof createApi>;

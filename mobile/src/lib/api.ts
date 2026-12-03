import type { AccountsResponse, Action, Message, SendInput, Session, Stats, Thread } from "./types";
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

/** What a request that got no answer says: the computer is asleep or off, or this phone is on another network. */
export const UNREACHABLE = "Can't reach Tern. Check that the computer running it is awake, and that this iPhone is on its Wi-Fi or on Tailscale.";

// a read that hasn't answered in 10 s won't; a send may be carrying attachments over a slow link
const GET_TIMEOUT = 10_000;
const SEND_TIMEOUT = 30_000;

/**
 * Tern's HTTP API, as the web app uses it, with this phone's token. `onUnauthorized`: the token it sent was refused
 * (revoked). `onReachable`: whether Tern answered at all, after every request.
 */
export function createApi(
  conn: () => Connection,
  opts: { fetch?: Fetch; onUnauthorized?: (token: string | null) => void; onReachable?: (ok: boolean) => void } = {},
) {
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
      }, method === "GET" ? GET_TIMEOUT : SEND_TIMEOUT);
    } catch {
      opts.onReachable?.(false);
      throw new ApiError(0, UNREACHABLE);
    }
    opts.onReachable?.(true);
    if (res.status === 401) {
      opts.onUnauthorized?.(token);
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
    send: (m: SendInput) => req<{ id: string; threadId: string }>("POST", "/api/send", m),
    syncAll: () => req("POST", "/api/sync"),
    stats: (account: string | null) => req<Stats>("GET", `/api/stats${account ? `?account=${encodeURIComponent(account)}` : ""}`),
  };
}

export type Api = ReturnType<typeof createApi>;

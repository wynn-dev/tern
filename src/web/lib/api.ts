import { clearMoney } from "@/money/lifecycle";
export type Address = { name: string; email: string };
export type Attachment = { id: string; filename: string; mimeType: string; size: number };
export type Account = {
  id: string; email: string; name: string; color: string; status: string; error: string | null; connected: boolean;
  /** Absent on older servers; distinct from explicitly declining calendar access. */
  calendar?: import("./calendar").CalendarState;
  /** Plain text, put under what you write from this account. */
  signature?: string;
};
/** Someone from your mail, for recipient autocomplete; `score` is how much you write to each other, lately. */
export type Contact = { name: string; email: string; score: number };
/** A file uploaded for a message you're writing. */
export type Upload = { id: string; filename: string; mimeType: string; size: number };
/** What goes to POST /api/send: see src/server/actions.ts. */
export type SendInput = {
  accountId: string; to: string; cc?: string; bcc?: string; subject: string; text?: string; html?: string; threadId?: string;
  quote?: string; forward?: string; attachments?: ({ upload: string } | { message: string; id: string })[]; delayMs?: number;
};
/** A send in the server's outbox; `draft` is what the composer sent with it (held and failed ones only). */
export type OutboxSend = {
  id: string; accountId: string; status: "held" | "sending" | "sent" | "failed"; error: string | null; threadId: string | null; sendAt: number; draft: unknown;
};
/** A draft in Drafts: its message, or the newest one in a conversation. */
export type DraftRef = { messageId: string } | { threadId: string };
export type Thread = {
  account_id: string; thread_id: string; subject: string; snippet: string; last_date: number; participants: Address[];
  count: number; unread: number; starred: number; in_inbox: number; in_sent: number; in_trash: number; in_spam: number;
  has_attachments: number; labels: string[]; category: string | null; priority: number | null; summary: string | null;
  needs_reply: number | null; ai_at: number | null;
  /** In Drafts: the newest draft in it. */
  draft?: { to: Address[]; snippet: string; date: number };
};
export type Message = {
  draft_id?: string | null;
  id: string; account_id: string; thread_id: string; internal_date: number; from_name: string; from_email: string;
  to: Address[]; cc: Address[]; subject: string; snippet: string; text: string; html: string; labels: string[];
  message_id: string; references: string; attachments: Attachment[];
};
/**
 * `categories` counts every account; `accounts[id].categories` the same per account, for a scoped sidebar.
 * `inbox` is every thread in the inbox, read or not.
 */
export type Counts = {
  accounts: Record<string, { inbox: number; inboxUnread: number; needsReply: number; drafts?: number; categories: Record<string, number> }>;
  categories: Record<string, number>;
};
export type AccountsResponse = { accounts: Account[]; counts: Counts; labels: { account_id: string; id: string; name: string }[] };
export type Settings = {
  google: { configured: boolean; clientId: string };
  redirectUri: string;
  ai: {
    enabled: boolean; classifyModel: string; writeModel: string; claudePath?: string;
    /** Reasoning effort per model; unset is Default (none sent). */
    classifyEffort?: Effort; writeEffort?: Effort;
    /** Your own Anthropic-compatible endpoint; unset means the Claude Code login. */
    baseUrl?: string; keyHeader?: KeyHeader; apiKeySet: boolean;
  };
};
/** What you cleared in Tern, for one account or All accounts: see src/server/stats.ts. */
export type Stats = {
  today: string;
  /** Threads cleared today: read while unread in the inbox, or taken out of it. */
  cleared: number;
  /** Reached zero unread in the inbox today. */
  zeroToday: boolean;
  /** Days in a row at zero unread, today included once reached. */
  streak: number;
  days: { day: string; read: number; archived: number; trashed: number; spammed: number; cleared: number; zero: boolean }[];
};
export type KeyHeader = "x-api-key" | "bearer";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
/** What Settings › AI saves; `apiKey` goes to the server only, "" removes it, and "" sets an effort back to Default. */
export type AiPatch = Partial<Omit<Settings["ai"], "apiKeySet" | "classifyEffort" | "writeEffort">> & {
  apiKey?: string; classifyEffort?: Effort | ""; writeEffort?: Effort | "";
};
export type AiStatus = {
  enabled: boolean; claudePath: string | null; mode: "login" | "endpoint"; endpoint: string | null; busy: boolean; lastError: string | null;
  lastErrorCode: "signed_out" | "missing" | "rate_limited" | "failed" | null; classified: number;
  /** While a rate limit holds background sorting back: when it may run again (ms since epoch). */
  sortPausedUntil: number | null;
};
/** A build of Tern: the main commit it was built from and when. See src/server/update.ts. */
export type Build = { sha: string; time: string };
export type UpdateStatus = {
  current: Build | null; latest: Build | null; available: boolean; checkedAt: number | null; checking: boolean; checkError: string | null;
  updating: boolean; error: string | null; installed: Build | null; demo?: boolean;
};
/** What clicking Update did: `restart`, the service is restarting onto `build`; `manual`/`start`, it's installed for the next start; `none`, already newest. */
export type UpdateResult = { next: "restart" | "start" | "manual" | "none"; build: Build; status: UpdateStatus };
/** A paired phone. See src/server/devices.ts. */
export type Device = { id: string; name: string; createdAt: number; lastSeen: number; money?: boolean; moneySettings?: boolean };
/** A one-time pairing code, the URLs a phone could reach Tern at (none: Tern listens on this computer only), and the QR's link. */
export type Pairing = { code: string; expiresAt: number; ttl: number; urls: string[]; link: string; money?: boolean; includeSettings?: boolean };
export type Action = "archive" | "inbox" | "star" | "unstar" | "read" | "unread" | "trash" | "untrash" | "spam" | "notspam";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export type Session = { authed: boolean; passwordRequired: boolean; demo: boolean; /** set here, when a request is refused mid-session */ expired?: boolean };

let signedOut: (() => void) | null = null;
let ended = false;
/** Has the server refused a request because the session ended, with no sign-in since? */
export const sessionEnded = () => ended;
/** Called when the server refuses a request because the session has ended (expired, or signed out elsewhere). */
export function onSignedOut(fn: () => void) {
  signedOut = fn;
  return () => {
    if (signedOut === fn) signedOut = null;
  };
}

/** `keepalive`: the request outlives the page, for a save as it closes or reloads. */
async function req<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { "x-tern": "1", ...(body !== undefined && { "content-type": "application/json" }) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      ...(keepalive && { keepalive }),
    });
  } catch {
    throw new ApiError(0, "Can't reach Tern. Check that it's running.");
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/api/login") {
    ended = true;
    signedOut?.();
  }
  if (!res.ok) throw new ApiError(res.status, (json as { error?: string }).error ?? (res.statusText || `Error ${res.status}`));
  return json as T;
}

export const api = {
  session: () => req<Session>("GET", "/api/session").then((s) => (s.authed ? s : { ...s, expired: ended })),
  signIn: (pw: string) => req("POST", "/api/login", { password: pw }).then((r) => ((ended = false), r)),
  signOut: () => {
    clearMoney();
    return req("POST", "/api/logout");
  },
  accounts: () => req<AccountsResponse>("GET", "/api/accounts"),
  connect: () => req<{ url: string; redirectUri: string }>("POST", "/api/accounts/connect"),
  completeConnect: (url: string) => req<{ account: Account }>("POST", "/api/accounts/complete", { url }),
  updateAccount: (id: string, patch: Partial<Pick<Account, "name" | "color" | "signature">>) => req("PATCH", `/api/accounts/${id}`, patch),
  removeAccount: (id: string) => req("DELETE", `/api/accounts/${id}`),
  sync: (id: string) => req("POST", `/api/accounts/${id}/sync`),
  /** Look for new mail in every account now; the server does it at most once every 5 s. */
  syncAll: () => req("POST", "/api/sync"),
  threads: (p: { view: string; account?: string; q?: string; unread?: boolean; cursor?: string }) => {
    const s = new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== "" && v !== false).map(([k, v]) => [k, v === true ? "1" : String(v)]));
    return req<{ threads: Thread[]; next: string | null }>("GET", `/api/threads?${s}`);
  },
  thread: (account: string, thread: string) => req<{ thread: Thread; messages: Message[] }>("GET", `/api/threads/${account}/${thread}`),
  /** `undo`: it takes back the action before it, so that one stops counting toward the day's stats. */
  act: (account: string, thread: string, action: Action, undo = false) => req("POST", `/api/threads/${account}/${thread}/${action}${undo ? "?undo=1" : ""}`),
  stats: (account: string | null) => req<Stats>("GET", `/api/stats${account ? `?account=${encodeURIComponent(account)}` : ""}`),
  /**
   * With `delayMs` it's held that long, for Undo (`unsend`); how it went comes on the event stream, and in `outbox`.
   * `draft` is kept with it, to open again if it fails.
   */
  send: (m: SendInput, draft?: unknown) => req<{ id: string; threadId?: string; sendAt?: number }>("POST", "/api/send", { ...m, draft }),
  unsend: (id: string) => req<{ ok: true }>("DELETE", `/api/send/${encodeURIComponent(id)}`),
  /** Held sends and how the last ones went: for a page that wasn't listening (reloaded, or Tern restarted). */
  outbox: () => req<{ sends: OutboxSend[] }>("GET", "/api/outbox").then((r) => r.sends),
  /** A failed send that's been dealt with (opened again): forget it. */
  dismissSend: (id: string) => req<{ ok: true }>("DELETE", `/api/outbox/${encodeURIComponent(id)}`),
  /**
   * Keep the composer's draft: it's saved in Tern at once, and copied to Gmail's drafts after (a `draft` event says
   * how that went), at once with `now`, else, for one with files, once its turn comes. A 409 means it's been sent or
   * discarded since.
   */
  saveDraft: (id: string, m: SendInput, draft: unknown, keepalive = false, now = false) =>
    req<{ ok: true }>("PUT", `/api/drafts/${encodeURIComponent(id)}${now ? "?now=1" : ""}`, { ...m, draft }, keepalive),
  /** A draft as it was last saved, for a page that reloaded with it open; `error` is why Gmail doesn't have it yet. */
  getDraft: (id: string) => req<{ draft: unknown; error: string | null }>("GET", `/api/drafts/${encodeURIComponent(id)}`),
  deleteDraft: (id: string) => req<{ ok: boolean }>("DELETE", `/api/drafts/${encodeURIComponent(id)}`),
  /** A draft in Drafts (Gmail's, or one of Tern's), by its message or the newest in a thread, made ready for the composer. */
  openDraft: (accountId: string, which: DraftRef) => req<{ draft: unknown }>("POST", "/api/drafts/open", { accountId, ...which }).then((r) => r.draft),
  /** Delete a draft in Drafts, in Gmail too. */
  discardDraft: (accountId: string, which: DraftRef) => req<{ ok: boolean; id?: string }>("POST", "/api/drafts/discard", { accountId, ...which }),
  contacts: () => req<{ contacts: Contact[] }>("GET", "/api/contacts").then((r) => r.contacts),
  aiStatus: () => req<AiStatus>("GET", "/api/ai/status"),
  summarize: (accountId: string, threadId: string) => req<{ summary: string; actions: string[] }>("POST", "/api/ai/summarize", { accountId, threadId }),
  draft: (accountId: string, threadId: string, instruction?: string) => req<{ body: string }>("POST", "/api/ai/draft", { accountId, threadId, instruction }),
  updateStatus: () => req<UpdateStatus>("GET", "/api/update"),
  checkForUpdate: () => req<UpdateStatus>("POST", "/api/update/check"),
  installUpdate: () => req<UpdateResult>("POST", "/api/update"),
  devices: () => req<{ devices: Device[]; canAllowMoney?: boolean; personal?: boolean }>("GET", "/api/devices"),
  pairPhone: (offer: { money: boolean; includeSettings?: boolean }) => req<Pairing>("POST", "/api/devices/pair", offer),
  allowMoney: (id: string, personal?: boolean) => req("POST", `/api/devices/${encodeURIComponent(id)}/money`, personal ? { includeSettings: true } : undefined),
  revokeDevice: (id: string) => req("DELETE", `/api/devices/${encodeURIComponent(id)}`),
  settings: () => req<Settings>("GET", "/api/settings"),
  saveSettings: (s: { google?: { clientId: string; clientSecret: string }; ai?: AiPatch }) => req("PUT", "/api/settings", s),
};

export const threadKey = (t: { account_id: string; thread_id: string }) => `${t.account_id}:${t.thread_id}`;

/** Upload a file for a message you're writing, telling `progress` (0 to 1) as it goes; fetch can't say how far an upload got. */
export function upload(file: File, progress?: (p: number) => void, signal?: AbortSignal): Promise<Upload> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/uploads?name=${encodeURIComponent(file.name || "attachment")}`);
    x.setRequestHeader("x-tern", "1");
    x.setRequestHeader("content-type", file.type || "application/octet-stream");
    x.upload.onprogress = (e) => e.lengthComputable && progress?.(e.loaded / e.total);
    x.onload = () => {
      let json: { error?: string } & Partial<Upload> = {};
      try {
        json = JSON.parse(x.responseText);
      } catch {}
      if (x.status >= 200 && x.status < 300) resolve(json as Upload);
      else reject(new ApiError(x.status, json.error ?? `Couldn't attach ${file.name}`));
    };
    x.onerror = () => reject(new ApiError(0, "Can't reach Tern. Check that it's running."));
    x.onabort = () => reject(new ApiError(0, "Cancelled"));
    signal?.addEventListener("abort", () => x.abort());
    x.send(file);
  });
}

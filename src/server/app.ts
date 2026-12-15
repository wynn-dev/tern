import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { ACTIONS, applyAction, cancelSend, MAX_ATTACHMENTS, send, SendError, type Action, type SendInput } from "./actions";
import { AiError, aiStatus, classifyPending, draftReply, summarizeThread } from "./ai";
import { CalendarError, calendarSoon, createEvent, deleteEvent, editEvent, type EventEdit, googleRefused, respond, type Scope, respondToInvite, syncCalendar, threadInvites, writable } from "./calendar";
import { calendarAccount, eventsBetween, getCalendar, getEvent, listCalendars, type Response, setCalendarAccount, setCalendarShown } from "./calendar-db";
import { EFFORTS, type Effort, loadConfig, saveConfig, type Config } from "./config";
import { randomId, seal, sign, verify } from "./crypto";
import * as db from "./db";
import { browserOrigin, clientAddress, CODE_TTL, deviceFor, deviceForUpdateKey, forwarded, hostOf, isLocal, knownHost, moneyOrigin, moneyPairingRoute, moneyPairingUrl, moneyTransport, newCode, pair, PairError, pairingHost, pairingLink, personalLoginOrigin, reachableUrls, revoke, whenRevoked } from "./devices";
import { closeDraftFor, discardMessage, draftIn, getSavedDraft, openDraft, saveDraft } from "./drafts";
import { events } from "./events";
import { authUrl, calendarGranted, exchangeCode, gmail, redirectUri } from "./gmail";
import { stats } from "./stats";
import { syncAccount, syncSoon } from "./sync";
import { checkForUpdate, demoUpdateStatus, installUpdate, UpdateError, updateStatus } from "./update";
import { appInfo, assetResponse, DEV_DIR, filesIn, loadUpdate, manifestResponse, type PhoneUpdate } from "./updates-phone";
import { demoAttachment } from "./demo-mail";
import { acceptMoneySession, forgetMoney, phoneManager, type Subject } from "./money";
import { registerSearch } from "./money-search";
import { installedBin, serviceControl } from "../cli/service";

/**
 * `phoneUpdate`: the iPhone app's update files embedded in the binary (scripts/embed.ts); without them, the ones
 * scripts/phone-update.ts wrote to dist/phone-update, if any.
 */
export type AppOptions = { demo: boolean; assets?: Record<string, string>; phoneUpdate?: Record<string, string> };

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json",
};

/** Sign-ins under way, by state: when each started, and where to land after (the calendar, for one asked from there). */
const pendingOAuth = new Map<string, { at: number; returnTo: string }>();

/** An endpoint URL from Settings, checked; "" clears it, back to the Claude Code login. */
function endpointUrl(v: unknown): string | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const u = URL.parse(v.trim());
  if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) throw fail(400, "The endpoint URL must start with http:// or https://");
  return u.href.replace(/\/$/, "");
}

/** A reasoning effort from Settings, checked; "" is Default, which sends none. */
function effortLevel(v: unknown): Effort | undefined {
  if (v === "" || v === null) return undefined;
  if (!EFFORTS.includes(v as Effort)) throw fail(400, `Reasoning effort must be one of ${EFFORTS.join(", ")}, or "" for the default`);
  return v as Effort;
}

/** A mistake in the request: its status and a message the UI can show as is. Anything else that throws is a fault, a 500. */
const fail = (status: 400 | 403 | 404, error: string) => new HTTPException(status, { message: error });

async function body<T>(c: Context): Promise<Partial<T>> {
  const v = await c.req.json().catch(() => {
    throw fail(400, "Expected a JSON body");
  });
  if (!v || typeof v !== "object" || Array.isArray(v)) throw fail(400, "Expected a JSON object");
  return v;
}

const needAccount = (id: unknown) => {
  const a = typeof id === "string" ? db.getAccount(id) : null;
  if (!a) throw fail(404, "No such account");
  return a;
};
const needThread = (accountId: unknown, threadId: unknown) => {
  if (typeof accountId !== "string" || typeof threadId !== "string" || !db.hasThread(accountId, threadId)) throw fail(404, "No such conversation");
};

/** What an iPhone app update key opens: the update's manifest and its files, nothing else. */
const PHONE_UPDATE_PATH = /^\/api\/app\/(update|assets\/[^/]+)$/;

export function createApp(opts: AppOptions) {
  const app = new Hono();

  // ---------- auth ----------
  // a paired phone's device id, per request
  const devices = new WeakMap<Request, string>();
  /**
   * A device token (Authorization: Bearer, or ?token= on the event stream) decides by itself. Otherwise the
   * password session when there is a password, and with none, only this machine gets in, and only by a name
   * Tern goes by: a page elsewhere re-pointed at this machine (DNS rebinding) has neither a token nor the
   * SameSite=Strict cookie, so this is the one way in it could borrow.
   */
  const access = async (c: Context): Promise<"ok" | "sign-in" | "wrong-host"> => {
    // the iPhone app's updates, fetched by expo-updates with the key it keeps (devices.ts, deviceForUpdateKey)
    const updateKey = c.req.header("tern-update-key");
    if (updateKey !== undefined && PHONE_UPDATE_PATH.test(c.req.path)) return deviceForUpdateKey(updateKey) ? "ok" : "sign-in";
    const bearer = c.req.header("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? (c.req.path === "/api/events" ? c.req.query("token") : undefined);
    if (bearer !== undefined) {
      const d = deviceFor(bearer);
      if (d) devices.set(c.req.raw, d.id);
      return d ? "ok" : "sign-in";
    }
    const cfg = loadConfig();
    if (cfg.passwordHash) return signedIn(c, cfg) ? "ok" : "sign-in";
    if (!isLocal(c.req.raw, c.env)) return "sign-in";
    return (await knownHost(c.req.raw, cfg)) ? "ok" : "wrong-host";
  };
  /** A password session: its cookie is SameSite=Strict and this name's own, so no page elsewhere can send it. */
  const signedIn = (c: Context, cfg = loadConfig()) => {
    const sid = cfg.passwordHash ? verify(getCookie(c, "tern_session")) : null;
    return !!sid && db.hasSession(sid);
  };
  /**
   * Said to a browser on this computer that opened Tern by a name it doesn't go by, with no password to sign in with.
   * It names no address of Tern's: a rebinding page reads it too.
   */
  const WRONG_HOST = "Tern answers at this address only with a password. Open it on the computer it runs on with `tern open`, or set a password with `tern password` and sign in.";

  const privateApi = (path: string) => path === "/api/search" || path === "/api/money" || path.startsWith("/api/money/");
  app.use("/api/*", async (c, next) => {
    if (privateApi(c.req.path) || c.req.path.startsWith("/api/devices") || c.req.path === "/api/pair") c.header("Cache-Control", "private, no-store");
    if (c.req.method !== "GET" && c.req.header("x-tern") !== "1") return c.json({ error: "Missing X-Tern header" }, 403);
    if (c.req.path === "/api/login" || c.req.path === "/api/session") return next();
    if (c.req.path === "/api/pair") {
      // a phone trading the code: at a name Tern goes by, or the one a signed-in browser showed this code at
      if (pairingHost(c.req.raw) || (await knownHost(c.req.raw, loadConfig()))) return next();
      return c.json({ error: "This phone reached Tern at an address it doesn't know. Scan the QR code in Tern's Settings › Phone again." }, 403);
    }
    const a = await access(c);
    if (a === "wrong-host") return c.json({ error: WRONG_HOST }, 403);
    if (a === "sign-in") return c.json({ error: "Sign in first" }, 401);
    return next();
  });

  const browser = (c: Context) => {
    const value = verify(getCookie(c, "tern_money"));
    return value?.startsWith("browser:") ? value as Subject : null;
  };
  registerSearch(app, opts.demo, (c) => {
    const device = devices.get(c.req.raw);
    if (device) return db.listDevices().some(item => item.id === device) ? `device:${device}` : null;
    if (c.req.header("authorization") !== undefined) return null;
    if (loadConfig().passwordHash) {
      const sid = verify(getCookie(c, "tern_session"));
      return sid && db.hasSession(sid) && acceptMoneySession(sid, moneyOrigin(c.req.raw), c.req.path === "/api/money/status") ? `session:${sid}` : null;
    }
    if (!isLocal(c.req.raw, c.env)) return null;
    const existing = browser(c);
    if (existing || c.req.path !== "/api/money/status") return existing;
    const profile = `browser:${randomId(32)}` as const;
    setCookie(c, "tern_money", sign(profile), { httpOnly: true, sameSite: "Strict", path: "/api", maxAge: 30 * 86400 });
    return profile;
  });

  const clearLogin = (c: Context) => {
    const profile = browser(c);
    if (profile) {
      forgetMoney(profile);
      deleteCookie(c, "tern_money", { path: "/api" });
    }
    const sid = verify(getCookie(c, "tern_session"));
    if (sid) {
      db.deleteSession(sid);
      forgetMoney(`session:${sid}`);
    }
  };

  app.get("/api/session", async (c) => c.json({ authed: (await access(c)) === "ok", passwordRequired: !!loadConfig().passwordHash, demo: opts.demo }));

  app.post("/api/login", async (c) => {
    const { password } = await body<{ password: string }>(c);
    const cfg = loadConfig();
    const hash = cfg.passwordHash;
    if (!hash) return c.json({ error: "Tern has no password. Pair from Settings › Phone, or set one with `tern password`." }, 401);
    if (!(await Bun.password.verify(typeof password === "string" ? password : "", hash))) {
      await Bun.sleep(400);
      return c.json({ error: "Wrong password" }, 401);
    }
    const personal = opts.demo ? null : await personalLoginOrigin(c.req.raw, c.env, cfg);
    const current = loadConfig();
    if (hash !== current.passwordHash || cfg.personal !== current.personal) return c.json({ error: "Sign in again" }, 401);
    clearLogin(c);
    const sid = randomId();
    db.createSession(sid, personal);
    const secure = c.req.url.startsWith("https") || c.req.header("x-forwarded-proto") === "https";
    setCookie(c, "tern_session", sign(sid), { httpOnly: true, sameSite: "Strict", path: "/", maxAge: 30 * 86400, secure });
    return c.json({ ok: true });
  });

  app.post("/api/logout", (c) => {
    const device = devices.get(c.req.raw);
    if (device) {
      forgetMoney(`device:${device}`);
      return c.json({ ok: true });
    }
    clearLogin(c);
    deleteCookie(c, "tern_session", { path: "/" });
    return c.json({ ok: true });
  });

  // ---------- phones ----------
  // see devices.ts: the QR in Settings › Phone carries the URLs and a one-time code, which a phone trades for a token
  // a phone reads and sends mail; pairing, unpairing and the server's settings stay with this computer or a password session
  const notPhone = async (c: Context, next: () => Promise<void>) => {
    if (devices.has(c.req.raw)) throw fail(403, "Do that on the computer running Tern.");
    return next();
  };
  app.use("/api/devices/*", notPhone);
  const manageMoney = async (c: Context) => {
    const cfg = loadConfig();
    if (opts.demo || c.req.header("authorization") !== undefined || !await moneyTransport(c.req.raw, c.env, cfg)) return null;
    const session = cfg.passwordHash ? verify(getCookie(c, "tern_session")) : null;
    if (cfg.passwordHash && !session) return null;
    if (session && !acceptMoneySession(session, moneyOrigin(c.req.raw), true)) return null;
    const personal = cfg.personal === true && !!session;
    return phoneManager(!personal && !forwarded(c.req.raw) && isLocal(c.req.raw, c.env), session, personal);
  };
  app.post("/api/pair", async (c) => {
    const { code, name } = await body<{ code: string; name: string }>(c);
    try {
      const protectedRoute = await moneyPairingRoute(c.req.raw, c.env, loadConfig());
      return c.json(pair(code, name, clientAddress(c.req.raw, c.env), Date.now(), protectedRoute));
    } catch (e) {
      if (e instanceof PairError) return c.json({ error: e.message }, e.status);
      throw e;
    }
  });
  app.get("/api/devices", async (c) => {
    const manager = await manageMoney(c);
    return c.json({ canAllowMoney: !!manager, personal: loadConfig().personal === true, devices: db.listDevices().map((d) => {
      const role = manager?.role(d.id);
      return { id: d.id, name: d.name, createdAt: d.created_at, lastSeen: d.last_seen,
        ...(manager && { money: !!role, moneySettings: role === "owner" }) };
    }) });
  });
  app.post("/api/devices/:id/money", async (c) => {
    const includeSettings = !!c.req.raw.body && (await body<{ includeSettings: boolean }>(c)).includeSettings === true;
    const manager = await manageMoney(c);
    if (!manager) throw fail(403, "Allow Money from the owner’s browser or the computer running Tern.");
    const id = c.req.param("id");
    if (!db.listDevices().some(device => device.id === id)) throw fail(404, "No such device");
    if (!manager.allow(id, includeSettings)) throw fail(403, "Couldn’t allow Money. Reopen Settings and try again.");
    return c.json({ ok: true });
  });
  app.post("/api/devices/pair", async (c) => {
    const cfg = loadConfig();
    // a password session is signed in at whatever name it opened Tern by (tailscale serve, a LAN or short MagicDNS name):
    // the QR offers it too, and the phone may pair there. It goes last: the phone keeps the first address that answers,
    // and a LAN name stops answering once the phone leaves home, so the public URL and Tailscale addresses come first.
    // Behind tailscale serve Tern knows none of those, so there it's the only one.
    // Without a password, access let only this machine in, and only at a name Tern goes by.
    const session = signedIn(c, cfg);
    if (!session && !(await knownHost(c.req.raw, cfg))) throw fail(403, WRONG_HOST);
    const via = session ? browserOrigin(c.req.raw) : null;
    const available = [...new Set([...(await reachableUrls(cfg)), ...(via ? [via] : [])])];
    const offer = c.req.raw.body ? await body<{ money: boolean; includeSettings: boolean }>(c) : null;
    const includeMoney = offer?.money === true;
    const includeSettings = offer?.includeSettings === true;
    const manager = includeMoney ? await manageMoney(c) : null;
    if (includeSettings && !manager?.personal) throw fail(403, "Pair your personal phone from a trusted Tern sign-in.");
    if (includeMoney && !manager) throw fail(403, "Pair with Money from the owner’s browser or the computer running Tern.");
    const urls = manager ? available.filter(moneyPairingUrl) : available;
    if (manager && !urls.length) throw fail(400, "Use Tailscale or HTTPS for Money, or pair for Mail and Calendar only.");
    const { code, expires } = newCode(Date.now(), via && hostOf(via), manager ? id => manager.allow(id, includeSettings) : undefined);
    return c.json({ code, expiresAt: expires, ttl: CODE_TTL, urls, link: pairingLink(urls, code), money: !!manager, includeSettings });
  });
  app.delete("/api/devices/:id", (c) => {
    if (!revoke(c.req.param("id"))) throw fail(404, "No such device");
    forgetMoney(`device:${c.req.param("id")}`);
    return c.json({ ok: true });
  });

  // ---------- accounts ----------
  const publicAccount = (a: db.Account) => {
    const cal = calendarAccount(a.id);
    return {
      id: a.id, email: a.email, name: a.name, color: a.color, status: a.status, error: a.error, connected: !!a.token || opts.demo,
      signature: a.signature ?? "",
      // the calendar's own state: an account that hasn't granted it, or can't sync it, still has its mail
      calendar: { granted: calendarGranted(a.scopes), status: cal.status, error: cal.error },
    };
  };

  app.get("/api/accounts", (c) => c.json({ accounts: db.listAccounts().map(publicAccount), counts: db.counts(), labels: db.userLabels() }));

  // `account`: ask an account already here for what it hasn't granted yet (the calendar), and come back to the calendar
  app.post("/api/accounts/connect", async (c) => {
    if (opts.demo) return c.json({ error: "Connecting accounts is off in the demo" }, 400);
    const { account } = (await c.req.json().catch(() => ({}))) as { account?: unknown };
    const acc = typeof account === "string" ? needAccount(account) : null;
    const state = randomId();
    pendingOAuth.set(state, { at: Date.now(), returnTo: acc ? "/calendar" : "/" });
    return c.json({ url: authUrl(state, acc?.email), redirectUri: redirectUri() });
  });

  async function completeOAuth(code: string | null, state: string | null) {
    const started = state ? pendingOAuth.get(state) : undefined;
    if (!code || !state || !started || Date.now() - started.at > 15 * 60_000) throw fail(400, "This sign-in link expired. Start again.");
    pendingOAuth.delete(state);
    const { email, name, token, scopes } = await exchangeCode(code);
    const acc = db.upsertAccount({ id: randomId(8), email, name, token });
    db.updateAccount(acc.id, { scopes });
    if (calendarGranted(scopes)) setCalendarAccount(acc.id, { status: "idle", error: null });
    events.emit({ type: "account", accountId: acc.id });
    void syncAccount(acc.id);
    void syncCalendar(acc.id, { force: true });
    return { ...acc, returnTo: started.returnTo, calendar: calendarGranted(scopes) };
  }

  app.get("/oauth/callback", async (c) => {
    try {
      if ((await access(c)) !== "ok") return c.redirect("/?error=" + encodeURIComponent("Sign in to Tern, then connect again."));
      const acc = await completeOAuth(c.req.query("code") ?? null, c.req.query("state") ?? null);
      return c.redirect(`${acc.returnTo}?connected=${encodeURIComponent(acc.email)}${acc.calendar ? "&calendar=1" : ""}`);
    } catch (e) {
      return c.redirect(`/?error=${encodeURIComponent((e as Error).message)}`);
    }
  });

  // for setups where Google can't redirect back to Tern (remote server, no https): paste the URL
  app.post("/api/accounts/complete", async (c) => {
    const { url } = await body<{ url: string }>(c);
    const u = URL.parse(typeof url === "string" ? url.trim() : "");
    if (!u) throw fail(400, "That isn't a sign-in URL. Copy the whole address from the browser's address bar.");
    const acc = await completeOAuth(u.searchParams.get("code"), u.searchParams.get("state"));
    return c.json({ account: publicAccount(acc) });
  });

  app.patch("/api/accounts/:id", async (c) => {
    needAccount(c.req.param("id"));
    const patch = await body<{ name: string; color: string; signature: string }>(c);
    if (typeof patch.signature === "string" && patch.signature.length > 10_000) throw fail(400, "That signature is too long");
    db.updateAccount(c.req.param("id"), {
      ...(typeof patch.name === "string" && { name: patch.name }),
      ...(typeof patch.color === "string" && patch.color && { color: patch.color }),
      ...(typeof patch.signature === "string" && { signature: patch.signature.replace(/\s+$/, "") }),
    });
    events.emit({ type: "account", accountId: c.req.param("id") });
    return c.json({ ok: true });
  });

  app.delete("/api/accounts/:id", (c) => {
    needAccount(c.req.param("id"));
    db.deleteAccount(c.req.param("id"));
    events.emit({ type: "account", accountId: c.req.param("id") });
    return c.json({ ok: true });
  });

  app.post("/api/accounts/:id/sync", (c) => {
    needAccount(c.req.param("id"));
    if (!opts.demo) void syncAccount(c.req.param("id"));
    return c.json({ ok: true });
  });

  // a tab came back into view: check for new mail now rather than at the next tick
  app.post("/api/sync", (c) => {
    if (!opts.demo) {
      syncSoon();
      calendarSoon();
    }
    return c.json({ ok: true });
  });

  // ---------- threads ----------
  app.get("/api/threads", (c) => {
    const q = c.req.query();
    const limit = Math.min(Number(q.limit ?? 60), 200);
    if (!Number.isInteger(limit) || limit < 1) throw fail(400, "limit must be a whole number above 0");
    if (q.cursor && !db.parseCursor(q.cursor)) throw fail(400, "Bad paging cursor. Load the list again from the top.");
    const threads = db.queryThreads({ view: q.view ?? "inbox", account: q.account || undefined, q: q.q || undefined, unread: q.unread === "1", cursor: q.cursor || undefined, limit });
    return c.json({ threads, next: threads.length === limit ? db.threadCursor(threads.at(-1)!) : null });
  });

  app.get("/api/threads/:account/:thread", (c) => {
    const t = db.getThread(c.req.param("account"), c.req.param("thread"));
    return t ? c.json(t) : c.json({ error: "Not found" }, 404);
  });

  app.post("/api/threads/:account/:thread/:action", async (c) => {
    const action = c.req.param("action") as Action;
    if (!ACTIONS.includes(action)) throw fail(400, "Unknown action");
    needThread(c.req.param("account"), c.req.param("thread"));
    await applyAction(c.req.param("account"), c.req.param("thread"), action, opts.demo, c.req.query("undo") === "1");
    return c.json({ ok: true });
  });

  // ---------- triage stats ----------
  app.get("/api/stats", (c) => c.json(stats(c.req.query("account") || null)));

  app.get("/api/attachments/:account/:message/:id", async (c) => {
    if (opts.demo) {
      const file = demoAttachment(c.req.query("name") ?? "attachment", c.req.query("type") ?? "", c.req.param("id"));
      return file ? new Response(file.body, { headers: { "content-type": file.type, ...(file.length ? { "content-length": String(file.length) } : {}) } }) : c.json({ error: "Attachments aren't available in the demo" }, 404);
    }
    const { data } = await gmail.attachment(c.req.param("account"), c.req.param("message"), c.req.param("id"));
    const name = c.req.query("name") ?? "attachment";
    return new Response(Buffer.from(data, "base64url"), {
      headers: {
        "content-type": c.req.query("type") ?? "application/octet-stream",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        "x-content-type-options": "nosniff",
      },
    });
  });

  app.post("/api/send", async (c) => {
    const { draft, ...input } = await body<SendInput & { draft?: unknown }>(c);
    needAccount(input.accountId);
    return c.json(await send(input as SendInput, opts.demo, draft));
  });
  // Undo: a send held for it is taken back; one that has gone to Gmail can't be
  app.delete("/api/send/:id", (c) => (cancelSend(c.req.param("id")) ? c.json({ ok: true }) : c.json({ error: "It's already sent." }, 409)));
  // held sends and how the last ones went, for a page that wasn't listening (reloaded, or Tern restarted)
  app.get("/api/outbox", (c) =>
    c.json({
      sends: db.listOutbox().map((r) => ({
        id: r.id, accountId: r.accountId, status: r.status, error: r.error, threadId: r.threadId, sendAt: r.sendAt,
        draft: r.status === "held" || r.status === "failed" ? JSON.parse(r.draft ?? "null") : null,
      })),
    }),
  );
  // a failed send whose draft was opened again, or dismissed: it's dealt with
  app.delete("/api/outbox/:id", (c) => {
    const r = db.getOutbox(c.req.param("id"));
    if (r?.status === "held" || r?.status === "sending") return c.json({ error: "It's still being sent" }, 409);
    db.dropSend(c.req.param("id"));
    return c.json({ ok: true });
  });

  // drafts, by the composer's id: kept here as they're saved, then copied to Gmail's drafts (?now=1: without waiting its turn)
  app.put("/api/drafts/:id", async (c) => {
    const { draft, ...input } = await body<SendInput & { draft?: unknown }>(c);
    needAccount(input.accountId);
    if (!saveDraft(c.req.param("id"), input as SendInput, draft ?? {}, opts.demo, c.req.query("now") === "1")) return c.json({ error: "This draft has been sent or discarded" }, 409);
    return c.json({ ok: true });
  });
  app.get("/api/drafts/:id", (c) => {
    const d = getSavedDraft(c.req.param("id"));
    if (!d) throw fail(404, "This draft isn't kept any more");
    return c.json(d);
  });
  app.delete("/api/drafts/:id", async (c) => c.json({ ok: await closeDraftFor(c.req.param("id"), opts.demo) }));
  // a draft in Drafts, from Gmail or Tern, by its message or the newest in a thread: to carry on writing, or delete
  const draftMessage = async (c: Context) => {
    const { accountId, messageId, threadId } = await body<{ accountId: string; messageId?: string; threadId?: string }>(c);
    needAccount(accountId);
    if (typeof messageId === "string") return { accountId: accountId!, messageId };
    if (typeof threadId === "string") return { accountId: accountId!, messageId: draftIn(accountId!, threadId) };
    throw fail(400, "Which draft?");
  };
  app.post("/api/drafts/open", async (c) => {
    const { accountId, messageId } = await draftMessage(c);
    return c.json({ draft: await openDraft(accountId, messageId, opts.demo) });
  });
  app.post("/api/drafts/discard", async (c) => {
    const { accountId, messageId } = await draftMessage(c);
    return c.json(await discardMessage(accountId, messageId, opts.demo));
  });

  // a file for a message you're writing: the body is the file, ?name= its name, Content-Type its type
  app.post("/api/uploads", async (c) => {
    const name = (c.req.query("name") ?? "").trim().replace(/[\\/\r\n]/g, "_").slice(0, 200) || "attachment";
    const data = new Uint8Array(await c.req.arrayBuffer());
    if (!data.length) throw fail(400, `${name} is empty`);
    if (data.length > MAX_ATTACHMENTS) throw fail(400, `${name} is over 25 MB, more than Gmail takes`);
    const type = (c.req.header("content-type") ?? "").split(";")[0].trim();
    const u = { id: randomId(12), filename: name, mimeType: /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : "application/octet-stream", size: data.length };
    db.saveUpload({ ...u, data });
    return c.json(u);
  });

  // the people in your mail, best first, for the composer's To, Cc and Bcc
  app.get("/api/contacts", (c) => c.json({ contacts: db.contacts() }));

  // ---------- AI ----------
  app.get("/api/ai/status", (c) => c.json(aiStatus()));
  app.post("/api/ai/summarize", async (c) => {
    const { accountId, threadId } = await body<{ accountId: string; threadId: string }>(c);
    needThread(accountId, threadId);
    return c.json(await summarizeThread(accountId!, threadId!));
  });
  app.post("/api/ai/draft", async (c) => {
    const { accountId, threadId, instruction } = await body<{ accountId: string; threadId: string; instruction: string }>(c);
    needThread(accountId, threadId);
    return c.json(await draftReply(accountId!, threadId!, typeof instruction === "string" ? instruction : ""));
  });
  app.post("/api/ai/classify", (c) => {
    if (!loadConfig().ai.enabled) return c.json({ error: "AI is turned off in Settings.", code: "off" }, 409);
    void classifyPending();
    return c.json({ ok: true });
  });

  // ---------- calendar ----------
  const needCalendar = (accountId: string, id: string) => {
    const cal = getCalendar(accountId, id);
    if (!cal) throw fail(404, "No such calendar");
    return cal;
  };
  const RESPONSES: Response[] = ["accepted", "tentative", "declined"];
  const response = (v: unknown) => {
    if (!RESPONSES.includes(v as Response)) throw fail(400, `Answer with one of ${RESPONSES.join(", ")}`);
    return v as Response;
  };
  // a note sent with an answer: a few lines for the organizer, as Google Calendar takes them
  const note = (v: unknown) => {
    if (v === undefined || v === null) return undefined;
    if (typeof v !== "string") throw fail(400, "A note is text");
    if (v.length > 2_000) throw fail(400, "That note is too long");
    return v;
  };

  app.get("/api/calendars", (c) => c.json({ calendars: listCalendars().map((cal) => ({ ...cal, writable: writable(cal) })) }));

  app.patch("/api/calendars/:account/:id", async (c) => {
    needCalendar(c.req.param("account"), c.req.param("id"));
    const { shown } = await body<{ shown: boolean }>(c);
    if (typeof shown !== "boolean") throw fail(400, "shown must be true or false");
    setCalendarShown(c.req.param("account"), c.req.param("id"), shown);
    return c.json({ ok: true });
  });

  // the calendar is open: look for changes now rather than at the next minute's sync
  app.post("/api/calendars/sync", (c) => {
    if (!opts.demo) calendarSoon();
    return c.json({ ok: true });
  });

  app.get("/api/calendar/events", (c) => {
    const from = Number(c.req.query("from")), to = Number(c.req.query("to"));
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) throw fail(400, "from and to must be times in ms, from before to");
    if (to - from > 400 * 86400_000) throw fail(400, "Ask for at most 400 days of events at once");
    return c.json({ events: eventsBetween(from, to, { account: c.req.query("account") || undefined }) });
  });

  app.post("/api/calendar/events", async (c) => {
    const e = await body<Parameters<typeof createEvent>[0]>(c);
    needAccount(e.accountId);
    if (typeof e.calendarId !== "string") throw fail(400, "Pick a calendar");
    needCalendar(e.accountId!, e.calendarId);
    const made = await createEvent({ ...e, summary: typeof e.summary === "string" ? e.summary : "", start: Number(e.start), end: Number(e.end) } as Parameters<typeof createEvent>[0], opts.demo).catch((x) => {
      throw googleRefused(x, "add");
    });
    return c.json({ event: made });
  });

  const scope = (v: unknown): Scope => {
    if (v === undefined || v === null || v === "") return "one";
    if (v !== "one" && v !== "following") throw fail(400, "scope is one or following");
    return v;
  };

  // change an event you can write to: only what differs reaches Google, which tells the guests
  app.patch("/api/calendar/events/:account/:calendar/:id", async (c) => {
    const { account, calendar, id } = c.req.param();
    const b = await body<EventEdit & { scope?: Scope }>(c);
    const { scope: s, ...edit } = b ?? {};
    const saved = await editEvent(account, calendar, id, edit, scope(s), opts.demo).catch((x) => {
      throw googleRefused(x, "change");
    });
    return c.json({ event: saved });
  });

  app.delete("/api/calendar/events/:account/:calendar/:id", async (c) => {
    const { account, calendar, id } = c.req.param();
    await deleteEvent(account, calendar, id, scope(c.req.query("scope")), opts.demo).catch((x) => {
      throw googleRefused(x, "delete");
    });
    return c.json({ ok: true });
  });

  app.post("/api/calendar/events/:account/:calendar/:id/respond", async (c) => {
    const { account, calendar, id } = c.req.param();
    if (!getEvent(account, calendar, id)) throw fail(404, "No such event");
    const b = await body<{ response: string; note?: unknown }>(c);
    await respond(account, calendar, id, response(b.response), opts.demo, note(b.note));
    return c.json({ ok: true });
  });

  app.get("/api/invites/:account/:thread", async (c) => {
    needThread(c.req.param("account"), c.req.param("thread"));
    return c.json({ invites: await threadInvites(c.req.param("account"), c.req.param("thread"), opts.demo) });
  });

  app.post("/api/invites/:account/:thread/:message/respond", async (c) => {
    const { account, thread, message } = c.req.param();
    needThread(account, thread);
    const b = await body<{ response: string; note?: unknown }>(c);
    await respondToInvite(account, message, thread, response(b.response), opts.demo, note(b.note));
    return c.json({ ok: true });
  });

  // ---------- settings ----------
  app.get("/api/settings", (c) => {
    const cfg = loadConfig();
    return c.json({
      google: { configured: !!cfg.google?.clientId, clientId: cfg.google?.clientId ?? "" },
      redirectUri: redirectUri(),
      // the key stays on the server: the browser only learns whether one is set
      ai: { ...cfg.ai, apiKey: undefined, apiKeySet: !!cfg.ai.apiKey },
      sync: cfg.sync,
    });
  });

  app.put("/api/settings", notPhone, async (c) => {
    const patch = await body<{ google: { clientId: string; clientSecret: string }; ai: Partial<Config["ai"]> & { apiKeySet?: unknown } }>(c);
    const cfg = loadConfig();
    if (patch.google?.clientId) cfg.google = { clientId: patch.google.clientId.trim(), clientSecret: patch.google.clientSecret?.trim() || cfg.google?.clientSecret || "" };
    if (patch.ai) {
      const { baseUrl, apiKey, keyHeader, classifyEffort, writeEffort, apiKeySet: _, ...rest } = patch.ai;
      cfg.ai = { ...cfg.ai, ...rest };
      if (classifyEffort !== undefined) cfg.ai.classifyEffort = effortLevel(classifyEffort);
      if (writeEffort !== undefined) cfg.ai.writeEffort = effortLevel(writeEffort);
      if (baseUrl !== undefined) cfg.ai.baseUrl = endpointUrl(baseUrl);
      // the key arrives in the clear and is sealed before it touches the disk; "" removes it
      if (apiKey !== undefined) cfg.ai.apiKey = typeof apiKey === "string" && apiKey.trim() ? seal(apiKey.trim()) : undefined;
      if (keyHeader !== undefined) {
        if (keyHeader !== "x-api-key" && keyHeader !== "bearer") throw fail(400, "Send the key as x-api-key or bearer");
        cfg.ai.keyHeader = keyHeader;
      }
    }
    saveConfig(cfg);
    return c.json({ ok: true });
  });

  // ---------- updating Tern itself ----------
  app.get("/api/update", (c) => c.json(opts.demo ? demoUpdateStatus() : updateStatus()));
  app.post("/api/update/check", async (c) => {
    if (!opts.demo) await checkForUpdate();
    return c.json(opts.demo ? demoUpdateStatus() : updateStatus());
  });
  // only ever on the person's click: nothing installs by itself
  app.post("/api/update", notPhone, async (c) => {
    if (opts.demo) throw new UpdateError("Updating is off in the demo.");
    const r = await installUpdate(serviceControl, installedBin());
    return c.json({ ...r, status: updateStatus() });
  });

  // ---------- the iPhone app's own updates (updates-phone.ts) ----------
  // checked once, on first ask: a signature or a file that doesn't match means no update, never a broken one
  let phoneUpdate: Promise<PhoneUpdate | null> | null = null;
  const currentPhoneUpdate = () =>
    (phoneUpdate ??= loadUpdate(opts.phoneUpdate ?? filesIn(DEV_DIR)).then(({ update, problem }) => {
      if (problem) console.error(`[phone-update] not offering the iPhone app's update: ${problem}`);
      return update;
    }));
  app.get("/api/app", async (c) => c.json(appInfo(await currentPhoneUpdate())));
  app.get("/api/app/update", async (c) => manifestResponse(await currentPhoneUpdate(), c.req.raw));
  app.get("/api/app/assets/:key", async (c) => assetResponse(await currentPhoneUpdate(), c.req.param("key")));

  // ---------- live updates ----------
  app.get("/api/events", (c) =>
    streamSSE(c, async (stream) => {
      const off = events.on((e) => void stream.writeSSE({ data: JSON.stringify(e) }));
      // a first write flushes the response, so the browser sees the (re)connection right away
      void stream.writeSSE({ event: "ping", data: "" });
      // a tab that just (re)connected may have missed mail: look for it now
      if (!opts.demo) syncSoon();
      const ping = setInterval(() => void stream.writeSSE({ event: "ping", data: "" }), 25_000);
      const device = devices.get(c.req.raw);
      // a revoked phone's stream ends with it
      await new Promise<void>((end) => {
        const unwatch = device ? whenRevoked(device, end) : () => {};
        stream.onAbort(() => {
          unwatch();
          end();
        });
      });
      off();
      clearInterval(ping);
    }),
  );

  app.onError((err, c) => {
    if (privateApi(c.req.path)) return c.json({ error: "Unavailable" }, 503);
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    if (err instanceof AiError) return c.json({ error: err.message, code: err.code }, err.httpStatus);
    if (err instanceof SendError) return c.json({ error: err.message }, 400);
    if (err instanceof UpdateError) return c.json({ error: err.message }, 409);
    if (err instanceof CalendarError) return c.json({ error: err.message }, err.status);
    console.error(`[api] ${c.req.method} ${c.req.path}:`, err.message);
    return c.json({ error: err.message }, 500);
  });

  // ---------- web app ----------
  const diskRoot = resolve(import.meta.dir, "../../dist/web");
  app.get("*", async (c) => {
    const path = c.req.path === "/" ? "/index.html" : c.req.path;
    const embedded = opts.assets?.[path] ?? opts.assets?.["/index.html"];
    let file = embedded ? Bun.file(embedded) : null;
    if (!file) {
      const p = join(diskRoot, path);
      file = Bun.file(p.startsWith(diskRoot) && existsSync(p) ? p : join(diskRoot, "index.html"));
    }
    if (!(await file.exists())) return c.text("Web UI not built. Run `bun run build:web`.", 500);
    const served = opts.assets?.[path] || existsSync(join(diskRoot, path)) ? path : "/index.html";
    return new Response(file, {
      headers: {
        "content-type": MIME[extname(served)] ?? "application/octet-stream",
        ...(served === "/index.html" && { "content-security-policy": "frame-ancestors 'self'" }),
        "cache-control": served.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      },
    });
  });

  return app;
}

/**
 * Isolated months-seeded synthetic fixture and loopback nonlocal-RTT proxy for Tern iPhone benchmarks.
 *
 * ALWAYS run via `scripts/run-mobile-perf-fixture.sh` (which creates a fresh private mktemp directory,
 * marks it with `.tern-perf-fixture`, and sets HOME, TERN_HOME, FLORIN_HOME, XDG_CONFIG_HOME,
 * XDG_DATA_HOME BEFORE process startup). Never imports server/money modules at top level, enforces
 * fail-closed loopback-only outbound fetch, and prints no tokens, pair codes, or pair links.
 */
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const MARKER_FILE = ".tern-perf-fixture";
const MARKER_CONTENT = "tern-perf-fixture-v1";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function assertInside(baseReal: string, candidate: string, name: string) {
  const target = existsSync(candidate) ? realpathSync(candidate) : resolve(candidate);
  const rel = relative(baseReal, target);
  if (!rel || rel.startsWith("..") || rel.includes("/../") || target === baseReal) {
    throw new Error(`Refusing to run: ${name} (${target}) must be a subdirectory inside ${baseReal}.`);
  }
}

function assertIsolated(): string {
  if (process.env.TERN_PERF_ISOLATED !== "1") {
    throw new Error("Refusing to run without TERN_PERF_ISOLATED=1 (use scripts/run-mobile-perf-fixture.sh).");
  }
  const baseRaw = process.env.TERN_PERF_DIR;
  if (!baseRaw || !existsSync(baseRaw)) {
    throw new Error("Refusing to run: TERN_PERF_DIR must point to a fresh marked temporary directory.");
  }
  const baseReal = realpathSync(baseRaw);
  const markerPath = join(baseReal, MARKER_FILE);
  if (!existsSync(markerPath) || readFileSync(markerPath, "utf8").trim() !== MARKER_CONTENT) {
    throw new Error(`Refusing to run: ${baseReal} is missing ${MARKER_FILE} marker (will not write to unmarked tree).`);
  }

  const required = ["HOME", "TERN_HOME", "FLORIN_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"] as const;
  for (const key of required) {
    const val = process.env[key];
    if (!val) throw new Error(`Refusing to run: ${key} must be set before startup.`);
    assertInside(baseReal, val, key);
  }
  return baseReal;
}

const isolatedBaseDir = assertIsolated();

// Fail-closed loopback-only guard on globalThis.fetch installed BEFORE any server/money imports.
const blockedExternalHosts: Record<string, number> = {};
let blockedExternalReqs = 0;

function isLoopbackUrl(raw: string): { ok: boolean; host: string } {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, host: `${u.protocol}//${u.host}` };
    const host = u.hostname.toLowerCase();
    return { ok: LOOPBACK_HOSTS.has(host), host };
  } catch {
    return { ok: false, host: "invalid-url" };
  }
}

const nativeFetch = globalThis.fetch;
const guardedFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const check = isLoopbackUrl(urlStr);
  if (!check.ok) {
    blockedExternalReqs++;
    blockedExternalHosts[check.host] = (blockedExternalHosts[check.host] ?? 0) + 1;
    console.error(`[perf-fixture] BLOCKED non-loopback outbound fetch to host=${check.host}`);
    throw new Error(`Blocked non-loopback outbound request in synthetic perf fixture (host=${check.host})`);
  }
  return nativeFetch(input, init);
}) as typeof fetch;
if ("preconnect" in nativeFetch) {
  (guardedFetch as unknown as { preconnect?: unknown }).preconnect = (
    nativeFetch as unknown as { preconnect?: unknown }
  ).preconnect;
}
globalThis.fetch = guardedFetch;

type Opts = {
  port: number;
  proxyPort: number;
  rttMs: number;
  jitterMs: number;
  mbps: number;
  mailThreads: number;
};

function parseArgs(argv: string[]): Opts {
  const get = (flag: string, fallback: number) => {
    const eq = argv.find((a) => a.startsWith(`${flag}=`));
    if (eq) return Number(eq.slice(flag.length + 1));
    const i = argv.indexOf(flag);
    return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : fallback;
  };
  return {
    port: get("--port", 17420),
    proxyPort: get("--proxy-port", 17421),
    rttMs: get("--rtt-ms", 60),
    jitterMs: get("--jitter-ms", 10),
    mbps: get("--mbps", 25),
    mailThreads: get("--mail-threads", 1200),
  };
}

function seededRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

async function seedAll(mailThreads: number) {
  const ternHome = process.env.TERN_HOME!;
  const florinHome = process.env.FLORIN_HOME!;
  if (!existsSync(ternHome) || !existsSync(florinHome)) {
    throw new Error("Refusing to run: TERN_HOME and FLORIN_HOME must already exist inside the marked temp directory.");
  }

  // Pre-create Money ownership record so acquireMoney works with FLORIN_HOME already pointing at TERN_HOME/money.
  const adoptionPath = join(ternHome, "money-adoption.json");
  if (!existsSync(adoptionPath)) {
    writeFileSync(adoptionPath, JSON.stringify({ phase: "new" }) + "\n", { mode: 0o600 });
  }

  const db = await import("../src/server/db");
  const { seedDemo } = await import("../src/server/demo");
  const { demoBulkMail, demoEdgeMail } = await import("../src/server/demo-mail");
  const calDb = await import("../src/server/calendar-db");
  const { fromGoogle } = await import("../src/server/calendar");
  const { acquireMoney } = await import("../src/server/money-adoption");
  const { startMoney } = await import("../src/server/money-engine");

  db.openDb();
  const alreadySeeded = db.listAccounts().length > 0;
  const now = Date.now();
  const H = 3600_000;
  const D = 24 * H;

  if (!alreadySeeded) {
    seedDemo();
    const accounts = db.listAccounts();
    const rand = seededRandom(20261220);

    // Add edge-case reading mails (long text log, 120-story HTML newsletter, dark-mode newsletter, RTL)
    const edges = demoEdgeMail(accounts, now);
    // Add bulk months-seeded mail (default 1200 threads across ~6+ months)
    const bulk = demoBulkMail(accounts, now, mailThreads);

    // Enrich ~15% of bulk threads with realistic HTML newsletters/receipts and some archived/sent threads
    for (let i = 0; i < bulk.length; i++) {
      const m = bulk[i];
      if (i % 7 === 0) {
        m.html =
          `<!doctype html><html><body style="margin:0;background:#f5f5f7;font-family:-apple-system,Helvetica,Arial,sans-serif">` +
          `<table role="presentation" width="100%" bgcolor="#f5f5f7" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:18px">` +
          `<table role="presentation" width="600" bgcolor="#ffffff" cellpadding="0" cellspacing="0" style="border-radius:10px"><tr><td style="padding:24px">` +
          `<h2 style="margin:0 0 12px;color:#111">${m.subject}</h2>` +
          `<p style="margin:0 0 12px;color:#333;line-height:1.5">${m.text}</p>` +
          `<p style="margin:0;color:#666;font-size:13px">Monthly digest item ${i}. <a href="https://example.com/item/${i}">Read more</a></p>` +
          `</td></tr></table></td></tr></table></body></html>`;
      }
      if (i % 5 === 0 && m.labels.includes("INBOX")) {
        // Archived thread (keeps searchable history across months without bloating Inbox artificially)
        m.labels = m.labels.filter((l) => l !== "INBOX" && l !== "UNREAD");
      }
    }
    db.upsertMessages([...edges, ...bulk]);

    // Seed 6+ months of Calendar events (-90 to +180 days) across Work and Personal
    const [personal, work] = accounts;
    const workEvents: Parameters<typeof fromGoogle>[2][] = [];
    const personalEvents: Parameters<typeof fromGoogle>[2][] = [];
    const workTitles = [
      "Architecture sync",
      "1:1 with Priya",
      "Search ranking review",
      "Sprint planning",
      "Incident postmortem",
      "Customer call",
      "Infra capacity check",
      "Design critique",
      "Weekly metrics",
      "Code review pairing",
      "Release readiness",
      "Team lunch",
    ];
    const personalTitles = [
      "Gym session",
      "Dentist checkup",
      "Dinner with friends",
      "Coffee with Jordan",
      "Piano lesson",
      "Physio appointment",
      "Weekend hike",
      "Grocery run",
    ];
    for (let dayOffset = -90; dayOffset <= 180; dayOffset++) {
      const base = now + dayOffset * D;
      const dt = new Date(base);
      const dow = dt.getUTCDay();
      const ymd = dt.toISOString().slice(0, 10);
      if (dow >= 1 && dow <= 5) {
        // 2-4 work meetings per weekday (including overlapping blocks on Tue/Thu to stress DayGrid layout)
        const count = dow === 2 || dow === 4 ? 4 : 2 + Math.floor(rand() * 2);
        for (let k = 0; k < count; k++) {
          const hour = 9 + k * 2 + (k === 2 && dow === 2 ? -1 : 0);
          const start = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), hour, (k % 2) * 30);
          const end = start + (k === 0 ? 45 : 60) * 60_000;
          const title = workTitles[(Math.abs(dayOffset) * 3 + k) % workTitles.length];
          workEvents.push({
            id: `perf-work-${ymd}-${k}`,
            status: "confirmed",
            iCalUID: `perf-work-${ymd}-${k}@google.com`,
            summary: title,
            location: k % 2 === 0 ? "Room 4.2" : "Google Meet",
            hangoutLink: "https://meet.google.com/prf-meet-ing",
            start: { dateTime: new Date(start).toISOString() },
            end: { dateTime: new Date(end).toISOString() },
            organizer: { email: work.email, displayName: work.name, self: true },
            attendees: [
              { email: work.email, displayName: work.name, self: true, responseStatus: "accepted" },
              { email: "priya@northwind.io", displayName: "Priya Natarajan", responseStatus: "accepted" },
              { email: "dana@northwind.io", displayName: "Dana Kim", responseStatus: k % 3 === 0 ? "tentative" : "accepted" },
            ],
          });
        }
      }
      if (dayOffset % 2 === 0) {
        const hour = dow === 0 || dow === 6 ? 11 : 18;
        const start = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), hour, 30);
        const end = start + 90 * 60_000;
        const title = personalTitles[Math.abs(dayOffset) % personalTitles.length];
        personalEvents.push({
          id: `perf-pers-${ymd}`,
          status: "confirmed",
          iCalUID: `perf-pers-${ymd}@google.com`,
          summary: title,
          location: "Amsterdam",
          start: { dateTime: new Date(start).toISOString() },
          end: { dateTime: new Date(end).toISOString() },
        });
      }
      if (dayOffset % 14 === 0) {
        const endDate = new Date(base + 3 * D).toISOString().slice(0, 10);
        personalEvents.push({
          id: `perf-allday-${ymd}`,
          status: "confirmed",
          iCalUID: `perf-allday-${ymd}@google.com`,
          summary: dayOffset % 28 === 0 ? "Conference trip" : "Family visiting",
          start: { date: ymd },
          end: { date: endDate },
        });
      }
    }
    calDb.applyEvents(
      work.id,
      work.email,
      workEvents.flatMap((g) => fromGoogle(work.id, work.email, g) ?? []),
      [],
    );
    calDb.applyEvents(
      personal.id,
      personal.email,
      personalEvents.flatMap((g) => fromGoogle(personal.id, personal.email, g) ?? []),
      [],
    );
  }

  // Start Money engine using real dist/money/money.html if built, else fallback minimal HTML
  const moneyHtmlPath = resolve(import.meta.dir, "../dist/money/money.html");
  const moneyHtml = existsSync(moneyHtmlPath)
    ? await Bun.file(moneyHtmlPath).text()
    : "<!doctype html><html><body><div id='root'>Money asset not built</div></body></html>";
  const lease = acquireMoney(true);
  process.env.FLORIN_HOME = lease.home;
  const closeMoney = startMoney(moneyHtml, lease.ready);

  // Seed 18 months of synthetic Money data + extra volume + tracked subscriptions
  const moneyData = await import("../money/src/server/data");
  const { seedDemo: seedMoneyDemo } = await import("../money/src/server/seed");
  if (moneyData.listAccounts().length === 0) {
    seedMoneyDemo();
    const accts = moneyData.listAccounts();
    const checking = accts.find((a) => a.type === "checking")!;
    const card = accts.find((a) => a.type === "credit")!;
    const cats = moneyData.listCategoryGroups().flatMap((g) => g.categories);
    const catId = (name: string) => cats.find((c) => c.name === name)?.id ?? null;
    const rand = seededRandom(990011);
    const todayStr = new Date().toISOString().slice(0, 10);
    const extraChecking: { date: string; amount: number; payee: string; categoryId: number | null; notes?: string }[] = [];
    const extraCard: { date: string; amount: number; payee: string; categoryId: number | null; notes?: string }[] = [];
    const merchants: [string, string, number, number][] = [
      ["Albert Heijn", "Groceries", 12, 85],
      ["Marqt", "Groceries", 18, 64],
      ["NS Reizen", "Transport", 6, 38],
      ["Café de Jaren", "Dining out", 9, 44],
      ["Bakers & Roasters", "Dining out", 14, 52],
      ["Coolblue", "Shopping", 25, 190],
      ["Dille & Kamille", "Shopping", 10, 48],
      ["Pathé Cinema", "Dining out", 13, 32],
    ];
    for (let i = 0; i < 800; i++) {
      const daysAgo = Math.floor(rand() * 540);
      const d = new Date(Date.now() - daysAgo * D).toISOString().slice(0, 10);
      if (d > todayStr) continue;
      const [payee, catName, lo, hi] = merchants[i % merchants.length];
      const amount = -Math.round((lo + rand() * (hi - lo)) * 100);
      const row = {
        date: d,
        amount,
        payee,
        categoryId: catId(catName),
        notes: i % 6 === 0 ? `Synthetic purchase #${i}` : undefined,
      };
      if (i % 2 === 0) extraChecking.push(row);
      else extraCard.push(row);
    }
    moneyData.importTransactions("bank-sync:Revolut", checking.id, extraChecking);
    moneyData.importTransactions("bank-sync:Revolut", card.id, extraCard);

    const nextMonth = new Date(Date.now() + 10 * D).toISOString().slice(0, 10);
    const subs: { name: string; amount: number; currency: string; cadence: "monthly" | "yearly" | "weekly"; anchor: string }[] = [
      { name: "Spotify", amount: 1199, currency: "EUR", cadence: "monthly", anchor: nextMonth },
      { name: "Netflix", amount: 1399, currency: "EUR", cadence: "monthly", anchor: nextMonth },
      { name: "Fibrenet", amount: 4499, currency: "EUR", cadence: "monthly", anchor: nextMonth },
      { name: "Assura Health", amount: 13250, currency: "EUR", cadence: "monthly", anchor: nextMonth },
      { name: "iCloud+", amount: 999, currency: "EUR", cadence: "monthly", anchor: nextMonth },
      { name: "GitHub Pro", amount: 400, currency: "USD", cadence: "monthly", anchor: nextMonth },
      { name: "Hetzner Cloud", amount: 3842, currency: "EUR", cadence: "monthly", anchor: nextMonth },
      { name: "1Password", amount: 3588, currency: "USD", cadence: "yearly", anchor: nextMonth },
    ];
    for (const s of subs) moneyData.createSubscription("person", s);
  }

  const counts = {
    mailAccounts: db.listAccounts().length,
    mailThreads: (db.getDb().query("SELECT count(*) AS n FROM threads").get() as { n: number }).n,
    mailMessages: (db.getDb().query("SELECT count(*) AS n FROM messages").get() as { n: number }).n,
    calendars: calDb.listCalendars().length,
    calendarEvents: (db.getDb().query("SELECT count(*) AS n FROM events").get() as { n: number }).n,
    moneyAccounts: moneyData.listAccounts().length,
    moneyTransactions: moneyData.listTransactions({ limit: 1 }).total,
    moneySubscriptions: moneyData.getSubscriptions().subscriptions.length,
    moneyHtmlBytes: Buffer.byteLength(moneyHtml),
  };

  return {
    counts,
    cleanup: () => {
      closeMoney();
      lease.close();
    },
  };
}

type ProxyMetric = { count: number; reqBytes: number; resBytes: number; totalMs: number };

async function startFixtureServer(opts: Opts) {
  const { createApp } = await import("../src/server/app");
  const { applyAction, ACTIONS } = await import("../src/server/actions");
  const { parseOperation } = await import("../src/server/money-operations");
  const { setServeAddress } = await import("../src/server/config");
  const db = await import("../src/server/db");
  const devices = await import("../src/server/devices");
  const { phoneLinks } = await import("../src/server/florin");
  const { phoneManager } = await import("../src/server/money");

  // Create synthetic owner session in the isolated database so paired devices receive owner Money access.
  const ownerSession = "perf-owner-session";
  const ownerClient = "perf-local-owner-client";
  db.getDb().query("INSERT OR REPLACE INTO sessions (id, created_at) VALUES (?, ?)").run(ownerSession, Date.now());
  db.getDb()
    .query("INSERT OR REPLACE INTO money_clients (subject, client, touched) VALUES (?, ?, ?)")
    .run(`session:${ownerSession}`, ownerClient, Date.now());
  phoneLinks?.signIn(ownerClient);
  const manager = phoneManager(false, ownerSession, true);
  if (!manager) throw new Error("Failed to initialize Money phoneManager for fixture");

  const app = createApp({ demo: false });
  const mintPairCode = () => {
    const { code } = devices.newCode(Date.now(), `http://127.0.0.1:${opts.proxyPort}`, (id) => manager.allow(id, true));
    return code;
  };
  let serverPort = opts.port;
  let proxyPortActual = opts.proxyPort;
  const pairCodeResponse = () => {
    const code = mintPairCode();
    const directUrl = `http://127.0.0.1:${serverPort}`;
    const proxyUrl = `http://127.0.0.1:${proxyPortActual}`;
    return Response.json({
      code,
      directPairLink: `tern://pair?url=${encodeURIComponent(directUrl)}&code=${code}`,
      proxyPairLink: `tern://pair?url=${encodeURIComponent(proxyUrl)}&code=${code}`,
    });
  };
  const threadStateResponse = (url: URL) => {
    const account = url.searchParams.get("account") ?? "";
    const thread = url.searchParams.get("thread") ?? "";
    if (!account || !thread) {
      const top = db.queryThreads({ view: "inbox", limit: 5 });
      return Response.json({
        topInbox: top.map((t) => ({
          account_id: t.account_id,
          thread_id: t.thread_id,
          unread: t.unread,
          inInbox: t.labels.includes("INBOX"),
          labels: t.labels,
        })),
      });
    }
    const t = db.getThread(account, thread);
    const msgs = db.threadMessages(account, thread);
    const labels = [...new Set(msgs.flatMap((m) => m.labels))].sort();
    return Response.json({
      exists: Boolean(t),
      account,
      thread,
      unread: Boolean(t?.thread.unread) || msgs.some((m) => m.labels.includes("UNREAD")),
      inInbox: labels.includes("INBOX"),
      labels,
      messageCount: msgs.length,
    });
  };

  const server = Bun.serve({
    port: opts.port,
    hostname: "127.0.0.1",
    async fetch(req, bunServer) {
      const u = new URL(req.url);
      if (u.pathname === "/__perf/pair-code") return pairCodeResponse();
      if (u.pathname === "/__perf/thread-state") return threadStateResponse(u);
      // Synthetic accounts have no external OAuth credentials: after verifying the real paired device token,
      // run Tern's real local applyAction in demo mode (persists SQLite labels + emits real SSE threads event)
      // while keeping Money endpoints in full non-demo mode.
      const actMatch = req.method === "POST" ? u.pathname.match(/^\/api\/threads\/([^/]+)\/([^/]+)\/([^/]+)$/) : null;
      const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
      if (actMatch && bearer && devices.deviceFor(bearer)) {
        const [, rawAcc, rawThr, rawAct] = actMatch;
        const action = decodeURIComponent(rawAct) as (typeof ACTIONS)[number];
        if ((ACTIONS as readonly string[]).includes(action)) {
          await applyAction(decodeURIComponent(rawAcc), decodeURIComponent(rawThr), action, true, u.searchParams.get("undo") === "1");
          return Response.json({ ok: true });
        }
      }
      return app.fetch(req, bunServer);
    },
    idleTimeout: 0,
  });
  serverPort = server.port ?? opts.port;
  setServeAddress({ hostname: "127.0.0.1", port: serverPort });

  // Nonlocal RTT + bandwidth shaping proxy with per-endpoint call/byte accounting
  const stats = new Map<string, ProxyMetric>();
  const moneyOps = new Map<string, ProxyMetric>();
  let totalReqs = 0;
  let totalResBytes = 0;
  let currentRttMs = opts.rttMs;
  let currentJitterMs = opts.jitterMs;
  let currentMbps = opts.mbps;
  let offline = false;

  const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
  const halfRtt = () => {
    const jitter = currentJitterMs > 0 ? (Math.random() * 2 - 1) * (currentJitterMs / 2) : 0;
    return Math.max(0, currentRttMs / 2 + jitter);
  };

  const proxy = Bun.serve({
    port: opts.proxyPort,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/__perf/stats") {
        const byPath = Object.fromEntries([...stats.entries()].sort((a, b) => b[1].count - a[1].count));
        const byMoneyOp = Object.fromEntries([...moneyOps.entries()].sort((a, b) => b[1].count - a[1].count));
        return Response.json({
          totalReqs,
          totalResBytes,
          blockedExternalReqs,
          blockedExternalHosts,
          rttMs: currentRttMs,
          jitterMs: currentJitterMs,
          mbps: currentMbps,
          offline,
          byPath,
          byMoneyOp,
        });
      }
      if (url.pathname === "/__perf/reset" && req.method === "POST") {
        stats.clear();
        moneyOps.clear();
        totalReqs = 0;
        totalResBytes = 0;
        return Response.json({ ok: true });
      }
      if (url.pathname === "/__perf/config" && req.method === "POST") {
        const cfg = (await req.json().catch(() => ({}))) as Partial<{
          rttMs: number;
          jitterMs: number;
          mbps: number;
          offline: boolean;
        }>;
        if (typeof cfg.rttMs === "number") currentRttMs = cfg.rttMs;
        if (typeof cfg.jitterMs === "number") currentJitterMs = cfg.jitterMs;
        if (typeof cfg.mbps === "number") currentMbps = cfg.mbps;
        if (typeof cfg.offline === "boolean") offline = cfg.offline;
        return Response.json({ rttMs: currentRttMs, jitterMs: currentJitterMs, mbps: currentMbps, offline });
      }
      if (url.pathname === "/__perf/pair-code") {
        proxyPortActual = proxy.port ?? opts.proxyPort;
        return pairCodeResponse();
      }
      if (url.pathname === "/__perf/thread-state") {
        return threadStateResponse(url);
      }

      if (offline) {
        await sleep(50);
        return new Response("Offline simulated", { status: 503 });
      }

      const t0 = performance.now();
      const target = `http://127.0.0.1:${serverPort}${url.pathname}${url.search}`;
      const reqBuf = req.method === "GET" || req.method === "HEAD" ? undefined : new Uint8Array(await req.arrayBuffer());
      const reqBytes = reqBuf?.byteLength ?? 0;

      // Upstream half-RTT + uplink serialization delay
      await sleep(halfRtt() + (currentMbps > 0 ? (reqBytes * 8) / (currentMbps * 1000) : 0));

      const headers = new Headers(req.headers);
      headers.delete("host");
      const upstream = await fetch(target, {
        method: req.method,
        headers,
        body: reqBuf,
        redirect: "manual",
      });

      const isSse = upstream.headers.get("content-type")?.includes("text/event-stream");
      if (isSse) {
        await sleep(halfRtt());
        const key = `${req.method} ${url.pathname}`;
        const m = stats.get(key) ?? { count: 0, reqBytes: 0, resBytes: 0, totalMs: 0 };
        m.count++;
        m.reqBytes += reqBytes;
        m.totalMs += performance.now() - t0;
        stats.set(key, m);
        totalReqs++;
        return new Response(upstream.body, { status: upstream.status, headers: upstream.headers });
      }

      const resBuf = new Uint8Array(await upstream.arrayBuffer());
      const resBytes = resBuf.byteLength;
      // Downstream half-RTT + downlink bandwidth delay
      await sleep(halfRtt() + (currentMbps > 0 ? (resBytes * 8) / (currentMbps * 1000) : 0));

      const elapsed = performance.now() - t0;
      const key = `${req.method} ${url.pathname}`;
      const m = stats.get(key) ?? { count: 0, reqBytes: 0, resBytes: 0, totalMs: 0 };
      m.count++;
      m.reqBytes += reqBytes;
      m.resBytes += resBytes;
      m.totalMs += elapsed;
      stats.set(key, m);
      if (req.method === "POST" && url.pathname === "/api/money/operation" && reqBuf) {
        try {
          const parsed = parseOperation(JSON.parse(new TextDecoder().decode(reqBuf)));
          if (parsed) {
            const routeOnly = parsed.operation.path.split("?")[0];
            const safeRoute = routeOnly
              .split("/")
              .map((part) => (/^[1-9]\d*$/.test(part) ? ":id" : /^20\d\d-(0[1-9]|1[0-2])$/.test(part) ? ":month" : part))
              .join("/");
            const opKey = `${parsed.operation.method} ${safeRoute}`;
            const om = moneyOps.get(opKey) ?? { count: 0, reqBytes: 0, resBytes: 0, totalMs: 0 };
            om.count++;
            om.reqBytes += reqBytes;
            om.resBytes += resBytes;
            om.totalMs += elapsed;
            moneyOps.set(opKey, om);
          }
        } catch {}
      }
      totalReqs++;
      totalResBytes += resBytes;

      const outHeaders = new Headers(upstream.headers);
      outHeaders.delete("content-encoding");
      outHeaders.delete("content-length");
      return new Response(resBuf, { status: upstream.status, headers: outHeaders });
    },
  });

  proxyPortActual = proxy.port ?? opts.proxyPort;
  return {
    server,
    proxy,
    directUrl: `http://127.0.0.1:${serverPort}`,
    proxyUrl: `http://127.0.0.1:${proxyPortActual}`,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const t0 = performance.now();
  const { counts, cleanup } = await seedAll(opts.mailThreads);
  const seedMs = Math.round(performance.now() - t0);
  const info = await startFixtureServer(opts);

  console.log(
    JSON.stringify(
      {
        ready: true,
        seedMs,
        counts,
        directUrl: info.directUrl,
        proxyUrl: info.proxyUrl,
        pairCodeUrl: `${info.proxyUrl}/__perf/pair-code`,
        rttMs: opts.rttMs,
        jitterMs: opts.jitterMs,
        mbps: opts.mbps,
      },
      null,
      2,
    ),
  );

  const stop = () => {
    info.proxy.stop();
    info.server.stop();
    cleanup();
    try {
      rmSync(isolatedBaseDir, { recursive: true, force: true });
    } catch {}
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

await main();

import { beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "tern-devices-"));
process.env.TERN_HOME = dir;
const db = await import("../src/server/db");
const { createApp } = await import("../src/server/app");
const devices = await import("../src/server/devices");
const { loadConfig, saveConfig, setServeAddress } = await import("../src/server/config");

const app = createApp({ demo: true });

/** Bun's server as Hono sees it, for a request from `ip`. */
const from = (ip: string) => ({ requestIP: () => ({ address: ip, family: "IPv4", port: 50000 }) });
const LOCAL = from("127.0.0.1");
const PHONE = from("100.101.102.103");

const call = (env: object, method: string, path: string, opts: { body?: unknown; token?: string; headers?: Record<string, string> } = {}) =>
  app.request(
    path,
    {
      method,
      headers: {
        "x-tern": "1",
        "content-type": "application/json",
        ...(opts.token && { authorization: `Bearer ${opts.token}` }),
        ...opts.headers,
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    },
    env,
  );

/** Show a code on this machine and pair a phone with it. */
async function pairPhone(name = "Wynn's iPhone") {
  const { code } = (await (await call(LOCAL, "POST", "/api/devices/pair")).json()) as { code: string };
  const res = await call(PHONE, "POST", "/api/pair", { body: { code, name } });
  expect(res.status).toBe(200);
  return (await res.json()) as { token: string; deviceId: string };
}

beforeAll(() => {
  db.openDb(join(dir, "t.db"));
});
beforeEach(() => devices.resetPairing());

test("this machine gets in as before, with no token", async () => {
  expect((await call(LOCAL, "GET", "/api/threads")).status).toBe(200);
  expect((await call(from("::1"), "GET", "/api/threads")).status).toBe(200);
  expect(((await (await call(LOCAL, "GET", "/api/session")).json()) as { authed: boolean }).authed).toBe(true);
});

test("another address is turned away without a token", async () => {
  expect((await call(PHONE, "GET", "/api/threads")).status).toBe(401);
  expect((await call(PHONE, "GET", "/api/events")).status).toBe(401);
  expect((await call(PHONE, "POST", "/api/devices/pair")).status).toBe(401);
  expect((await call(PHONE, "GET", "/api/threads", { token: "made-up" })).status).toBe(401);
  expect(((await (await call(PHONE, "GET", "/api/session")).json()) as { authed: boolean }).authed).toBe(false);
});

test("a local proxy forwarding for someone else doesn't count as this machine", async () => {
  expect((await call(LOCAL, "GET", "/api/threads", { headers: { "x-forwarded-for": "100.101.102.103" } })).status).toBe(401);
});

test("the QR code links the server's URLs and a one-time code", async () => {
  setServeAddress({ hostname: "100.101.102.1", port: 7420 });
  const res = (await (await call(LOCAL, "POST", "/api/devices/pair")).json()) as { code: string; urls: string[]; link: string };
  expect(res.code).toMatch(/^[A-Z2-9]{8}$/);
  expect(res.urls).toContain("http://100.101.102.1:7420");
  const link = new URL(res.link);
  expect(link.protocol).toBe("tern:");
  expect(link.searchParams.getAll("url")).toEqual(res.urls);
  expect(link.searchParams.get("code")).toBe(res.code);
  setServeAddress({ hostname: "127.0.0.1", port: 7420 });
  expect(((await (await call(LOCAL, "POST", "/api/devices/pair")).json()) as { urls: string[] }).urls).toEqual([]);
});

test("a phone pairs, then reads mail and the live stream with its token", async () => {
  const { token, deviceId } = await pairPhone();
  expect(token.length).toBeGreaterThanOrEqual(40);
  expect((await call(PHONE, "GET", "/api/threads", { token })).status).toBe(200);
  expect((await call(PHONE, "POST", "/api/sync", { token })).status).toBe(200);
  expect(((await (await call(PHONE, "GET", "/api/session", { token })).json()) as { authed: boolean }).authed).toBe(true);

  const stream = await call(PHONE, "GET", `/api/events?token=${token}`);
  expect(stream.status).toBe(200);
  await stream.body?.cancel();
  // the query parameter works on the stream only
  expect((await call(PHONE, "GET", `/api/threads?token=${token}`)).status).toBe(401);

  const listed = ((await (await call(LOCAL, "GET", "/api/devices")).json()) as { devices: { id: string; name: string; lastSeen: number }[] }).devices;
  expect(listed.find((d) => d.id === deviceId)).toMatchObject({ name: "Wynn's iPhone" });
  // only a hash is kept
  expect(JSON.stringify(db.listDevices())).not.toContain(token);
});

test("a code works once, and a wrong or late one is refused", async () => {
  const { code } = (await (await call(LOCAL, "POST", "/api/devices/pair")).json()) as { code: string };
  expect((await call(PHONE, "POST", "/api/pair", { body: { code: "AAAAAAAA", name: "x" } })).status).toBe(401);
  expect((await call(PHONE, "POST", "/api/pair", { body: { code: code.toLowerCase(), name: "x" } })).status).toBe(200);
  expect((await call(PHONE, "POST", "/api/pair", { body: { code, name: "x" } })).status).toBe(401);

  const late = devices.newCode(Date.now() - devices.CODE_TTL - 1);
  expect((await call(PHONE, "POST", "/api/pair", { body: { code: late.code } })).status).toBe(401);
});

test("pairing is rate limited, and guessing kills the code", async () => {
  const { code } = (await (await call(LOCAL, "POST", "/api/devices/pair")).json()) as { code: string };
  for (let i = 0; i < 5; i++) expect((await call(PHONE, "POST", "/api/pair", { body: { code: "WRONG" } })).status).toBe(401);
  // a sixth try in the minute is refused before the code is even looked at
  expect((await call(PHONE, "POST", "/api/pair", { body: { code } })).status).toBe(429);
  // and the code itself died after five misses, so another address can't use it either
  expect((await call(from("100.64.0.9"), "POST", "/api/pair", { body: { code } })).status).toBe(401);
});

test("a revoked phone is turned away at once, its open stream included", async () => {
  const { token, deviceId } = await pairPhone("Old phone");
  const stream = await call(PHONE, "GET", "/api/events", { token });
  expect(stream.status).toBe(200);
  const reading = stream.text();

  expect((await call(LOCAL, "DELETE", `/api/devices/${deviceId}`)).status).toBe(200);
  await reading; // the stream ended
  expect((await call(PHONE, "GET", "/api/threads", { token })).status).toBe(401);
  expect((await call(LOCAL, "DELETE", `/api/devices/${deviceId}`)).status).toBe(404);
});

test("with a password, a signed-in browser elsewhere still gets in, and a phone token too", async () => {
  const cfg = loadConfig();
  saveConfig({ ...cfg, passwordHash: await Bun.password.hash("pw") });
  try {
    expect((await call(LOCAL, "GET", "/api/threads")).status).toBe(401);
    const login = await call(PHONE, "POST", "/api/login", { body: { password: "pw" } });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    expect((await call(PHONE, "GET", "/api/threads", { headers: { cookie } })).status).toBe(200);
    const { token } = await (async () => {
      const { code } = (await (await call(LOCAL, "POST", "/api/devices/pair", { headers: { cookie } })).json()) as { code: string };
      return (await (await call(PHONE, "POST", "/api/pair", { body: { code } })).json()) as { token: string };
    })();
    expect((await call(PHONE, "GET", "/api/threads", { token })).status).toBe(200);
  } finally {
    saveConfig(cfg);
  }
});

test("Tern bound to this machine's own address (Tailscale, say) still lets this machine's browser in to pair", async () => {
  const ip = [...devices.ownAddresses()].find((a) => !/^(127\.|::1$)/.test(a) && !a.includes(":"));
  if (!ip) return; // a machine with loopback only has nothing to bind to
  setServeAddress({ hostname: ip, port: 7420 });
  try {
    const self = from(ip);
    const headers = { host: `${ip}:7420` };
    expect((await call(self, "GET", "/api/threads", { headers })).status).toBe(200);
    expect((await call(self, "POST", "/api/devices/pair", { headers })).status).toBe(200);
  } finally {
    setServeAddress({ hostname: "127.0.0.1", port: 7420 });
  }
});

test("a publicUrl without a scheme doesn't stop pairing", async () => {
  const cfg = loadConfig();
  saveConfig({ ...cfg, publicUrl: "tern.example.ts.net" });
  try {
    expect((await call(LOCAL, "POST", "/api/devices/pair")).status).toBe(200);
  } finally {
    saveConfig(cfg);
  }
});

test("a page elsewhere re-pointed at this machine (DNS rebinding) can't show a code or pair", async () => {
  const evil = { host: "attacker.example:7420" };
  expect((await call(LOCAL, "POST", "/api/devices/pair", { headers: evil })).status).toBe(403);
  const { code } = (await (await call(LOCAL, "POST", "/api/devices/pair", { headers: { host: "localhost:7420" } })).json()) as { code: string };
  expect((await call(LOCAL, "POST", "/api/pair", { body: { code }, headers: evil })).status).toBe(403);
  // the names Tern goes by all work: its public URL, and the addresses the QR lists
  const cfg = loadConfig();
  saveConfig({ ...cfg, publicUrl: "https://tern.example.ts.net" });
  setServeAddress({ hostname: "100.101.102.1", port: 7420 });
  try {
    expect((await call(PHONE, "POST", "/api/pair", { body: { code: "WRONG" }, headers: { host: "100.101.102.1:7420" } })).status).toBe(401);
    expect((await call(PHONE, "POST", "/api/pair", { body: { code }, headers: { host: "tern.example.ts.net" } })).status).toBe(200);
  } finally {
    saveConfig(cfg);
    setServeAddress({ hostname: "127.0.0.1", port: 7420 });
  }
});

test("a rebinding name that merely starts with 127. isn't loopback", async () => {
  const evil = { host: "127.rebind.attacker.example:7420" };
  expect((await call(LOCAL, "POST", "/api/devices/pair", { headers: evil })).status).toBe(403);
  const { code } = (await (await call(LOCAL, "POST", "/api/devices/pair", { headers: { host: "127.0.0.1:7420" } })).json()) as { code: string };
  expect((await call(LOCAL, "POST", "/api/pair", { body: { code }, headers: evil })).status).toBe(403);
  expect((await call(LOCAL, "POST", "/api/pair", { body: { code }, headers: { host: "[::1]:7420" } })).status).toBe(200);
});

test("a phone reads and sends mail, but pairing, unpairing and the server's settings stay with the computer", async () => {
  const { token, deviceId } = await pairPhone("Kept in its lane");
  expect((await call(PHONE, "GET", "/api/threads", { token })).status).toBe(200);
  expect((await call(PHONE, "POST", "/api/sync", { token })).status).toBe(200);
  expect((await call(PHONE, "GET", "/api/devices", { token })).status).toBe(403);
  expect((await call(PHONE, "POST", "/api/devices/pair", { token })).status).toBe(403);
  expect((await call(PHONE, "DELETE", `/api/devices/${deviceId}`, { token })).status).toBe(403);
  expect((await call(PHONE, "PUT", "/api/settings", { token, body: { ai: { claudePath: "/tmp/x" } } })).status).toBe(403);
  expect(loadConfig().ai.claudePath).not.toBe("/tmp/x");
  expect((await call(PHONE, "POST", "/api/update", { token })).status).toBe(403);
  // the computer itself still can
  expect((await call(LOCAL, "GET", "/api/devices")).status).toBe(200);
  expect((await call(LOCAL, "DELETE", `/api/devices/${deviceId}`)).status).toBe(200);
});

test("access for being on this computer checks the Host, the live stream included, and this machine's own names pass", async () => {
  const evil = { host: "attacker.example:7420" };
  expect((await call(LOCAL, "GET", "/api/threads", { headers: evil })).status).toBe(403);
  expect((await call(LOCAL, "GET", "/api/events", { headers: evil })).status).toBe(403);
  expect((await call(LOCAL, "PUT", "/api/settings", { headers: evil, body: {} })).status).toBe(403);
  const { token } = await pairPhone();
  // a token is no rebinding page's to send, so it works by any name
  expect((await call(PHONE, "GET", "/api/threads", { token, headers: evil })).status).toBe(200);

  const name = hostname().toLowerCase();
  expect((await call(LOCAL, "GET", "/api/threads", { headers: { host: `${name}:7420` } })).status).toBe(200);
  expect((await call(LOCAL, "GET", "/api/threads", { headers: { host: `${name.split(".")[0]}.local:7420` } })).status).toBe(200);
});

test("a password browser elsewhere signs in by any name, behind tailscale serve or as homeserver.lan", async () => {
  const cfg = loadConfig();
  saveConfig({ ...cfg, passwordHash: await Bun.password.hash("pw"), publicUrl: undefined });
  try {
    const cases = [
      // tailscale serve in front of Tern on 127.0.0.1, with no publicUrl set
      { env: LOCAL, serve: "127.0.0.1", headers: { host: "mymac.tail1234.ts.net", "x-forwarded-for": "100.64.0.7" } },
      // Tern on 0.0.0.0, opened from another computer by its LAN name
      { env: from("192.168.1.20"), serve: "0.0.0.0", headers: { host: "homeserver.lan:7420" } },
    ];
    for (const { env, serve, headers } of cases) {
      setServeAddress({ hostname: serve, port: 7420 });
      expect((await call(env, "GET", "/api/session", { headers })).status).toBe(200);
      const login = await call(env, "POST", "/api/login", { body: { password: "pw" }, headers });
      expect(login.status).toBe(200);
      const cookie = login.headers.get("set-cookie")!.split(";")[0];
      expect((await call(env, "GET", "/api/threads", { headers: { ...headers, cookie } })).status).toBe(200);
      // without the cookie it's a sign-in, not a lucky Host
      expect((await call(env, "GET", "/api/threads", { headers })).status).toBe(401);
    }
  } finally {
    saveConfig(cfg);
    setServeAddress({ hostname: "127.0.0.1", port: 7420 });
  }
});

test("a password browser over Tailscale shows a pairing code, and the phone pairs at the address that browser used", async () => {
  const cfg = loadConfig();
  saveConfig({ ...cfg, passwordHash: await Bun.password.hash("pw"), publicUrl: undefined });
  try {
    const cases = [
      // tailscale serve in front of Tern on 127.0.0.1, with no publicUrl set: Tern itself knows no outside address
      { env: LOCAL, serve: "127.0.0.1", origin: "https://mymac.tail1234.ts.net", headers: { host: "mymac.tail1234.ts.net", "x-forwarded-for": "100.64.0.7" } },
      // Tern on 0.0.0.0, opened by a name Tern can't know: a short MagicDNS name, or a LAN name like mac.home
      { env: from("100.64.0.7"), serve: "0.0.0.0", origin: "http://mac.home:7420", headers: { host: "mac.home:7420" } },
    ];
    for (const { env, serve, origin, headers } of cases) {
      setServeAddress({ hostname: serve, port: 7420 });
      const login = await call(env, "POST", "/api/login", { body: { password: "pw" }, headers });
      const cookie = login.headers.get("set-cookie")!.split(";")[0];
      const res = await call(env, "POST", "/api/devices/pair", { headers: { ...headers, cookie, origin } });
      expect(res.status).toBe(200);
      const { code, urls, link } = (await res.json()) as { code: string; urls: string[]; link: string };
      // the QR offers the address the browser reached Tern at; behind tailscale serve it's the only one
      expect(urls).toContain(origin);
      expect(new URL(link).searchParams.getAll("url")).toEqual(urls);
      if (serve === "127.0.0.1") expect(urls).toEqual([origin]);
      // the phone pairs there, and nowhere a rebinding page could be
      expect((await call(PHONE, "POST", "/api/pair", { body: { code }, headers: { host: "attacker.example" } })).status).toBe(403);
      const paired = await call(PHONE, "POST", "/api/pair", { body: { code, name: "iPhone" }, headers });
      expect(paired.status).toBe(200);
      const { token } = (await paired.json()) as { token: string };
      expect((await call(PHONE, "GET", "/api/threads", { token, headers })).status).toBe(200);
      // that name was good for that one code only
      const next = (await (await call(env, "POST", "/api/devices/pair", { headers: { ...headers, cookie } })).json()) as { code: string; urls: string[] };
      expect(next.urls).not.toContain(origin);
      expect((await call(PHONE, "POST", "/api/pair", { body: { code: next.code }, headers })).status).toBe(403);
    }
  } finally {
    saveConfig(cfg);
    setServeAddress({ hostname: "127.0.0.1", port: 7420 });
  }
});

test("a browser can't put another name in the QR: its Origin must be the Host it reached Tern at", async () => {
  const cfg = loadConfig();
  saveConfig({ ...cfg, passwordHash: await Bun.password.hash("pw"), publicUrl: undefined });
  try {
    const headers = { host: "mymac.tail1234.ts.net", "x-forwarded-for": "100.64.0.7" };
    const login = await call(LOCAL, "POST", "/api/login", { body: { password: "pw" }, headers });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const res = (await (await call(LOCAL, "POST", "/api/devices/pair", { headers: { ...headers, cookie, origin: "https://attacker.example" } })).json()) as { code: string; urls: string[] };
    expect(res.urls).toEqual([]);
    expect((await call(PHONE, "POST", "/api/pair", { body: { code: res.code }, headers: { host: "attacker.example" } })).status).toBe(403);
  } finally {
    saveConfig(cfg);
  }
});

test("a browser on this computer at a name Tern doesn't know is told what to do in plain words", async () => {
  const res = await call(LOCAL, "GET", "/api/threads", { headers: { host: "attacker.example:7420" } });
  expect(res.status).toBe(403);
  const { error } = (await res.json()) as { error: string };
  expect(error).not.toContain("its own address");
  expect(error).toContain("tern password");
});

// The phone keeps the first QR address that answers (mobile/src/lib/api.ts pair()). A password browser on the home
// network, at this Mac's LAN name, must not push the Tailscale address (publicUrl) out of first place: the phone,
// paired at home, would keep the LAN name and lose Tern as soon as it leaves the Wi-Fi.
test("a password browser at a LAN name keeps the Tailscale address first in the QR", async () => {
  const cfg = loadConfig();
  const pub = "https://mymac.tail1234.ts.net";
  saveConfig({ ...cfg, passwordHash: await Bun.password.hash("pw"), publicUrl: pub });
  setServeAddress({ hostname: "0.0.0.0", port: 7420 });
  try {
    const env = from("192.168.1.30");
    const host = `${hostname().toLowerCase()}:7420`;
    const headers = { host };
    const login = await call(env, "POST", "/api/login", { body: { password: "pw" }, headers });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const res = await call(env, "POST", "/api/devices/pair", { headers: { ...headers, cookie, origin: `http://${host}` } });
    expect(res.status).toBe(200);
    const { urls } = (await res.json()) as { urls: string[] };
    expect(urls[0]).toBe(pub);
    expect(urls).toContain(`http://${host}`);
  } finally {
    saveConfig(cfg);
    setServeAddress({ hostname: "127.0.0.1", port: 7420 });
  }
});

import { beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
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

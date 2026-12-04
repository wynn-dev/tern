import { expect, test } from "bun:test";
import { ApiError, briefly, createApi, isTailscale, pair, readWait, RECONNECT_WAIT, UNREACHABLE, unreachableMessage, writeWait } from "./api";

type Call = { url: string; init?: RequestInit };
const fake = (handler: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const calls: Call[] = [];
  const f = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { f, calls };
};
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const headers = (c: Call) => (c.init?.headers ?? {}) as Record<string, string>;

test("pair tries each address in order and keeps the first that answers", async () => {
  const { f, calls } = fake((url) => {
    if (url.startsWith("http://mac.ts.net")) throw new TypeError("Network request failed");
    return json({ token: "tok", deviceId: "dev1" });
  });
  const r = await pair({ urls: ["http://mac.ts.net:7420", "http://100.64.0.2:7420", "http://192.168.1.2:7420"], code: "ABCDEFGH" }, "iPhone", f);
  expect(r).toEqual({ server: "http://100.64.0.2:7420", token: "tok", deviceId: "dev1" });
  // the code goes only to the first address that answered
  const posts = calls.filter((c) => c.init?.method === "POST");
  expect(posts.map((c) => c.url)).toEqual(["http://100.64.0.2:7420/api/pair"]);
  expect(headers(posts[0])["x-tern"]).toBe("1");
  expect(JSON.parse(String(posts[0].init?.body))).toEqual({ code: "ABCDEFGH", name: "iPhone" });
});

test("pair stops at a refused code with the server's words, without burning tries elsewhere", async () => {
  const { f, calls } = fake((url) => (url.endsWith("/api/session") ? json({ authed: false }) : json({ error: "That code expired. Show a new one in Tern's Settings." }, 401)));
  const e = await pair({ urls: ["http://a:1", "http://b:1"], code: "ABCDEFGH" }, "iPhone", f).catch((e) => e);
  expect(e).toBeInstanceOf(ApiError);
  expect(e.message).toContain("expired");
  expect(calls.filter((c) => c.init?.method === "POST")).toHaveLength(1);
});

test("pair asks every address at once, so dead ones cost one timeout rather than one each", async () => {
  // Tailscale off: its name and address never answer, the Wi-Fi address does
  const { f } = fake((url, init) =>
    url.startsWith("http://192.168")
      ? json(url.endsWith("/api/pair") ? { token: "tok", deviceId: "d" } : { authed: false })
      : new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
  );
  const t0 = Date.now();
  const r = await pair({ urls: ["http://mac.ts.net:7420", "http://100.64.0.2:7420", "http://192.168.1.2:7420"], code: "ABCDEFGH" }, "iPhone", f, 200);
  expect(r.server).toBe("http://192.168.1.2:7420");
  expect(Date.now() - t0).toBeLessThan(380);
});

test("pair moves past an address that answers as something other than Tern's pairing", async () => {
  const { f } = fake((url) => {
    if (url.startsWith("http://a")) return url.endsWith("/api/session") ? json({}) : new Response("<html>router</html>", { status: 404 });
    return json(url.endsWith("/api/pair") ? { token: "tok", deviceId: "d" } : { authed: false });
  });
  expect((await pair({ urls: ["http://a:1", "http://b:1"], code: "ABCDEFGH" }, "iPhone", f)).server).toBe("http://b:1");
});

test("pair keeps what an address answered when none pairs", async () => {
  const { f } = fake((url) => (url.endsWith("/api/session") ? json({}) : json({ error: "This phone reached Tern at an address it doesn't know." }, 403)));
  const e = await pair({ urls: ["http://a:1"], code: "ABCDEFGH" }, "iPhone", f).catch((e) => e);
  expect(e.message).toContain("address it doesn't know");
});

test("pair says which addresses it couldn't reach, and what to check", async () => {
  const { f } = fake(() => {
    throw new TypeError("Network request failed");
  });
  const e = await pair({ urls: ["http://a:1", "http://b:1"], code: "ABCDEFGH" }, "iPhone", f).catch((e) => e);
  expect(e.message).toBe("This iPhone can't reach Tern at a or b. Check that the computer is awake and that this iPhone is on the same Wi-Fi.");
});

test("an unreachable Tailscale address says to check Tailscale", () => {
  expect(unreachableMessage(["http://mac.tail1.ts.net:7420", "http://100.101.2.3:7420", "http://192.168.1.5:7420"])).toBe(
    "This iPhone can't reach Tern at mac.tail1.ts.net, 100.101.2.3 or 192.168.1.5. Check that the computer is awake, and that Tailscale is on, on this iPhone too.",
  );
  expect(isTailscale("http://100.64.0.1:1")).toBe(true);
  expect(isTailscale("http://100.128.0.1:1")).toBe(false);
});

test("requests carry the token, and mutations the X-Tern header", async () => {
  const { f, calls } = fake(() => json({ ok: true, threads: [], next: null }));
  const api = createApi(() => ({ server: "http://s:7420", token: "tok" }), { fetch: f });
  await api.threads({ view: "inbox", unread: true, q: "", account: undefined });
  await api.act("a1", "t1", "archive");
  expect(calls[0].url).toBe("http://s:7420/api/threads?view=inbox&unread=1");
  expect(headers(calls[0]).authorization).toBe("Bearer tok");
  expect(headers(calls[0])["x-tern"]).toBeUndefined();
  expect(calls[1].url).toBe("http://s:7420/api/threads/a1/t1/archive");
  expect(headers(calls[1])["x-tern"]).toBe("1");
  expect(headers(calls[1]).authorization).toBe("Bearer tok");
});

test("a 401 tells the app which token is gone", async () => {
  const gone: (string | null)[] = [];
  const { f } = fake(() => json({ error: "This phone isn't paired anymore" }, 401));
  const api = createApi(() => ({ server: "http://s", token: "old" }), { fetch: f, onUnauthorized: (t) => gone.push(t) });
  await expect(api.accounts()).rejects.toThrow("isn't paired");
  // the token the request carried, so an answer that lands after pairing again can't end the new pairing
  expect(gone).toEqual(["old"]);
});

test("every request reports whether Tern answered", async () => {
  const seen: boolean[] = [];
  let up = true;
  const { f } = fake(() => {
    if (!up) throw new TypeError("Network request failed");
    return json({ error: "No such conversation" }, 404);
  });
  const api = createApi(() => ({ server: "http://s", token: "t" }), { fetch: f, onReachable: (ok) => seen.push(ok) });
  await api.thread("a", "t").catch(() => {});
  up = false;
  const e = await api.accounts().catch((e) => e);
  expect(e.message).toBe(UNREACHABLE);
  expect(seen).toEqual([true, false]);
});

test("a late answer is reported with the token it was asked with, not the one held when it comes back", async () => {
  const seen: [boolean, string | null][] = [];
  let token: string | null = "old";
  let answer!: () => void;
  const { f } = fake(() => new Promise<Response>((_, no) => (answer = () => no(new TypeError("Network request failed")))));
  const api = createApi(() => ({ server: "http://s", token }), { fetch: f, onReachable: (ok, t) => seen.push([ok, t]) });
  const asked = api.session().catch(() => {});
  // unpaired, and paired with another Tern, while the old one still hadn't answered
  token = "new";
  answer();
  await asked;
  expect(seen).toEqual([[false, "old"]]);
});

test("once Tern is known not to answer, a read and a change give up sooner (a change waits on the phone), and the reconnect check waits as long as ever", async () => {
  expect(readWait(true)).toBeLessThan(readWait(false));
  const waits: number[] = [];
  const realTimeout = globalThis.setTimeout;
  // the wait each request was given, without waiting it out: every request is aborted at once
  globalThis.setTimeout = ((fn: () => void, ms: number) => {
    waits.push(ms);
    return realTimeout(fn, 0);
  }) as typeof setTimeout;
  try {
    let offline = false;
    const { f } = fake((_, init) => new Promise<Response>((_, no) => init?.signal?.addEventListener("abort", () => no(new Error("aborted")))));
    const api = createApi(() => ({ server: "http://s", token: "t" }), { fetch: f, offline: () => offline });
    await api.threads({ view: "all" }).catch(() => {});
    offline = true;
    const e = await api.threads({ view: "all" }).catch((e) => e);
    await api.act("a", "t", "archive").catch(() => {});
    offline = false;
    await api.act("a", "t", "archive").catch(() => {});
    offline = true;
    // the check for Tern coming back waits as long as ever: on a slow link it's what brings the phone back online
    await api.reconnect().catch(() => {});
    expect(e.message).toBe(UNREACHABLE);
    expect(waits).toEqual([readWait(false), readWait(true), 5_000, 30_000, RECONNECT_WAIT]);
    expect(writeWait(true)).toBe(5_000);
    expect(RECONNECT_WAIT).toBeGreaterThan(readWait(true));
  } finally {
    globalThis.setTimeout = realTimeout;
  }
});

test("a toast says briefly that Tern can't be reached, and anything else in Tern's words", () => {
  expect(briefly(new ApiError(0, UNREACHABLE), "That didn't work")).toBe("Can't reach Tern right now.");
  expect(briefly(new ApiError(404, "No such conversation"), "That didn't work")).toBe("No such conversation");
  expect(briefly("??", "That didn't work")).toBe("That didn't work");
});

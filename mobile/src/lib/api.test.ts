import { expect, test } from "bun:test";
import { ApiError, createApi, pair } from "./api";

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
  expect(calls.map((c) => c.url)).toEqual(["http://mac.ts.net:7420/api/pair", "http://100.64.0.2:7420/api/pair"]);
  expect(headers(calls[1])["x-tern"]).toBe("1");
  expect(JSON.parse(String(calls[1].init?.body))).toEqual({ code: "ABCDEFGH", name: "iPhone" });
});

test("pair stops at a refused code with the server's words, without burning tries elsewhere", async () => {
  const { f, calls } = fake(() => json({ error: "That code expired. Show a new one in Tern's Settings." }, 401));
  const e = await pair({ urls: ["http://a:1", "http://b:1"], code: "ABCDEFGH" }, "iPhone", f).catch((e) => e);
  expect(e).toBeInstanceOf(ApiError);
  expect(e.message).toContain("expired");
  expect(calls).toHaveLength(1);
});

test("pair says which addresses it couldn't reach", async () => {
  const { f } = fake(() => {
    throw new TypeError("Network request failed");
  });
  const e = await pair({ urls: ["http://a:1", "http://b:1"], code: "ABCDEFGH" }, "iPhone", f).catch((e) => e);
  expect(e.message).toContain("http://a:1 or http://b:1");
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

test("a 401 tells the app the token is gone", async () => {
  let gone = 0;
  const { f } = fake(() => json({ error: "This phone isn't paired anymore" }, 401));
  const api = createApi(() => ({ server: "http://s", token: "old" }), { fetch: f, onUnauthorized: () => gone++ });
  await expect(api.accounts()).rejects.toThrow("isn't paired");
  expect(gone).toBe(1);
});

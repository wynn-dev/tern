import { afterEach, beforeAll, beforeEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "tern-ai-"));
process.env.TERN_HOME = dir;
const db = await import("../src/server/db");
const { saveConfig, loadConfig } = await import("../src/server/config");
const { AiError, aiStatus, classifyPending, claudeEnv, claudeOptions, explainAiError, LONG_PAUSE, retryAtFromText, setQueryForTests } = await import("../src/server/ai");
const { seal } = await import("../src/server/crypto");
const { createApp } = await import("../src/server/app");

// a `claude` that isn't signed in: it logs each call, then fails the way Claude Code does
const calls = join(dir, "calls.log");
const fakeClaude = join(dir, "claude");
writeFileSync(fakeClaude, `#!/bin/sh\necho called >> "${calls}"\necho "Invalid API key · Please run /login" >&2\nexit 1\n`);
chmodSync(fakeClaude, 0o755);

const app = createApp({ demo: false });
const post = (path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "x-tern": "1", "content-type": "application/json" }, body: JSON.stringify(body) });
const thread = { accountId: "a", threadId: "t" };
const setAi = (enabled: boolean) => saveConfig({ ...loadConfig(), ai: { ...loadConfig().ai, enabled, claudePath: fakeClaude } });

beforeAll(() => {
  db.openDb(join(dir, "t.db"));
  db.upsertAccount({ id: "a", email: "me@x.io", name: "Me", token: null });
  db.upsertMessages([
    {
      id: "1", account_id: "a", thread_id: "t", internal_date: 1, from_name: "Bo", from_email: "bo@x.io", to: [], cc: [],
      subject: "Lunch?", snippet: "", text: "lunch on friday?", html: "", labels: ["INBOX", "UNREAD"], message_id: "", references: "", attachments: [],
    },
  ]);
});

beforeEach(() => rmSync(calls, { force: true }));

test("with AI off, summarize, draft and classify refuse and nothing reaches Claude", async () => {
  setAi(false);
  for (const [path, body] of [["/api/ai/summarize", thread], ["/api/ai/draft", { ...thread, instruction: "yes" }], ["/api/ai/classify", {}]] as const) {
    const res = await post(path, body);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "off", error: "AI is turned off in Settings." });
  }
  await classifyPending();
  expect(existsSync(calls)).toBe(false);
});

test("not signed in to Claude reads as a sign-in hint, and the status shows it", async () => {
  setAi(true);
  const res = await post("/api/ai/summarize", thread);
  expect(res.status).toBe(503);
  const { error, code } = (await res.json()) as { error: string; code: string };
  expect(code).toBe("signed_out");
  expect(error).toContain("claude /login");
  expect(error).not.toContain("exited with code");
  expect(readFileSync(calls, "utf8")).toContain("called");
  expect(aiStatus()).toMatchObject({ lastErrorCode: "signed_out", lastError: error });
});

test("a background sort that finds nothing to do doesn't clear the last failure", async () => {
  setAi(true);
  await post("/api/ai/summarize", thread);
  db.setThreadAi("a", "t", { category: "personal", priority: 1, summary: "Lunch", needs_reply: true });
  await classifyPending();
  expect(aiStatus().lastErrorCode).toBe("signed_out");
});

// a fresh inbox thread, so the background sort has something to do
const freshThread = (id: string) =>
  db.upsertMessages([
    {
      id, account_id: "a", thread_id: id, internal_date: Date.now(), from_name: "Bo", from_email: "bo@x.io", to: [], cc: [],
      subject: "Dinner?", snippet: "", text: "dinner on saturday?", html: "", labels: ["INBOX"], message_id: "", references: "", attachments: [],
    },
  ]);

test("a sort with nothing to do doesn't stop later sorts", async () => {
  setAi(true);
  db.setThreadAi("a", "t", { category: "personal", priority: 1, summary: "Lunch", needs_reply: true });
  await classifyPending();
  freshThread("t2");
  await classifyPending();
  expect(existsSync(calls) && readFileSync(calls, "utf8")).toContain("called");
});

test("a failed background sort logs its error once", async () => {
  setAi(true);
  freshThread("t3");
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    await classifyPending();
    expect(log.mock.calls.filter(([tag]) => tag === "[ai]")).toHaveLength(1);
  } finally {
    log.mockRestore();
  }
});

test("maps Claude Code failures to plain messages", () => {
  const cases: [string, string][] = [
    ["Claude Code process exited with code 1. stderr: Invalid API key · Please run /login", "signed_out"],
    ["Claude Code executable not found at /usr/bin/claude. Is options.pathToClaudeCodeExecutable set?", "missing"],
    ["spawn claude ENOENT", "missing"],
    ["Claude AI usage limit reached|1764000000", "rate_limited"],
    ["API Error: 429 rate_limit_error", "rate_limited"],
    ["Claude: error_max_turns", "failed"],
  ];
  for (const [raw, code] of cases) {
    const err = explainAiError(new Error(raw));
    expect(err.code).toBe(code as typeof err.code);
    expect(err.message).not.toContain(raw);
    expect(err.detail).toBe(raw);
  }
});

// ---------- your own endpoint ----------

// a `claude` that writes down the environment it was started with, then fails
const envDump = join(dir, "env.txt");
const envClaude = join(dir, "claude-env");
writeFileSync(envClaude, `#!/bin/sh\nenv > "${envDump}"\nexit 1\n`);
chmodSync(envClaude, 0o755);
const setEndpoint = (ai: Partial<ReturnType<typeof loadConfig>["ai"]>) =>
  saveConfig({ ...loadConfig(), ai: { ...loadConfig().ai, baseUrl: undefined, apiKey: undefined, keyHeader: undefined, enabled: true, claudePath: envClaude, ...ai } });
const dumpedEnv = () => Object.fromEntries(readFileSync(envDump, "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const inherited = { PATH: "/bin", HOME: "/home/me", ANTHROPIC_API_KEY: "sk-ant-billing", ANTHROPIC_AUTH_TOKEN: "inherited-token", ANTHROPIC_BASE_URL: "https://elsewhere.example" };

test("with no endpoint set, Claude Code gets no API key, token or base URL from the server's environment", async () => {
  setEndpoint({});
  const saved = { ...process.env };
  Object.assign(process.env, { ANTHROPIC_API_KEY: "sk-ant-billing", ANTHROPIC_AUTH_TOKEN: "inherited-token", ANTHROPIC_BASE_URL: "https://elsewhere.example" });
  try {
    rmSync(envDump, { force: true });
    await post("/api/ai/summarize", thread);
    const env = dumpedEnv();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(env.CLAUDE_AGENT_SDK_CLIENT_APP).toBe("tern/0.1");
  } finally {
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"]) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
  expect(claudeEnv(loadConfig().ai, inherited)).toEqual({ PATH: "/bin", HOME: "/home/me", CLAUDE_AGENT_SDK_CLIENT_APP: "tern/0.1" });
  expect(aiStatus()).toMatchObject({ mode: "login", endpoint: null });
});

test("with an endpoint set, Claude Code gets its URL and its key as x-api-key", async () => {
  setEndpoint({ baseUrl: "http://127.0.0.1:9999", apiKey: seal("sk-mine") });
  const saved = process.env.ANTHROPIC_AUTH_TOKEN;
  process.env.ANTHROPIC_AUTH_TOKEN = "inherited-token";
  try {
    rmSync(envDump, { force: true });
    await post("/api/ai/summarize", thread);
    const env = dumpedEnv();
    expect(env.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:9999");
    expect(env.ANTHROPIC_API_KEY).toBe("sk-mine");
    expect(env.CLAUDE_CODE_MAX_RETRIES).toBe("2");
    // an inherited token would win over the key, so it's gone
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN;
    else process.env.ANTHROPIC_AUTH_TOKEN = saved;
  }
  expect(aiStatus()).toMatchObject({ mode: "endpoint", endpoint: "http://127.0.0.1:9999" });
});

test("with an endpoint set to Bearer, the key goes as ANTHROPIC_AUTH_TOKEN", () => {
  const env = claudeEnv({ ...loadConfig().ai, baseUrl: "https://llm.example.com", apiKey: seal("tok-mine"), keyHeader: "bearer" }, inherited);
  expect(env).toMatchObject({ ANTHROPIC_BASE_URL: "https://llm.example.com", ANTHROPIC_AUTH_TOKEN: "tok-mine" });
  expect(env.ANTHROPIC_API_KEY).toBeUndefined();
});

test("an endpoint without a key never starts Claude Code, which would send it the login's token", async () => {
  setEndpoint({ baseUrl: "https://llm.example.com" });
  expect(() => claudeEnv(loadConfig().ai, inherited)).toThrow(AiError);
  rmSync(envDump, { force: true });
  const res = await post("/api/ai/summarize", thread);
  expect(res.status).toBe(503);
  expect(((await res.json()) as { error: string }).error).toContain("API key");
  expect(existsSync(envDump)).toBe(false);
});

test("a refused key on your endpoint says so, not to sign in to Claude", () => {
  const raw = "Not logged in · Please run /login";
  const err = explainAiError(new Error(raw), "https://llm.example.com");
  expect(err.code).toBe("signed_out");
  expect(err.message).toContain("https://llm.example.com");
  expect(err.message).toContain("rejected the API key");
  expect(err.message).not.toContain("/login");
  expect(explainAiError(new Error("API Error: 401 authentication_error"), "https://llm.example.com").message).toContain("rejected the API key");
  expect(explainAiError(new Error("API Error: 429 rate_limit_error"), "https://llm.example.com").code).toBe("rate_limited");
  const model = "There's an issue with the selected model (claude-haiku-5-5). It may not exist or you may not have access to it.";
  expect(explainAiError(new Error(model), "https://llm.example.com").message).toContain("doesn't serve that model");
});

test("Settings seal the key at rest and only ever say whether one is set", async () => {
  setEndpoint({});
  const put = (ai: unknown) => app.request("/api/settings", { method: "PUT", headers: { "x-tern": "1", "content-type": "application/json" }, body: JSON.stringify({ ai }) });
  const get = async () => ((await (await app.request("/api/settings", { headers: { "x-tern": "1" } })).json()) as { ai: Record<string, unknown> }).ai;

  expect((await put({ baseUrl: "https://llm.example.com/", apiKey: " sk-secret-1 ", keyHeader: "bearer" })).status).toBe(200);
  const file = readFileSync(join(dir, "config.json"), "utf8");
  expect(file).not.toContain("sk-secret-1");
  expect(claudeEnv(loadConfig().ai, {}).ANTHROPIC_AUTH_TOKEN).toBe("sk-secret-1");
  const ai = await get();
  expect(ai).toMatchObject({ baseUrl: "https://llm.example.com", keyHeader: "bearer", apiKeySet: true });
  expect(ai.apiKey).toBeUndefined();
  expect(JSON.stringify(ai)).not.toContain(loadConfig().ai.apiKey!);

  // saving other fields keeps the key; a browser echoing apiKeySet back can't write it
  await put({ writeModel: "my-model", apiKeySet: false });
  expect(await get()).toMatchObject({ writeModel: "my-model", apiKeySet: true });

  expect((await put({ baseUrl: "ftp://nope" })).status).toBe(400);
  expect((await put({ keyHeader: "cookie" })).status).toBe(400);

  await put({ baseUrl: "", apiKey: "" });
  expect(await get()).toMatchObject({ apiKeySet: false });
  expect(loadConfig().ai.baseUrl).toBeUndefined();
  expect(loadConfig().ai.apiKey).toBeUndefined();
});

// ---------- reasoning effort ----------

// a `claude` that writes down the arguments the Agent SDK started it with, then fails
const argsDump = join(dir, "args.txt");
const argsClaude = join(dir, "claude-args");
writeFileSync(argsClaude, `#!/bin/sh\nfor a in "$@"; do echo "$a"; done > "${argsDump}"\nexit 1\n`);
chmodSync(argsClaude, 0o755);
const setEffort = (ai: Partial<ReturnType<typeof loadConfig>["ai"]>) =>
  saveConfig({ ...loadConfig(), ai: { ...loadConfig().ai, baseUrl: undefined, apiKey: undefined, classifyEffort: undefined, writeEffort: undefined, enabled: true, claudePath: argsClaude, ...ai } });
/** The value Claude Code got for `--effort`, or undefined when the SDK passed none. */
const effortArg = () => {
  const args = readFileSync(argsDump, "utf8").split("\n");
  // the SDK passes it as one argument, --effort=<level>
  const i = args.findIndex((a) => a === "--effort" || a.startsWith("--effort="));
  return i < 0 ? undefined : args[i] === "--effort" ? args[i + 1] : args[i].slice("--effort=".length);
};

test("query() gets the effort when one is set, and no effort option at Default", () => {
  const ask = { model: "claude-sonnet-5-5", system: "s", prompt: "p" };
  expect(claudeOptions({ ...ask, effort: "high" }, {}, null)).toMatchObject({ model: "claude-sonnet-5-5", effort: "high" });
  expect("effort" in claudeOptions(ask, {}, null)).toBe(false);
  expect("effort" in claudeOptions({ ...ask, effort: undefined }, {}, null)).toBe(false);
});

test("summaries and drafts run at the write effort, sorting at the sort effort", async () => {
  setEffort({ writeEffort: "high", classifyEffort: "low" });
  rmSync(argsDump, { force: true });
  await post("/api/ai/summarize", thread);
  expect(effortArg()).toBe("high");

  rmSync(argsDump, { force: true });
  await post("/api/ai/draft", { ...thread, instruction: "yes" });
  expect(effortArg()).toBe("high");

  rmSync(argsDump, { force: true });
  freshThread("t4");
  await classifyPending();
  expect(effortArg()).toBe("low");

  setEffort({ writeEffort: "max" });
  rmSync(argsDump, { force: true });
  await post("/api/ai/summarize", thread);
  expect(effortArg()).toBe("max");
});

test("at Default, Claude Code gets no --effort, as before the setting", async () => {
  setEffort({});
  rmSync(argsDump, { force: true });
  await post("/api/ai/summarize", thread);
  expect(readFileSync(argsDump, "utf8")).toContain("--model");
  expect(readFileSync(argsDump, "utf8")).not.toContain("effort");
  expect(effortArg()).toBeUndefined();
});

test("the effort reaches Claude Code on your own endpoint too", async () => {
  setEffort({ baseUrl: "http://127.0.0.1:9999", apiKey: seal("sk-mine"), writeEffort: "medium" });
  rmSync(argsDump, { force: true });
  await post("/api/ai/summarize", thread);
  expect(effortArg()).toBe("medium");
});

test("Settings save an effort per model, refuse unknown ones, and \"\" puts it back to Default", async () => {
  setEffort({});
  const put = (ai: unknown) => app.request("/api/settings", { method: "PUT", headers: { "x-tern": "1", "content-type": "application/json" }, body: JSON.stringify({ ai }) });
  expect((await put({ classifyEffort: "low", writeEffort: "xhigh" })).status).toBe(200);
  expect(loadConfig().ai).toMatchObject({ classifyEffort: "low", writeEffort: "xhigh" });
  expect((await put({ writeEffort: "turbo" })).status).toBe(400);
  expect((await put({ classifyEffort: 3 })).status).toBe(400);
  expect(loadConfig().ai.writeEffort).toBe("xhigh");
  // saving something else leaves the efforts alone
  await put({ writeModel: "claude-opus-5-5" });
  expect(loadConfig().ai).toMatchObject({ classifyEffort: "low", writeEffort: "xhigh" });
  await put({ classifyEffort: "", writeEffort: "" });
  expect(loadConfig().ai.classifyEffort).toBeUndefined();
  expect(loadConfig().ai.writeEffort).toBeUndefined();
  expect(readFileSync(join(dir, "config.json"), "utf8")).not.toContain("Effort");
});

// ---------- rate limits pause background sorting ----------

// A scripted Claude Code, speaking the messages the real one sends through the Agent SDK. On a 429 it
// reports each of its own retries as an `api_retry` (its wait, from the provider's retry-after), on a
// Claude login a rejected `rate_limit_event` with when the limit resets, and ends on an error result
// whose text has no time in it. Time is Bun's fake clock: nothing here sleeps.
type Reply =
  | "ok"
  | { retryMs?: number; resetsAt?: number; text?: string; status?: number };
const COOLING = "API Error: Request rejected (429) · All credentials for model claude-sonnet-5-5 are cooling down";
type Call = { model?: string; prompt: string; aborted: () => boolean; read: number };

function scriptClaude(replies: Reply[]) {
  const calls: Call[] = [];
  setQueryForTests((({ prompt, options }: { prompt: string; options: { model?: string; abortController?: AbortController } }) => {
    const reply = replies.shift() ?? "ok";
    const call: Call = { model: options.model, prompt, aborted: () => !!options.abortController?.signal.aborted, read: 0 };
    calls.push(call);
    const messages: unknown[] = [];
    if (reply === "ok") {
      const ids = [...prompt.matchAll(/<thread id="(t\d+)">/g)].map((m) => m[1]);
      const output = prompt.startsWith("Triage")
        ? { results: ids.map((id) => ({ id, category: "work", priority: 1, summary: "Sorted", needs_reply: false })) }
        : { summary: "A summary", actions: [] };
      messages.push({ type: "result", subtype: "success", is_error: false, result: "", structured_output: output });
    } else {
      // Claude Code would retry twice on your endpoint (CLAUDE_CODE_MAX_RETRIES=2) before giving up
      if (reply.retryMs !== undefined)
        for (let attempt = 1; attempt <= 2; attempt++)
          messages.push({ type: "system", subtype: "api_retry", attempt, max_retries: 2, retry_delay_ms: reply.retryMs, error_status: 429, error: "rate_limit" });
      if (reply.resetsAt !== undefined) messages.push({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: reply.resetsAt } });
      messages.push({ type: "result", subtype: "success", is_error: true, api_error_status: reply.status ?? 429, result: reply.text ?? COOLING });
    }
    return (async function* () {
      for (const m of messages) {
        if (call.aborted()) return;
        call.read++;
        yield m;
      }
    })();
  }) as unknown as Parameters<typeof setQueryForTests>[0]);
  return calls;
}

const sortWith = (classifyModel: string) =>
  saveConfig({ ...loadConfig(), ai: { ...loadConfig().ai, enabled: true, baseUrl: undefined, apiKey: undefined, classifyModel, claudePath: fakeClaude } });
const pending = () => db.unclassifiedThreads(20).map((t) => t.thread_id);
const quietly = <T>(fn: () => Promise<T>) => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  return fn().finally(() => log.mockRestore());
};
/** One sorting tick at `at`: what the sync loop does after each sync. */
const tickAt = (at: number) => {
  setSystemTime(new Date(at));
  return quietly(async () => void (await classifyPending()));
};

afterEach(() => {
  setQueryForTests();
  setSystemTime();
});

test("a 429 with a retry time holds every sorting tick back until then, then sorts the mail that waited", async () => {
  const T = Date.UTC(2030, 0, 7, 9, 0);
  setSystemTime(new Date(T));
  sortWith("claude-sonnet-5-5");
  freshThread("rl1");
  const calls = scriptClaude([{ retryMs: 5 * 60_000 }, "ok", "ok"]);

  await tickAt(T);
  expect(calls).toHaveLength(1);
  // Claude Code was stopped at its first retry, not left to wait out the rest
  expect(calls[0].aborted()).toBe(true);
  expect(calls[0].read).toBe(1);
  expect(aiStatus()).toMatchObject({ lastErrorCode: "rate_limited", sortPausedUntil: T + 5 * 60_000, busy: false });
  expect(pending()).toEqual(["rl1"]);

  // every 10 s tick for the next five minutes: Claude isn't asked, the thread stays queued
  for (let at = T + 10_000; at < T + 5 * 60_000; at += 10_000) await tickAt(at);
  expect(calls).toHaveLength(1);
  expect(pending()).toEqual(["rl1"]);

  // a summary on demand still runs meanwhile, and doesn't lift the pause
  const res = await post("/api/ai/summarize", thread);
  expect(res.status).toBe(200);
  expect(calls).toHaveLength(2);
  expect(aiStatus().sortPausedUntil).toBe(T + 5 * 60_000);

  await tickAt(T + 5 * 60_000);
  expect(calls).toHaveLength(3);
  expect(pending()).toEqual([]);
  expect(db.getThread("a", "rl1")?.thread.summary).toBe("Sorted");
  expect(aiStatus()).toMatchObject({ lastError: null, lastErrorCode: null, sortPausedUntil: null });
  // the configured model, Sonnet here, is what sorting asked for each time and is left as it was
  expect(calls.filter((c) => c.prompt.startsWith("Triage")).map((c) => c.model)).toEqual(["claude-sonnet-5-5", "claude-sonnet-5-5"]);
  expect(loadConfig().ai.classifyModel).toBe("claude-sonnet-5-5");
});

test("a limit that resets in hours pauses sorting, says so safely in the AI status, and recovers", async () => {
  const T = Date.UTC(2030, 2, 4, 9, 0);
  setSystemTime(new Date(T));
  sortWith("claude-sonnet-5-5");
  freshThread("rl2");
  const resets = T + 5 * 3600_000;
  // a Claude login: the reset comes as a rate_limit_event in epoch seconds, the error only as words
  const replies: Reply[] = [{ resetsAt: resets / 1000, text: "You've hit your limit · resets 2pm (UTC)" }, "ok", "ok"];
  const calls = scriptClaude(replies);

  await tickAt(T);
  expect(calls).toHaveLength(1);
  const shown = (await (await app.request("/api/ai/status", { headers: { "x-tern": "1" } })).json()) as { lastError: string; lastErrorCode: string; sortPausedUntil: number };
  expect(shown).toMatchObject({ lastErrorCode: "rate_limited", sortPausedUntil: resets });
  expect(shown.lastError).toContain("paused sorting new mail");
  expect(shown.lastError).not.toContain("hit your limit");

  // a summary that works doesn't hide the pause or end it
  expect((await post("/api/ai/summarize", thread)).status).toBe(200);
  expect(calls).toHaveLength(2);
  expect(aiStatus()).toMatchObject({ lastErrorCode: "rate_limited", sortPausedUntil: resets });

  for (const at of [T + 60_000, T + 3600_000, resets - 10_000]) await tickAt(at);
  expect(calls).toHaveLength(2);
  expect(pending()).toEqual(["rl2"]);

  await tickAt(resets);
  expect(calls).toHaveLength(3);
  expect(pending()).toEqual([]);
  expect(aiStatus()).toMatchObject({ lastError: null, lastErrorCode: null, sortPausedUntil: null });
});

test("a 429 with no usable retry time backs off longer each time instead of asking every tick", async () => {
  const T = Date.UTC(2030, 4, 6, 9, 0);
  setSystemTime(new Date(T));
  sortWith("claude-sonnet-5-5");
  freshThread("rl3");
  // no timing at all (the status alone says 429), a malformed one, then the plain cooling-down error
  const replies: Reply[] = [
    { text: "All credentials for model claude-sonnet-5-5 are cooling down" },
    { retryMs: Number.NaN },
    ...Array.from({ length: 5 }, () => ({})),
  ];
  const calls = scriptClaude(replies);

  // an hour of 10 s ticks
  for (let at = T; at < T + 3600_000; at += 10_000) await tickAt(at);
  // asked at 0, 1, 3, 7, 15 and 31 minutes: the wait doubles from a minute
  expect(calls).toHaveLength(6);
  expect(calls[1].aborted()).toBe(true);
  expect(aiStatus().lastErrorCode).toBe("rate_limited");
  expect(aiStatus().sortPausedUntil).toBe(T + 63 * 60_000);
  expect(pending()).toEqual(["rl3"]);

  // the wait stops growing at an hour, which then shows in the status too
  await tickAt(T + 63 * 60_000);
  expect(calls).toHaveLength(7);
  expect(aiStatus().sortPausedUntil).toBe(T + 123 * 60_000);
  expect(aiStatus().lastError).toContain("paused sorting new mail");

  // and once Claude answers, the mail that waited is sorted and the backoff starts over
  replies.push("ok");
  await tickAt(T + 123 * 60_000);
  expect(pending()).toEqual([]);
  expect(aiStatus().sortPausedUntil).toBeNull();
  expect(LONG_PAUSE).toBe(3600_000);
});

test("retry times in an error's own words are read when there, and refused when they make no sense", () => {
  const now = Date.UTC(2030, 6, 1, 12, 0);
  expect(retryAtFromText("Claude AI usage limit reached|1909224000", now)).toBe(1909224000_000);
  expect(retryAtFromText("429 Too Many Requests: retry after 120s", now)).toBe(now + 120_000);
  expect(retryAtFromText('{"error":{"retry_after":30}}', now)).toBe(now + 30_000);
  expect(retryAtFromText("Retry-After: 2 minutes", now)).toBe(now + 120_000);
  expect(retryAtFromText(COOLING, now)).toBeUndefined();
  expect(retryAtFromText("retry after soon", now)).toBeUndefined();
  // a reset already gone, or a year away, isn't a time to wait for as is
  expect(retryAtFromText("Claude AI usage limit reached|1700000000", now)).toBeUndefined();
  expect(retryAtFromText("retry after 31536000 seconds", now)).toBe(now + 8 * 86_400_000);
  setSystemTime(new Date(now));
  const err = explainAiError(new Error("Claude AI usage limit reached|1909224000"));
  expect(err.code).toBe("rate_limited");
  expect(err.retryAt).toBe(1909224000_000);
  expect(err.message).not.toContain("1909224000");
});

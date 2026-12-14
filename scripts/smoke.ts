import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { platformAsset } from "../src/server/update";

const binary = resolve(process.argv[2]);
const asset = platformAsset();
const release = basename(binary) !== "tern";
const sha = process.env.GITHUB_SHA ?? Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
assert.match(sha, /^[0-9a-f]{40}$/);
const checksums = release ? Bun.file(join(dirname(binary), "checksums.txt")) :
  `${createHash("sha256").update(await Bun.file(binary).bytes()).digest("hex")}  ${asset}\n`;
const build = release ? await Bun.file(join(dirname(binary), "build.json")).json() : { sha };
assert.equal(build.sha, sha);
const edge = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  fetch(req) {
    switch (new URL(req.url).pathname) {
      case `/${asset}`: return new Response(Bun.file(binary));
      case "/checksums.txt": return new Response(checksums);
      case "/build.json": return Response.json(build);
      default: return new Response(null, { status: 404 });
    }
  },
});

const home = mkdtempSync(join(tmpdir(), "tern-package-"));
const installed = join(home, ".local/bin/tern");
const finance = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 503 }) });
const env = {
  HOME: home, XDG_CONFIG_HOME: join(home, ".config"), TERN_HOME: join(home, "data"), TMPDIR: home,
  TERN_DOWNLOAD_URL: edge.url.href.replace(/\/$/, ""), TERN_SKIP_SETUP: "1", TERN_MONEY_NO_JOBS: "1",
  FLORIN_PORT: String(finance.port), PATH: join(home, ".local/bin"),
};
const options = { cwd: home, env, stderr: "inherit", stdout: "pipe", timeout: 30_000 } as const;
async function run(...cmd: string[]) {
  const child = Bun.spawn(cmd, { ...options, env: cmd[0] === "/bin/sh" ? { ...env, PATH: "/usr/bin:/bin" } : env });
  const output = await new Response(child.stdout).text();
  assert.equal(await child.exited, 0, output);
  return output;
}

try {
  await run("/bin/sh", resolve("install.sh"));
  const version = await run(installed, "version");
  assert(version.includes(sha.slice(0, 7)), version);
  assert.match(await run(installed, "update"), /up to date/);
  finance.stop(true);
  const app = Bun.spawn([installed, "serve", "--host", "127.0.0.1", "--port", "0"], options);
  try {
    let log = "";
    for await (const chunk of app.stdout) {
      log += Buffer.from(chunk).toString();
      if (/tern listening on http:\/\/127\.0\.0\.1:\d+\n/.test(log)) break;
    }
    const url = log.match(/tern listening on (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    assert(url, `Tern did not start: ${log}`);
    const manifest = Bun.file("dist/phone-update/manifest.json");
    const phone = await (await fetch(`${url}/api/app`)).json();
    if (await manifest.exists()) {
      const { id, runtimeVersion, createdAt } = await manifest.json();
      assert.deepEqual(phone.update, { id, runtimeVersion, createdAt });
    } else assert.equal(phone.update, null);
    const notices = await (await fetch(`${url}/THIRD_PARTY_NOTICES.txt`)).text();
    for (const notice of ["Copyright (c) 2026 wynn", "Geist Project Authors", "Source Serif 4 Project Authors", "SIL OPEN FONT LICENSE", "drizzle-orm", "@modelcontextprotocol/sdk"]) {
      assert(notices.includes(notice), `Missing notice: ${notice}`);
    }
    const headers = new Headers({ "X-Tern": "1", "Content-Type": "application/json" });
    const status = `${url}/api/money/status`;
    const first = await fetch(status, { headers });
    const pending = await first.json();
    assert.equal(pending.state, "unlinked", JSON.stringify(pending));
    headers.set("Cookie", first.headers.get("set-cookie")!.split(";")[0]);
    await run(installed, "money", "approve", pending.code, "Package test");
    const linked = await (await fetch(status, { headers })).json();
    assert.equal(linked.role, "ledger");
    const post = (route: string, operation = {}) => fetch(`${url}/api/money/${route}`, {
      method: "POST", headers, body: JSON.stringify({ context: linked.context, ...operation }),
    });
    const html = await (await post("app")).text();
    assert(html === await Bun.file("dist/money/money.html").text(), "Embedded Money app differs from this build");
    const settings = await (await post("operation", { method: "GET", path: "/settings" })).json();
    assert.match(settings.currency, /^[A-Z]{3}$/);
    const listener = `http://127.0.0.1:${env.FLORIN_PORT}`;
    assert.equal((await fetch(`${listener}/mcp`, { method: "POST" })).status, 401);
    assert.equal((await fetch(`${listener}/api/session`)).status, 404);
    console.log(`Installed ${version.trim()}: update check, notices, Money app, ledger and finance listener passed`);
  } finally {
    app.kill();
    await app.exited;
  }
} finally {
  finance.stop(true);
  edge.stop(true);
  rmSync(home, { recursive: true, force: true });
}

import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import { request } from "node:http"
import { join } from "node:path"

const home = process.env.FLORIN_HOME
assert.equal(home, join(process.env.RUNNER_TEMP, "florin"))
const socketPath = join(home, "tern/service.sock")
const client = randomBytes(32).toString("base64url")
const cli = (...args) =>
  execFileSync(process.execPath, [".output/cli.mjs", ...args], {
    encoding: "utf8",
    stdio: "pipe",
  }).trim()

async function money(op, context) {
  const req = request({
    socketPath,
    path: "/tern/v1",
    method: "POST",
    headers: { "content-type": "application/json" },
  })
  req.end(JSON.stringify({ client, op, context }))
  const [response] = await once(req, "response")
  assert.equal(response.statusCode, 200)
  const chunks = []
  for await (const chunk of response) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString("utf8"))
}

const token = cli("token", "Money smoke test")
const { code, state } = await money("status")
assert.equal(state, "unlinked")
assert.equal(cli("tern", "approve", code), "linked")
const { context, sha256 } = await money("status")
assert.ok(context)
const { html } = await money("asset", context)
assert.equal(createHash("sha256").update(html).digest("hex"), sha256)
const response = await fetch(
  `http://127.0.0.1:${process.env.FLORIN_PORT}/mcp`,
  {
    method: "POST",
    redirect: "error",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }
)
assert.ok((await response.json()).result.tools.length)
assert.ok(
  (await money("status")).context === context,
  "MCP discovery dropped the active Money editor"
)
assert.equal(cli("tern", "revoke", code), "revoked")
assert.deepEqual(await money("asset", context), { state: "revoked" })

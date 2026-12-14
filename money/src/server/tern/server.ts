import { createHash } from "node:crypto"
import { once } from "node:events"
import { lstatSync, readFileSync, unlinkSync } from "node:fs"
import { createServer } from "node:http"
import { connect } from "node:net"
import { join } from "node:path"
import { z } from "zod"
import { searchTransactionsForTern } from "../data/tern-transactions"
import { db } from "../db"
import { ledgerRequest } from "./ledger"
import type { IncomingMessage, ServerResponse } from "node:http"
import { Links, ternDirectory } from "./links"

const client = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/)
const context = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const operation = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("status"), client }),
  z.strictObject({ op: z.literal("asset"), client, context }),
  z.strictObject({
    op: z.literal("revoke"),
    client,
    context: context.optional(),
  }),
  z.strictObject({
    op: z.literal("search"),
    client,
    context,
    q: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    op: z.literal("request"),
    client,
    context,
    method: z.enum(["GET", "POST", "PATCH", "PUT", "DELETE"]),
    path: z.string().max(4096),
    body: z.unknown().optional(),
  }),
])

type Asset = { html: string; sha256: string }

function run(links: Links, op: z.infer<typeof operation>, asset: Asset) {
  if (op.op === "status") {
    const status = links.status(op.client)
    return status.state === "linked"
      ? { ...status, sha256: asset.sha256 }
      : status
  }
  if (op.op === "revoke") return links.revoke(op.client, op.context)
  const access = links.check(op.client, op.context)
  if (access.state !== "linked") return access
  if (op.op === "asset") return { ...access, ...asset }
  if (op.op === "search")
    return { ...access, items: searchTransactionsForTern(db(), op.q, 10) }
  return { ...access, ...ledgerRequest(op.method, op.path, op.body) }
}

// SQLite can reuse the highest deleted rowid. Even the creation timestamp
// and all visible fields can be identical. Watch actual inserts (including
// generated transfer legs), not just POSTs or user-visible Activity entries.
// This single counter and high-water mark are connection-local, roll back
// with failed writes and disappear at shutdown. No persistent schema change.
function watchTransactionIds() {
  const sql = db().$client
  sql.exec(`
    CREATE TEMP TABLE IF NOT EXISTS tern_generation AS
      SELECT coalesce(max(id), 0) AS highest, 0 AS generation FROM main.transactions;
    CREATE TEMP TRIGGER IF NOT EXISTS tern_insertion AFTER INSERT ON main.transactions BEGIN
      UPDATE tern_generation SET generation = generation + (NEW.id <= highest),
                                 highest = max(highest, NEW.id);
    END;
  `)
  const query = sql.prepare(
    "SELECT generation, data_version FROM tern_generation, pragma_data_version"
  )
  let previous = query.get()!
  return () => {
    if (db().$client !== sql) throw new Error("Florin home changed")
    const current = query.get()!
    const external = current.data_version !== previous.data_version
    if (external)
      sql.exec(`UPDATE tern_generation SET highest = max(highest,
      (SELECT coalesce(max(id), 0) FROM main.transactions))`)
    const changed = external || current.generation !== previous.generation
    previous = current
    return changed
  }
}

const limit = 64 * 1024
async function readOperation(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    length += chunk.length
    if (length > limit) return
    chunks.push(chunk)
  }
  const json: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"))
  return operation.safeParse(json).data
}

function send(
  res: ServerResponse,
  status: number,
  body: unknown = { state: "unavailable" }
) {
  const json = JSON.stringify(body)
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  })
  res.end(json)
}

function moneyServer(links: Links, asset: Asset) {
  const idsChanged = watchTransactionIds()
  return createServer(
    { requestTimeout: 5000, headersTimeout: 5000 },
    async (req, res) => {
      const h = req.headers
      if (
        req.method !== "POST" ||
        req.url !== "/tern/v1" ||
        req.socket.remoteAddress !== undefined ||
        h.origin !== undefined ||
        h.cookie !== undefined ||
        h["sec-fetch-site"] !== undefined ||
        h.authorization !== undefined
      )
        return send(res, 403)
      if (
        h["content-type"]?.split(";")[0] !== "application/json" ||
        Number(h["content-length"]) > limit
      )
        return send(res, 400)
      try {
        const op = await readOperation(req)
        if (!op) return send(res, 400)
        // BEGIN IMMEDIATE covers validation and use, so even an external
        // writer can't replace a selected row between the check and PATCH.
        const result = links.locked(() =>
          db().transaction(() => {
            if (idsChanged()) links.invalidateViews()
            return run(links, op, asset)
          })
        )
        send(res, 200, result)
      } catch (error) {
        send(res, error instanceof SyntaxError ? 400 : 500)
      }
    }
  )
}

async function clearStaleSocket(path: string) {
  const prior = lstatSync(path, { throwIfNoEntry: false })
  if (!prior) return
  if (!prior.isSocket() || prior.uid !== process.getuid?.())
    throw new Error("Unexpected Tern socket path")
  const socket = connect(path)
  try {
    await once(socket, "connect")
    throw new Error("Another Florin service is running")
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code !== "ECONNREFUSED" ||
      lstatSync(path).ino !== prior.ino
    )
      throw error
    unlinkSync(path)
  } finally {
    socket.destroy()
  }
}

export async function startMoney(assetPath: string) {
  const html = readFileSync(assetPath, "utf8")
  if (!html || Buffer.byteLength(html) > 8 * 1024 * 1024)
    throw new Error("Invalid Money asset")
  const path = join(ternDirectory(), "service.sock")
  if (Buffer.byteLength(path) > 103)
    throw new Error("Tern socket path too long")
  await clearStaleSocket(path)
  const links = new Links()
  try {
    const sha256 = createHash("sha256").update(html).digest("hex")
    const server = moneyServer(links, { html, sha256 })
    server.listen(path)
    await once(server, "listening")
    server.once("close", () => links.close())
    return server
  } catch (error) {
    links.close()
    throw error
  }
}

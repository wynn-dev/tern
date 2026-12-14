import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import { lstatSync, writeFileSync } from "node:fs"
import { request as post } from "node:http"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { databasePath } from "@/server/config"
import { db, schema } from "@/server/db"
import { afterAll, beforeAll, expect, test, vi } from "vitest"
import { useTempHome } from "./setup"
import {
  createAccount,
  createMcpToken,
  createTransaction,
  getTransaction,
  listActivity,
  listMcpTokens,
  thisMonth,
  today,
} from "@/server/data"
import { Links } from "@/server/tern/links"
import { startMoney } from "@/server/tern/server"
import { handleMcpRequest } from "@/server/mcp/http"
import type { IncomingMessage } from "node:http"

const home = useTempHome()
const html = "<!doctype html><title>Money</title>"
const sha256 = createHash("sha256").update(html).digest("hex")
const client = () => randomBytes(32).toString("base64url")
let links: Links
let server: Awaited<ReturnType<typeof startMoney>>
let assetPath: string
let socketPath: string
beforeAll(async () => {
  assetPath = join(home.dir, "money.html")
  socketPath = join(home.dir, "tern/service.sock")
  writeFileSync(assetPath, html)
  server = await startMoney(assetPath)
  links = new Links()
})
afterAll(async () => {
  links.close()
  await server[Symbol.asyncDispose]()
})

async function call(
  input: unknown,
  headers: Record<string, string> = {},
  path = "/tern/v1"
) {
  const request = post({
    agent: false,
    socketPath,
    path,
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
  })
  request.end(JSON.stringify(input))
  const [response] = (await once(request, "response")) as [IncomingMessage]
  let json = ""
  for await (const part of response as AsyncIterable<Buffer>)
    json += part.toString("utf8")
  expect(response.headers["cache-control"]).toBe("no-store")
  return {
    status: response.statusCode,
    result: JSON.parse(json) as {
      state: string
      code?: string
      context?: string
      items?: unknown[]
      status?: number
      data?: unknown
    },
  }
}

async function approve(id: string) {
  const status = { op: "status", client: id }
  const { code } = (await call(status)).result
  expect(links.owner("list")).toContain(code)
  expect(links.owner("approve", code)).toBe("linked")
  expect(links.owner("approve", code)).toBeUndefined()
  const { context } = (await call(status)).result
  expect(context).toBeTruthy()
  expect((await call(status)).result).toEqual({
    state: "linked",
    context,
    sha256,
  })
  return { context, code }
}

test("only the configured service can ask; browser credentials and HTTP approvals are rejected", async () => {
  expect(lstatSync(join(home.dir, "tern")).mode & 0o777).toBe(0o700)
  expect(lstatSync(socketPath).isSocket()).toBe(true)
  await expect(startMoney(assetPath)).rejects.toThrow("Another Florin")
  const status = { op: "status", client: client() }
  const rejected: Record<string, string>[] = [
    { authorization: "" },
    { authorization: `Bearer ${client()}` },
    { origin: "http://localhost" },
    { cookie: "session=demo" },
    { "sec-fetch-site": "same-origin" },
  ]
  for (const headers of rejected)
    expect((await call(status, headers)).status).toBe(403)
  for (const path of ["/tern", "/tern/v2", "/tern/v1?q=private"])
    expect((await call(status, {}, path)).status).toBe(403)
  expect((await call({ ...status, op: "approve" })).status).toBe(400)
  expect((await call({ ...status, owner: "other" })).status).toBe(400)
  expect((await call({ ...status, client: "a".repeat(66000) })).status).toBe(
    400
  )
  expect(links.owner("list")).toBe("")
})

test("logout or unpair cancels pending approval without minting another code", async () => {
  const id = client()
  const before = links.owner("list")
  const pending = (await call({ op: "status", client: id })).result
  expect((await call({ op: "revoke", client: id })).result).toEqual({
    state: "revoked",
  })
  expect(links.owner("approve", pending.code)).toBeUndefined()
  expect(links.owner("list")).toBe(before)
  const next = (await call({ op: "status", client: id })).result
  expect(next.state).toBe("revoked")
  expect(next.code).not.toBe(pending.code)
})

test("pending approvals expire; restart keeps the grant but retires the old view; offline revoke survives restart", async () => {
  const id = client()
  const pending = (await call({ op: "status", client: id })).result
  expect(pending.state).toBe("unlinked")
  try {
    vi.setSystemTime(new Date(Date.now() + 301000))
    expect(links.owner("approve", pending.code)).toBeUndefined()
    const { context, code } = await approve(id)
    expect(code).not.toBe(pending.code)
    const request = { op: "asset", client: id, context }
    expect((await call(request)).result).toEqual({
      state: "linked",
      context,
      sha256,
      html,
    })
    await server[Symbol.asyncDispose]()
    server = await startMoney(assetPath)
    expect((await call(request)).result).toEqual({ state: "revoked" })
    const fresh = (await call({ op: "status", client: id })).result
    expect(fresh.state).toBe("linked")
    expect(fresh.context).not.toBe(context)
    await server[Symbol.asyncDispose]()
    expect(links.owner("revoke", code)).toBe("revoked")
    server = await startMoney(assetPath)
    expect((await call({ ...request, context: fresh.context })).result).toEqual(
      { state: "revoked" }
    )
    expect((await call({ op: "status", client: id })).result.state).not.toBe(
      "linked"
    )
  } finally {
    vi.useRealTimers()
  }
})

test("first MCP read and token timestamp refresh retain the open view", async () => {
  const id = client()
  const { context } = await approve(id)
  const { token } = createMcpToken("person", "Desktop")
  try {
    for (const time of [Date.now(), Date.now() + 61_000]) {
      vi.setSystemTime(new Date(time))
      const response = await handleMcpRequest(
        new Request("http://localhost/mcp", {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        })
      )
      expect(response.status).toBe(200)
      expect(listMcpTokens()[0].lastUsedAt).toBe(new Date(time).toISOString())
      expect((await call({ op: "status", client: id })).result.context).toBe(
        context
      )
    }
  } finally {
    vi.useRealTimers()
  }
})

test("one owner approval per client, exact search to same-ledger edit and revoke", async () => {
  const { id: accountId } = createAccount("person", {
    name: "Demo",
    type: "cash",
  })
  const { id } = createTransaction("person", {
    accountId,
    date: today(),
    amount: -953,
    payeeName: "Planning workshop",
    notes: "Not in grouped search",
  })
  const browser = client(),
    phone = client()
  const { context, code } = await approve(browser)
  const search = { op: "search", client: browser, context, q: " planning " }
  const request = {
    op: "request",
    client: browser,
    context,
    method: "GET",
    path: `/api/transactions/${id}`,
  }
  const edit = { ...request, method: "PATCH", body: { amount: -1234 } }
  const count = listActivity().total
  expect((await call({ ...search, client: phone })).result).toEqual({
    state: "unlinked",
  })
  expect((await call({ ...edit, client: phone })).result).toEqual({
    state: "unlinked",
  })
  expect((await call(search)).result.items).toEqual([
    {
      kind: "transaction",
      id,
      title: "Planning workshop",
      date: today(),
      amount: -953,
      currency: "EUR",
    },
  ])
  expect((await call(request)).result.data).toMatchObject({ id, amount: -953 })
  expect(listActivity().total).toBe(count)
  expect((await call(edit)).result.data).toMatchObject({ id, amount: -1234 })
  expect(getTransaction(id).amount).toBe(-1234)
  const device = await approve(phone)
  expect((await call({ ...search, client: phone })).result).toEqual({
    state: "revoked",
  })
  expect(links.owner("revoke", code)).toBe("revoked")
  for (const op of [search, request, { ...edit, body: { amount: -999 } }])
    expect((await call(op)).result).toEqual({ state: "revoked" })
  expect(
    (await call({ ...search, client: phone, context: device.context })).result
      .items
  ).toMatchObject([{ id, amount: -1234 }])
  const next = await approve(browser)
  expect(next.context).not.toBe(context)
  expect((await call(search)).result).toEqual({ state: "revoked" })
  await call({ op: "revoke", client: browser, context })
  expect(
    (await call({ ...request, context: next.context })).result.status
  ).toBe(200)
  await call({ op: "revoke", client: browser, context: next.context })
  expect((await call({ ...request, context: next.context })).result).toEqual({
    state: "revoked",
  })
  const live = { ...request, client: phone, context: device.context }
  expect((await call({ ...live, method: "DELETE" })).result.status).toBe(204)
  expect((await call(live)).result.status).toBe(404)
  expect(
    (await call({ ...search, client: phone, context: device.context })).result
      .items
  ).toEqual([])
  await call({ op: "revoke", client: phone })
  expect(
    (await call({ ...request, client: phone, context: device.context })).result
  ).toEqual({ state: "revoked" })
})

test("SQLite reusing the highest ID invalidates existing previews even for identical replacements", async () => {
  const { id: accountId } = createAccount("person", {
    name: "Preview",
    type: "cash",
  })
  const body = {
    accountId,
    date: today(),
    amount: -4242,
    payeeName: "Reused entry",
  }
  const { id, payeeId } = createTransaction("person", body)
  const browser = client(),
    phone = client()
  const { context } = await approve(browser)
  const other = await approve(phone)
  const search = { op: "search", client: browser, context, q: "Reused entry" }
  const selected = (await call(search)).result.items
  const preview = {
    op: "request",
    client: browser,
    context,
    method: "GET",
    path: `/api/transactions/${id}`,
  }
  const editor = { ...preview, client: phone, context: other.context }
  expect((await call(preview)).result.data).toMatchObject({
    id,
    amount: body.amount,
  })
  expect((await call({ ...editor, method: "DELETE" })).result.status).toBe(204)
  expect((await call(preview)).result.status).toBe(404)
  const replacement = await call({
    ...editor,
    method: "POST",
    path: "/api/transactions",
    body,
  })
  const next = (replacement.result.data as { id: number }).id
  expect(next).toBeGreaterThan(id)
  expect((await call(preview)).result.status).toBe(404)
  expect(
    (
      await call({
        ...preview,
        path: `/api/transactions?transactionId=${id}&limit=1`,
      })
    ).result.data
  ).toMatchObject({ items: [], total: 0 })
  expect(
    (await call({ ...preview, method: "PATCH", body: { amount: -999 } })).result
      .status
  ).toBe(404)
  expect(getTransaction(next).amount).toBe(body.amount)
  expect(
    (
      await call({
        ...editor,
        method: "DELETE",
        path: `/api/transactions/${next}`,
      })
    ).result.status
  ).toBe(204)
  db()
    .insert(schema.transactions)
    .values({ id, accountId, payeeId, date: body.date, amount: body.amount })
    .run()
  const stale = await call({
    ...preview,
    method: "PATCH",
    body: { amount: -999 },
  })
  expect(getTransaction(id).amount).toBe(body.amount)
  expect(stale.result).toEqual({ state: "revoked" })
  for (const op of [
    search,
    preview,
    editor,
    { ...preview, path: `/api/transactions?transactionId=${id}&limit=1` },
    {
      ...preview,
      method: "PATCH",
      path: "/api/transactions",
      body: { ids: [id], patch: { amount: -999 } },
    },
    { ...preview, method: "DELETE" },
  ])
    expect((await call(op)).result).toEqual({ state: "revoked" })
  const current = (await call({ op: "status", client: browser })).result
  expect(current.state).toBe("linked")
  expect(current.context).not.toBe(context)
  expect(
    (await call({ ...search, context: current.context })).result.items
  ).toEqual(selected)
  const fresh = { ...preview, context: current.context }
  expect((await call(fresh)).result.data).toMatchObject({
    id,
    amount: body.amount,
  })
  expect(
    (await call({ ...fresh, method: "PATCH", body: { amount: -500 } })).result
      .status
  ).toBe(200)
  expect(getTransaction(id).amount).toBe(-500)
})

test("an identical replacement on another connection also invalidates a preview", async () => {
  const { id: accountId } = createAccount("person", {
    name: "External",
    type: "cash",
  })
  const { id } = createTransaction("person", {
    accountId,
    date: today(),
    amount: -375,
  })
  const browser = client()
  const { context } = await approve(browser)
  const preview = {
    op: "request",
    client: browser,
    context,
    method: "GET",
    path: `/api/transactions/${id}`,
  }
  expect((await call(preview)).result.status).toBe(200)
  const writer = new DatabaseSync(databasePath())
  try {
    writer.exec("BEGIN IMMEDIATE")
    const row = writer
      .prepare("SELECT * FROM transactions WHERE id = ?")
      .get(id)!
    writer.prepare("DELETE FROM transactions WHERE id = ?").run(id)
    const values = Object.values(row)
    writer
      .prepare(
        `INSERT INTO transactions VALUES (${values.map(() => "?").join(",")})`
      )
      .run(...values)
    writer.exec("COMMIT")
  } finally {
    writer.close()
  }
  const stale = await call({
    ...preview,
    method: "PATCH",
    body: { amount: -888 },
  })
  expect(stale.result).toEqual({ state: "revoked" })
  expect(getTransaction(id).amount).toBe(-375)
  expect((await call({ op: "status", client: browser })).result.state).toBe(
    "linked"
  )
})

test("a revoke during upload prevents the pending write", async () => {
  const id = client()
  const { context, code } = await approve(id)
  const before = listActivity().total
  const req = post({
    agent: false,
    socketPath,
    path: "/tern/v1",
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
  })
  const received = once(server, "request")
  const response = once(req, "response")
  req.write("{")
  await received
  expect(links.owner("revoke", code)).toBe("revoked")
  req.end(
    JSON.stringify({
      op: "request",
      client: id,
      context,
      method: "POST",
      path: "/api/accounts",
      body: { name: "Cancelled", type: "cash" },
    }).slice(1)
  )
  const [res] = await response
  let json = ""
  for await (const part of res as AsyncIterable<Buffer>)
    json += part.toString("utf8")
  expect(JSON.parse(json)).toEqual({ state: "revoked" })
  expect(listActivity().total).toBe(before)
})

test("only bounded data calls, never provider/admin calls, URLs or browser-chosen clients", async () => {
  const id = client()
  const { context } = await approve(id)
  const base = { op: "request", client: id, context, method: "GET" }
  for (const path of [
    "/api/settings",
    "/api/attention",
    "/api/accounts",
    "/api/activity",
    "/api/categories",
    "/api/payees",
    "/api/rules",
    "/api/subscriptions",
    `/api/budget/${thisMonth()}`,
    "/api/transactions?limit=1",
    "/api/reports/spending",
    "/api/reports/net-worth",
    "/api/reports/cash-flow",
    "/api/reports/spending-by-day",
    "/api/reports/income-expenses",
  ]) {
    expect((await call({ ...base, path })).result.status, path).toBe(200)
  }
  for (const path of [
    "/api/jobs",
    "/api/session",
    "/api/password",
    "/api/update",
    "/api/connections/snaptrade",
    "/api/mcp-tokens",
    "/api/export/database",
    "/api/accounts/1/import",
    "/api/transactions/../settings",
    "https://example.invalid/api/accounts",
    "/api/setup",
    "/api/%61ccounts",
    "/api/transactions/:id",
  ]) {
    expect((await call({ ...base, path })).result.status, path).toBe(404)
  }
  expect(
    (
      await call({
        ...base,
        path: "/api/settings",
        method: "PATCH",
        body: { publicUrl: "https://example.invalid" },
      })
    ).result.status
  ).toBe(404)
  expect(
    (await call({ ...base, path: "/api/accounts", headers: {} })).status
  ).toBe(400)
  for (const path of [
    "/api/transactions?limit=1&limit=2",
    "/api/transactions?transactionId=",
    "/api/accounts?owner=other",
    "/api/reports/spending?redirect=https%3A%2F%2Fexample.invalid",
  ]) {
    expect((await call({ ...base, path })).result.status, path).toBe(400)
  }
  expect(
    (await call({ ...base, path: "/api/accounts", body: {} })).result.status
  ).toBe(400)
  for (const q of [" ", "x".repeat(201)])
    expect((await call({ op: "search", client: id, context, q })).status).toBe(
      400
    )
})

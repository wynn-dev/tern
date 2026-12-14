import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { afterEach, expect, test, vi } from "vitest"
import {
  connectionRows,
  runConnections,
  runnableSyncs,
  syncSummary,
} from "@/components/sync-status"
import { queries } from "@/lib/api"

const synced = "2026-12-01T10:00:00Z"
const first = { id: 1, name: "Alpha", lastSyncAt: synced, lastError: null }
const second = { ...first, id: 2, name: "Beta", lastSyncAt: null }
const snaptrade = {
  configured: true,
  accounts: [first, second],
  lastSyncAt: synced,
  lastError: null,
  running: false,
}
const ibkr = {
  configured: true,
  lastPullAt: synced,
  lastError: null,
  running: false,
  nextPullAllowedAt: null,
}
const link = {
  id: 90,
  bank: "Demo",
  state: "active" as const,
  validUntil: null,
  daysLeft: 30,
  lastSyncAt: synced,
  lastError: null,
  syncing: false,
}

afterEach(() => vi.unstubAllGlobals())

test("an unsynced brokerage never displays another account's success", () => {
  const rows = connectionRows(null, null, snaptrade, "/")
  expect(rows.map((row) => row.lastSyncAt)).toEqual([synced, null])
  expect(syncSummary(rows)?.text).toBe("Not synced yet")
})

test("Find skips pending, running, cooling down and person-only actions", () => {
  const rows = connectionRows(
    {
      links: [
        { ...link, state: "revoked" },
        { ...link, id: 91, state: "expired" },
        { ...link, id: 92, state: "expiring", daysLeft: 4 },
        { ...link, id: 93, syncing: true },
        { ...link, id: 94 },
      ],
    },
    { ...ibkr, nextPullAllowedAt: new Date(Date.now() + 60_000).toISOString() },
    { ...snaptrade, running: true },
    "/",
    new Set(["bank-94"])
  )
  expect(runnableSyncs(rows)).toEqual([])
  const broken = { ...second, lastError: "Reconnect in SnapTrade" }
  const status = { ...snaptrade, accounts: [broken] }
  expect(runnableSyncs(connectionRows(null, null, status, "/"))).toEqual([])
  const mixed = { ...status, accounts: [broken, first] }
  expect(
    runnableSyncs(connectionRows(null, null, mixed, "/")).map((row) => row.key)
  ).toEqual(["snaptrade-1"])
})

test("one provider run updates mounted balances and invalidates account data even when a bank fails", async () => {
  const client = new QueryClient()
  const accountKey = queries.accounts().queryKey
  client.setQueryData(["accounts"], [{ id: 2, balance: 180000 }])
  const dependent = [
    ["accounts", 2],
    ["accounts", 2, "values"],
    ["accounts", 2, "holdings"],
    ["accounts", 2, "balances"],
    ["reports", "net-worth"],
    ["transactions", "list"],
    ["budget"],
    ["attention"],
    ["connections", "snaptrade"],
    ["connections", "ibkr"],
    ["enable-banking", "links"],
  ]
  for (const key of dependent) client.setQueryData(key, [])
  const posts: string[] = []
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(path)
      if (path.endsWith("/90/sync"))
        return Response.json({ error: "Bank unavailable" }, { status: 503 })
      return Response.json({})
    }
    expect(path).toBe("/api/accounts")
    return Response.json([{ id: 2, balance: 210000 }])
  })
  const observer = new QueryObserver(client, {
    ...queries.accounts(),
    staleTime: Infinity,
  })
  const unsubscribe = observer.subscribe(() => {})
  const rows = connectionRows(
    { links: [link, { ...link, id: 94 }] },
    ibkr,
    snaptrade,
    "/accounts"
  )
  await expect(runConnections(client, runnableSyncs(rows))).rejects.toThrow(
    "Bank unavailable"
  )
  expect(posts).toEqual([
    "/api/connections/enable-banking/links/90/sync",
    "/api/connections/enable-banking/links/94/sync",
    "/api/connections/ibkr/pull",
    "/api/connections/snaptrade/sync",
  ])
  expect(client.getQueryData(accountKey)?.[0].balance).toBe(210000)
  for (const key of dependent)
    expect(client.getQueryState(key)?.isInvalidated).toBe(true)
  unsubscribe()
  client.clear()
})

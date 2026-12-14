import { describe, expect, test } from "vitest"
import {
  allocation,
  inRange,
  movement,
  position,
  snaptradeAccountState,
} from "@/components/accounts/presentation"
import { validateAccountSearch } from "@/components/accounts/search"
import type { Holding } from "@/shared/types"
import type { SnapTradeLinked, SnapTradeStatus } from "@/shared/snaptrade"

describe("accounts at a glance", () => {
  test("separates unavailable rates from zero and leaves closed accounts out", () => {
    const missing = { closed: false, budgetBalance: null }
    expect(position([missing])).toEqual({ value: null, missing: 1 })
    expect(
      position([
        missing,
        { closed: false, budgetBalance: 240 },
        { closed: false, budgetBalance: -240 },
        { closed: true, budgetBalance: 500 },
      ])
    ).toEqual({ value: 0, missing: 1 })
  })
  test("restores comparison and register without accepting a different account", () => {
    const result = validateAccountSearch({
      historyRange: "1M",
      opening: "2026-11-28",
      closing: "2026-12-05",
      accountView: "activity",
      asset: "invalid",
      register: {
        accountId: 99,
        accountIds: [9],
        from: "2026-11-29",
        to: "2026-12-05",
        categoryIds: [5],
      },
    })
    expect(result).toEqual({
      historyRange: "1M",
      opening: "2026-11-28",
      closing: "2026-12-05",
      accountView: "activity",
      register: { from: "2026-11-29", to: "2026-12-05", categoryIds: [5] },
    })
  })
  test("compares only observations in the window, clamped to leap day", () => {
    const points = ["2024-02-28", "2024-02-29", "2024-03-31", "2024-04-01"].map(
      (date) => ({ date, value: 0 })
    )
    expect(inRange(points, "1M", "2024-03-31")).toEqual(points.slice(1, 3))
    expect(inRange(points, "YTD", "2025-01-01")).toEqual([])
  })
  test("drills through after the opening close, avoiding misleading percentages", () => {
    const start = { date: "2025-12-31", value: -800 }
    expect(movement(start, start)).toBeNull()
    expect(movement(start, { date: "2026-01-07", value: -170 })).toEqual({
      change: 630,
      share: null,
      entries: { from: "2026-01-01", to: "2026-01-07" },
    })
  })
  test("keeps signed exposures; no weights against a missing common date or zero net", () => {
    const stock: Holding = {
      symbol: "ABC",
      name: "ABC",
      value: 125,
      currency: "USD",
      quantity: 1,
      price: 1.25,
      costBasis: null,
      unrealizedPnl: null,
      asOf: "2026-01-01",
      assetClass: "stock",
    }
    const short = { ...stock, symbol: "DEF", value: -25 }
    expect(allocation([stock, short]).weight(short)).toBe(-0.25)
    expect(
      allocation([stock, { ...short, value: -125 }]).weight(stock)
    ).toBeNull()
    expect(
      allocation([stock, { ...short, asOf: "2026-01-02" }]).weight(stock)
    ).toBeNull()
  })
  test("keeps each broker's success and error independent", () => {
    const linked: SnapTradeLinked = {
      id: 1,
      name: "Schwab",
      currency: "USD",
      externalId: "one",
      value: null,
      asOf: null,
      lastSyncAt: null,
      lastError: "Not available",
    }
    const synced = "2026-05-01T10:00:00Z"
    const status: SnapTradeStatus = {
      configured: true,
      keys: { set: true, setAt: null },
      running: false,
      lastSyncAt: synced,
      lastError: "One error",
      accounts: [
        linked,
        {
          ...linked,
          id: 2,
          name: "tastytrade",
          externalId: "two",
          lastError: null,
          lastSyncAt: synced,
        },
      ],
    }
    expect(snaptradeAccountState(status, 1)).toEqual({
      lastSyncAt: null,
      lastError: linked.lastError,
    })
    expect(snaptradeAccountState(status, 2)).toEqual({
      lastSyncAt: synced,
      lastError: null,
    })
  })
})

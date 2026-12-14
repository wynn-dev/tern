import { QueryClient } from "@tanstack/react-query"
import { describe, expect, test } from "vitest"
import {
  combinedTotal,
  currencyChoices,
  dayWeight,
  renewalSummary,
  renewalsBetween,
  scaleOf,
  shortDate,
} from "@/components/subscriptions/parts"
import { invalidateAfterEdit } from "@/components/transactions/queries"
import { queries } from "@/lib/api"
import type { Subscription, Subscriptions } from "@/shared/subscriptions"

let nextId = 1
function sub(fields: Partial<Subscription>): Subscription {
  return {
    id: nextId++,
    name: "Plan",
    amount: 1000,
    currency: "EUR",
    cadence: "monthly",
    anchor: "2026-01-31",
    nextRenewal: "2026-12-31",
    active: true,
    source: "manual",
    accountName: null,
    charges: [],
    ...fields,
  }
}

function data(fields: Partial<Subscriptions>): Subscriptions {
  return {
    today: "2026-12-12",
    currency: "EUR",
    subscriptions: [],
    suggestions: [],
    totals: [],
    ...fields,
  }
}

describe("the strip's expected charges", () => {
  test("roll month ends forward across the new year, active only", () => {
    const news = sub({ name: "News" })
    const stopped = sub({ name: "Old", active: false })
    expect(
      renewalsBetween([news, stopped], "2026-12-12", "2027-03-31").map(
        (r) => r.date
      )
    ).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"])
  })

  test("a charge already cleared today isn't expected again", () => {
    // The server moved the next renewal past today after the charge posted.
    const paid = sub({ anchor: "2026-11-12", nextRenewal: "2027-01-12" })
    expect(
      renewalsBetween([paid], "2026-12-12", "2027-01-31").map((r) => r.date)
    ).toEqual(["2027-01-12"])
  })

  test("same-day charges sort by name", () => {
    const b = sub({
      name: "B",
      anchor: "2026-12-20",
      nextRenewal: "2026-12-20",
    })
    const a = sub({
      name: "A",
      anchor: "2026-12-20",
      nextRenewal: "2026-12-20",
    })
    expect(
      renewalsBetween([b, a], "2026-12-12", "2026-12-31").map(
        (r) => r.subscription.name
      )
    ).toEqual(["A", "B"])
  })
})

describe("one figure across currencies", () => {
  const eur = {
    currency: "EUR",
    monthly: 1000,
    yearly: 12000,
    converted: { monthly: 1000, yearly: 12000 },
  }

  test("exact in a single currency, even without a rate", () => {
    const usd = { ...eur, currency: "USD", converted: null }
    expect(combinedTotal(data({ totals: [usd] }))).toEqual({
      ...usd,
      approximate: false,
    })
  })

  test("approximate when every currency converts", () => {
    const usd = {
      currency: "USD",
      monthly: 825,
      yearly: 9900,
      converted: { monthly: 760, yearly: 9120 },
    }
    const both = data({ totals: [eur, usd] })
    expect(combinedTotal(both)).toEqual({
      monthly: 1760,
      yearly: 21120,
      currency: "EUR",
      approximate: true,
    })
    expect(scaleOf(both, "USD")).toBeCloseTo(9120 / 9900)
    expect(scaleOf(both, "GBP")).toBe(1)
  })

  test("none when a rate is missing, rather than a partial sum", () => {
    const jpy = { currency: "JPY", monthly: 817, yearly: 9800, converted: null }
    expect(combinedTotal(data({ totals: [eur, jpy] }))).toBeNull()
    expect(combinedTotal(data({}))).toBeNull()
  })
})

describe("Overview's summary", () => {
  test("counts only active ones and lists the next three", () => {
    const subs = [
      sub({ name: "Late", anchor: "2027-01-05", nextRenewal: "2027-01-05" }),
      sub({ name: "Soon", anchor: "2026-12-14", nextRenewal: "2026-12-14" }),
      sub({ name: "Gone", active: false, nextRenewal: "2026-12-13" }),
      sub({ name: "Mid", anchor: "2026-12-20", nextRenewal: "2026-12-20" }),
    ]
    const summary = renewalSummary(data({ subscriptions: subs }))
    expect(summary.count).toBe(3)
    expect(summary.monthly).toBeNull()
    expect(summary.upcoming.map((r) => [r.name, r.date])).toEqual([
      ["Soon", "2026-12-14"],
      ["Mid", "2026-12-20"],
      ["Late", "2027-01-05"],
    ])
  })
})

describe("short dates", () => {
  test("drop the year only within ten months either side", () => {
    expect(shortDate("2027-01-04", "2026-12-12")).not.toMatch(/2027/)
    expect(shortDate("2026-03-04", "2026-12-12")).not.toMatch(/2026/)
    expect(shortDate("2027-12-04", "2026-12-12")).toMatch(/2027/)
    expect(shortDate("2025-12-04", "2026-12-12")).toMatch(/2025/)
  })
})

describe("the strip's marks", () => {
  const on = (...subs: Subscription[]) =>
    subs.map((subscription) => ({ date: "2026-12-20", subscription }))
  const eur = sub({ amount: 1000 })
  const usd = sub({ amount: 1000, currency: "USD" })

  test("weigh money when every currency converts", () => {
    const rated = data({
      totals: [
        {
          currency: "EUR",
          monthly: 1000,
          yearly: 12000,
          converted: { monthly: 1000, yearly: 12000 },
        },
        {
          currency: "USD",
          monthly: 1000,
          yearly: 12000,
          converted: { monthly: 900, yearly: 10800 },
        },
      ],
    })
    expect(dayWeight(rated, on(eur, usd))).toBeCloseTo(1900)
  })

  test("count charges rather than add unlike currencies", () => {
    const unrated = data({
      totals: [
        {
          currency: "EUR",
          monthly: 1000,
          yearly: 12000,
          converted: { monthly: 1000, yearly: 12000 },
        },
        { currency: "USD", monthly: 1000, yearly: 12000, converted: null },
      ],
    })
    expect(dayWeight(unrated, on(eur, usd))).toBe(2)
    expect(dayWeight(unrated, on(eur))).toBe(1)
  })
})

describe("the sheet's currencies", () => {
  test("offer every supported currency, likely ones first", () => {
    const choices = currencyChoices("EUR", "EUR", ["EUR"])
    expect(choices[0]).toBe("EUR")
    expect(choices).toEqual(expect.arrayContaining(["CAD", "CHF", "JPY"]))
    expect(new Set(choices).size).toBe(choices.length)
    expect(currencyChoices("XAU", "EUR", ["SEK"]).slice(0, 3)).toEqual([
      "XAU",
      "EUR",
      "SEK",
    ])
  })
})

describe("the cached list", () => {
  test("goes stale after a ledger edit or import", () => {
    const client = new QueryClient()
    const { queryKey } = queries.subscriptions()
    client.setQueryData(queryKey, data({}))
    invalidateAfterEdit(client)
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true)
  })
})

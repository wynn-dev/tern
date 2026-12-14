import { expect, test } from "bun:test"
import {
  normalizedName,
  suggestSubscriptions,
  type Charge,
} from "@/server/subscription-suggestions"
import { nextRenewal } from "@/shared/recurrence"

function charges(dates: string[], overrides: Partial<Charge> = {}): Charge[] {
  return dates.map((date) => ({
    date,
    accountId: 1,
    accountName: "Credit card",
    currency: "EUR",
    payeeId: 2,
    payeeName: "Spotify",
    amount: -1199,
    ...overrides,
  }))
}

const music = charges(["2026-01-04", "2026-02-04", "2026-03-04"])

test("returns evidence for each service, not duplicate rows or another renewal for a charge just posted", () => {
  const film = charges(["2026-02-11", "2026-03-11", "2026-01-11"], {
    payeeId: 3,
    payeeName: "Netflix",
    amount: -1399,
  })
  const suggestions = suggestSubscriptions(
    [...film, ...music, ...music],
    "2026-03-11"
  )
  expect(suggestions).toMatchObject([
    {
      name: "Spotify",
      amount: 1199,
      currency: "EUR",
      accountName: "Credit card",
      cadence: "monthly",
      nextRenewal: "2026-04-04",
      charges: [
        { date: "2026-03-04", amount: 1199 },
        { date: "2026-02-04", amount: 1199 },
        { date: "2026-01-04", amount: 1199 },
      ],
    },
    {
      name: "Netflix",
      amount: 1399,
      cadence: "monthly",
      nextRenewal: "2026-04-11",
    },
  ])
  const [a, b] = suggestions
  expect(a.key).not.toBe(b.key)
  expect(nextRenewal(b.anchor, b.cadence, "2026-03-11")).toBe(b.nextRenewal)
})

test("a reviewed key survives a new price, name and charge window", () => {
  const [original] = suggestSubscriptions(music, "2026-03-15")
  const updated = charges(["2026-04-04", "2026-05-04", "2026-06-04"], {
    payeeName: "Spotify Premium",
    amount: -1299,
  })
  const all = [...music, ...updated]
  expect(suggestSubscriptions(all, "2026-06-20")).toMatchObject([
    { key: original.key, name: "Spotify Premium", amount: 1299 },
  ])
  expect(normalizedName(" spotify   PREMIUM ")).toBe(
    normalizedName(updated[0].payeeName)
  )
})

test("uses the freshest complete run when a service appears on two cards", () => {
  const moved = charges(["2026-01-05", "2026-02-05", "2026-03-05"], {
    accountId: 7,
    accountName: "New card",
  })
  const [original] = suggestSubscriptions(music, "2026-03-15")
  expect(
    suggestSubscriptions([...music, ...moved], "2026-03-15")
  ).toMatchObject([
    { key: original.key, accountName: "New card", nextRenewal: "2026-04-05" },
  ])
})

test("a just-posted month end is never charged twice or saved as the shorter February date", () => {
  const rows = charges(["2025-11-30", "2025-12-31", "2026-01-31"])
  const [s] = suggestSubscriptions(rows, "2026-01-31")
  expect(s).toMatchObject({ anchor: "2026-01-31", nextRenewal: "2026-02-28" })
  expect(s.charges[0].date).toBe("2026-01-31")
  expect(nextRenewal(s.anchor, s.cadence, "2026-02-01")).toBe(s.nextRenewal)
  expect(nextRenewal(s.anchor, s.cadence, "2026-03-01")).toBe("2026-03-31")
})

test("requires distinct outgoing dates on one account, payee, currency and amount", () => {
  for (const mismatch of [
    { accountId: 9 },
    { payeeId: 7 },
    { currency: "USD" },
    { amount: -1999 },
    { amount: 1199 },
    { amount: 0 },
    { date: "2026-02-04" },
    { date: "2026-04-04" },
  ]) {
    const rows = [music[0], music[1], { ...music[2], ...mismatch }]
    expect(suggestSubscriptions(rows, "2026-03-15")).toEqual([])
  }
})

test("rejects frequent shops, skipped cycles, irregular dates and stale runs", () => {
  for (const rows of [
    [...music, ...charges(["2026-02-25"], { amount: -350 })],
    charges(["2026-03-01", "2026-03-08", "2026-03-15"]),
    charges(["2025-12-04", "2026-02-04", "2026-03-04"]),
    charges(["2026-01-04", "2026-02-18", "2026-03-04"]),
    charges(["2025-12-04", "2026-01-04", "2026-02-04"]),
  ])
    expect(suggestSubscriptions(rows, "2026-03-15")).toEqual([])
})

test("a late posting doesn't move the usual day; a renewal due today isn't stale", () => {
  const rows = charges(["2026-01-04", "2026-02-04", "2026-03-06"])
  expect(suggestSubscriptions(rows, "2026-04-04")).toMatchObject([
    { nextRenewal: "2026-04-04" },
  ])
})

test("recognizes stronger weekly runs and calendar quarter and year boundaries", () => {
  for (const [dates, cadence, next] of [
    [
      ["2026-02-02", "2026-02-09", "2026-02-16", "2026-02-23", "2026-03-02"],
      "weekly",
      "2026-03-09",
    ],
    [["2025-12-31", "2026-01-31", "2026-02-28"], "monthly", "2026-03-31"],
    [["2025-08-31", "2025-11-30", "2026-02-28"], "quarterly", "2026-05-31"],
    [["2024-02-29", "2025-02-28", "2026-02-28"], "yearly", "2027-02-28"],
  ] as const) {
    const [s] = suggestSubscriptions(charges([...dates]), "2026-03-03")
    expect(s).toMatchObject({ cadence, nextRenewal: next })
    expect(nextRenewal(s.anchor, s.cadence, "2026-03-03")).toBe(next)
    if (cadence === "yearly")
      expect(nextRenewal(s.anchor, s.cadence, "2028-01-01")).toBe("2028-02-29")
  }
})

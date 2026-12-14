import { describe, expect, test } from "bun:test"
import {
  nextRenewal,
  renewalDates,
  subscriptionTotals,
} from "@/shared/recurrence"

describe("projected renewals", () => {
  test("keeps the original day after a shorter month, including today", () => {
    expect(
      renewalDates("2024-01-31", "monthly", "2024-02-29", "2024-05-31")
    ).toEqual(["2024-02-29", "2024-03-31", "2024-04-30", "2024-05-31"])
    expect(nextRenewal("2024-01-30", "monthly", "2025-02-28")).toBe(
      "2025-02-28"
    )
    expect(nextRenewal("2024-01-30", "monthly", "2025-03-01")).toBe(
      "2025-03-30"
    )
  })

  test("keeps the original quarterly phase and leap day across years", () => {
    expect(
      renewalDates("2023-08-31", "quarterly", "2024-01-01", "2024-08-30")
    ).toEqual(["2024-02-29", "2024-05-31"])
    expect(nextRenewal("2024-02-29", "yearly", "2027-02-28")).toBe("2027-02-28")
    expect(nextRenewal("2024-02-29", "yearly", "2027-03-01")).toBe("2028-02-29")
    expect(nextRenewal("2024-02-29", "yearly", "2100-01-01")).toBe("2100-02-28")
  })

  test("dates are calendar days, including across daylight saving changes", () => {
    expect(
      renewalDates("2026-03-01", "weekly", "2026-03-07", "2026-03-29")
    ).toEqual(["2026-03-08", "2026-03-15", "2026-03-22", "2026-03-29"])
    expect(nextRenewal("2026-12-28", "weekly", "2027-01-04")).toBe("2027-01-04")
    expect(nextRenewal("2026-12-28", "weekly", "2027-01-05")).toBe("2027-01-11")
  })

  test("never projects before the first payment", () => {
    expect(nextRenewal("2027-06-07", "monthly", "2026-11-10")).toBe(
      "2027-06-07"
    )
    expect(
      renewalDates("2027-06-07", "weekly", "2027-05-01", "2027-06-06")
    ).toEqual([])
  })
})

test("annualizes each cadence in minor units and rounds once for each currency", () => {
  expect(subscriptionTotals([])).toEqual([])
  expect(
    subscriptionTotals([
      { amount: 1199, currency: "EUR", cadence: "monthly" },
      { amount: 125, currency: "JPY", cadence: "weekly" },
      { amount: 300, currency: "EUR", cadence: "quarterly" },
      { amount: 605, currency: "EUR", cadence: "yearly" },
      { amount: 605, currency: "EUR", cadence: "yearly" },
    ])
  ).toEqual([
    { currency: "EUR", yearly: 16798, monthly: 1400 },
    { currency: "JPY", yearly: 6500, monthly: 542 },
  ])
})

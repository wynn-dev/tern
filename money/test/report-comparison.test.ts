import { describe, expect, test } from "vitest"
import {
  completeTotal,
  entrySearch,
  monthPeriod,
  previousPeriod,
  spendingComparison,
} from "@/components/reports/comparison"
import { validateReportSearch } from "@/components/reports/search"

const range = { from: "2024-01-19", to: "2024-03-12", dataFrom: "2023-12-01" }

describe("from report to evidence", () => {
  test("a partial month's two boundaries and all account filters reach the register", () => {
    const period = monthPeriod(range, "2024-01")
    expect(entrySearch("spending", period, [3, 5], null)).toEqual({
      scope: "spending",
      from: range.from,
      to: "2024-01-31",
      accountIds: [3, 5],
      uncategorized: true,
    })
    expect(
      entrySearch("spending", monthPeriod(range, "2024-03"), [5], 8)
    ).toEqual({
      scope: "spending",
      from: "2024-03-01",
      to: range.to,
      accountIds: [5],
      categoryIds: [8],
    })
    expect(entrySearch("spending", period, [3, 5], [7, 10])).toMatchObject({
      accountIds: [3, 5],
      categoryIds: [7, 10],
    })
    expect(entrySearch("cash", monthPeriod(range, "2024-02"), [3])).toEqual({
      scope: "cash",
      from: "2024-02-01",
      to: "2024-02-29",
      accountIds: [3],
    })
  })

  test("compares complete calendar months, or the same days, not a full prior month against a fragment", () => {
    expect(previousPeriod(range, "2024-03")).toMatchObject({
      from: "2024-02-01",
      to: "2024-02-12",
    })
    expect(previousPeriod(range, "2024-02")).toMatchObject({
      from: "2024-01-01",
      to: "2024-01-31",
    })
    expect(previousPeriod(range, "2024-01")).toMatchObject({
      from: "2023-12-19",
      to: "2023-12-31",
    })
    expect(previousPeriod({ ...range, to: "2024-03-30" }, "2024-03")).toBeNull()
    expect(
      previousPeriod({ ...range, dataFrom: "2024-02-02" }, "2024-03")
    ).toBeNull()
  })

  test("doesn't infer growth from incomplete spending history or clamped dates", () => {
    const report = {
      ...range,
      months: 3,
      total: -500,
      previousTotal: 0,
      previousFrom: "2023-10-19",
      previousTo: "2023-12-12",
      groups: [],
    }
    expect(spendingComparison(report)).toBeNull()
    const covered = { ...report, dataFrom: report.previousFrom }
    expect(spendingComparison(covered)).toEqual({
      from: report.previousFrom,
      to: report.previousTo,
    })
    expect(
      spendingComparison({
        ...covered,
        to: "2024-03-31",
        previousTo: "2023-12-30",
      })
    ).toBeNull()
  })

  test("missing FX is different from zero", () => {
    expect(completeTotal([100, -100, 0])).toBe(0)
    expect(completeTotal([100, null])).toBeNull()
  })

  test("a selected point survives URL validation with the report filters", () => {
    const search = {
      range: "custom",
      from: range.from,
      to: range.to,
      accounts: [2],
      point: "2024-02-29",
    }
    expect(validateReportSearch(search)).toMatchObject(search)
    expect(validateReportSearch({ ...search, point: "2024-01" }).point).toBe(
      "2024-01"
    )
    expect(validateReportSearch({ ...search, point: 5 }).point).toBeUndefined()
  })
})

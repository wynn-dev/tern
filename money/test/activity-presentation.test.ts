import { describe, expect, test } from "vitest"
import {
  budgetMonths,
  changeParts,
  foldRuns,
  headline,
  rowEvidence,
  runSummary,
} from "@/components/activity/describe"
import type { ActivityEntry, HistoryLine } from "@/shared/activity"

function entry(over: Partial<ActivityEntry> & { id: number }): ActivityEntry {
  return {
    at: "2026-12-10T09:30:00.000Z",
    actor: "mcp:Claude Desktop",
    kind: "transactions",
    summary: "categorised 3 transactions",
    count: 3,
    transactions: 3,
    lines: [],
    lineCount: 0,
    ...over,
  }
}

function line(over: Partial<HistoryLine> & { id: number }): HistoryLine {
  return {
    batch: over.id,
    at: "2026-12-10T09:30:00.000Z",
    actor: "person",
    text: "Added",
    ...over,
  }
}

describe("headline", () => {
  test("one transaction gives its amount to the amount column", () => {
    expect(
      headline({
        kind: "transactions",
        count: 1,
        summary:
          "categorised −€23.50 at Café Lune in Current account on 2026-12-10 as Dining out",
      })
    ).toEqual({
      text: "Categorised Café Lune in Current account on 2026-12-10 as Dining out",
      amount: "−€23.50",
    })
  })

  test("a transfer and a transaction without a payee still read", () => {
    expect(
      headline({
        kind: "transactions",
        count: 1,
        summary:
          "added −€1,026.82 from Current account to Credit card on 2025-07-27",
      })
    ).toEqual({
      text: "Added transfer from Current account to Credit card on 2025-07-27",
      amount: "−€1,026.82",
    })
    expect(
      headline({
        kind: "transactions",
        count: 1,
        summary: "deleted CHF 12.00 in Cash on 2026-12-01",
      })
    ).toEqual({
      text: "Deleted transaction in Cash on 2026-12-01",
      amount: "CHF 12.00",
    })
  })

  test("anything else is the server's summary, capitalised", () => {
    expect(
      headline({
        kind: "transactions",
        count: 4,
        summary: "added 4 transactions",
      })
    ).toEqual({ text: "Added 4 transactions" })
    expect(
      headline({
        kind: "accounts",
        count: 1,
        summary: "updated Brokerage's holdings (6 positions)",
      })
    ).toEqual({ text: "Updated Brokerage's holdings (6 positions)" })
    expect(
      headline({ kind: "settings", count: 1, summary: "MCP token created" })
    ).toEqual({ text: "MCP token created" })
  })
})

describe("foldRuns", () => {
  const at = (minute: number) =>
    `2026-12-10T09:${String(minute).padStart(2, "0")}:00.000Z`

  test("folds three or more entries from one source minutes apart", () => {
    const list = [
      entry({ id: 9, at: at(40) }),
      entry({ id: 8, at: at(35) }),
      entry({ id: 7, at: at(31) }),
      entry({ id: 6, at: at(30), actor: "person" }),
    ]
    const items = foldRuns(list)
    expect(items.map((i) => i.type)).toEqual(["run", "entry"])
    expect(items[0]).toMatchObject({ id: 9 })
  })

  test("leaves short runs, gaps, other days and the linked entry alone", () => {
    expect(
      foldRuns([
        entry({ id: 2, at: at(40) }),
        entry({ id: 1, at: at(39) }),
      ]).map((i) => i.type)
    ).toEqual(["entry", "entry"])
    expect(
      foldRuns([
        entry({ id: 3, at: at(50) }),
        entry({ id: 2, at: at(20) }),
        entry({ id: 1, at: at(19) }),
      ]).map((i) => i.type)
    ).toEqual(["entry", "entry", "entry"])
    const kept = foldRuns(
      [
        entry({ id: 4, at: at(43) }),
        entry({ id: 3, at: at(42) }),
        entry({ id: 2, at: at(41) }),
        entry({ id: 1, at: at(40) }),
      ],
      { keep: 3 }
    )
    expect(kept.map((i) => (i.type === "entry" ? i.entry.id : "run"))).toEqual([
      4, 3, 2, 1,
    ])
  })
})

describe("runSummary", () => {
  test("adds up transactions by verb", () => {
    expect(
      runSummary([
        entry({ id: 3, summary: "categorised 3 transactions" }),
        entry({
          id: 2,
          count: 1,
          summary:
            "categorised −€9.95 at Audible in Current account on 2026-12-10 as Subscriptions",
        }),
        entry({ id: 1, count: 2, summary: "added 2 transactions" }),
      ])
    ).toBe("categorised 4 and added 2 transactions")
  })

  test("counts changes when the entries aren't all transactions", () => {
    expect(
      runSummary([
        entry({
          id: 2,
          kind: "budget",
          count: 12,
          summary: "planned 12 categories",
        }),
        entry({ id: 1, count: 1, summary: "added 1 transaction" }),
      ])
    ).toBe("made 13 changes")
  })
})

describe("changeParts", () => {
  test("splits a logged update into its fields", () => {
    expect(changeParts("Category set to Shopping, memo edited")).toEqual([
      {
        field: "Category",
        value: "Shopping",
        text: "Category set to Shopping",
      },
      { field: "Memo", text: "Memo edited" },
    ])
    expect(
      changeParts("Amount set to €1,234.50, date set to 2026-12-01")
    ).toEqual([
      { field: "Amount", value: "€1,234.50", text: "Amount set to €1,234.50" },
      { field: "Date", value: "2026-12-01", text: "Date set to 2026-12-01" },
    ])
  })

  test("keeps a comma inside a name and other wording whole", () => {
    expect(changeParts("Category set to Food, drinks")).toEqual([
      {
        field: "Category",
        value: "Food, drinks",
        text: "Category set to Food, drinks",
      },
    ])
    expect(changeParts("Linked as a transfer to Savings")).toEqual([
      { text: "Linked as a transfer to Savings" },
    ])
    expect(changeParts("Category cleared")).toEqual([
      { field: "Category", value: null, text: "Category cleared" },
    ])
  })
})

describe("rowEvidence", () => {
  const history = [
    line({ id: 1, actor: "bank-sync:Revolut", text: "Added" }),
    line({
      id: 5,
      actor: "mcp:Claude Desktop",
      text: "Category set to Groceries",
    }),
    line({ id: 9, text: "Category set to Dining out, memo edited" }),
    line({ id: 12, actor: "mcp:Claude Desktop", text: "Category cleared" }),
  ]

  test("states what was before only when the history recorded it", () => {
    expect(rowEvidence(history, 5)).toEqual({
      added: false,
      did: [
        {
          field: "Category",
          value: "Groceries",
          text: "Category set to Groceries",
        },
      ],
      later: [history[2], history[3]],
    })
    expect(rowEvidence(history, 9).did).toEqual([
      {
        field: "Category",
        value: "Dining out",
        text: "Category set to Dining out",
        was: "Groceries",
      },
      { field: "Memo", text: "Memo edited" },
    ])
    expect(rowEvidence(history, 12).did[0]).toMatchObject({
      value: null,
      was: "Dining out",
    })
  })

  test("an entry that added the row says so and lists everything since", () => {
    expect(rowEvidence(history, 1)).toEqual({
      added: true,
      did: [],
      later: history.slice(1),
    })
  })
})

test("budgetMonths reads the months a budget entry's lines name", () => {
  expect(
    budgetMonths([
      "Planned €160.00 for Shopping in 2026-12",
      "Moved €20.00 from Fun to Groceries in 2026-12",
      "Planned €10.00 more for Rent in 2026-11 to cover what went over",
    ])
  ).toEqual(["2026-12", "2026-11"])
})

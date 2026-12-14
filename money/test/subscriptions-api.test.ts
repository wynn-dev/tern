import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, test, vi } from "vitest"
import { useTempHome } from "./setup"
import * as data from "@/server/data"
import { closeDatabase, db, openDatabase, schema } from "@/server/db"
import { respond } from "@/server/http"
import { seedDemo } from "@/server/seed"
import type { SubscriptionInput } from "@/shared/subscriptions"

const plan: SubscriptionInput = {
  name: "News",
  amount: 999,
  currency: "EUR",
  cadence: "monthly",
  anchor: "2027-01-31",
}

afterEach(() => vi.useRealTimers())

describe("tracking without any ledger history", () => {
  useTempHome()

  test("the anchor survives February, edits, a restart, stop and restore", () => {
    data.updateSettings("person", { timeZone: "America/New_York" })
    vi.setSystemTime(new Date("2027-03-01T03:00:00Z"))
    expect(data.getSubscriptions()).toEqual({
      today: "2027-02-28",
      currency: "EUR",
      subscriptions: [],
      suggestions: [],
      totals: [],
    })
    const sub = data.createSubscription("person", plan)
    expect(sub.nextRenewal).toBe("2027-02-28")
    data.updateSubscription("person", sub.id, { amount: 1199, name: "Daily" })
    data.createSubscription("person", {
      ...plan,
      name: "Video",
      currency: "JPY",
      cadence: "yearly",
      amount: 9800,
    })
    closeDatabase()
    vi.setSystemTime(new Date("2027-03-01T06:00:00Z"))
    const result = data.getSubscriptions()
    expect(result.subscriptions[0]).toEqual({
      ...sub,
      amount: 1199,
      name: "Daily",
      nextRenewal: "2027-03-31",
    })
    expect(result.totals).toEqual([
      {
        currency: "EUR",
        monthly: 1199,
        yearly: 14388,
        converted: { monthly: 1199, yearly: 14388 },
      },
      { currency: "JPY", monthly: 817, yearly: 9800, converted: null },
    ])
    data.saveFxRates(null, [{ currency: "JPY", rate: 200, date: "2027-02-27" }])
    data.updateSubscription("person", sub.id, { active: false })
    closeDatabase()
    expect(data.getSubscriptions().totals).toEqual([
      {
        currency: "JPY",
        monthly: 817,
        yearly: 9800,
        converted: { monthly: 408, yearly: 4900 },
      },
    ])
    data.updateSubscription("person", sub.id, {
      cadence: "quarterly",
      currency: "USD",
      anchor: "2027-02-01",
    })
    expect(
      data.updateSubscription("person", sub.id, { active: true })
    ).toMatchObject({
      anchor: "2027-02-01",
      nextRenewal: "2027-05-01",
      active: true,
    })
    // JPY has a rate and USD has none: each total keeps its own amounts and
    // only the one with a rate is converted, so nothing is summed falsely.
    const partial = data.getSubscriptions().totals
    expect(partial).toHaveLength(2)
    expect(partial).toContainEqual({
      currency: "JPY",
      monthly: 817,
      yearly: 9800,
      converted: { monthly: 408, yearly: 4900 },
    })
    expect(partial).toContainEqual({
      currency: "USD",
      monthly: 400,
      yearly: 4796,
      converted: null,
    })
    expect(data.listTransactions().total).toBe(0)
    expect(
      data.listActivityEntries({ kind: "settings" }).items[0].summary
    ).toMatch(/restored.*Daily/i)
  })
})

describe("input validation", () => {
  useTempHome()

  test("bad requests leave no stored rows or activity", async () => {
    for (const invalid of [
      { name: "   " },
      { amount: 0 },
      { amount: -1 },
      { amount: 1.5 },
      { amount: Number.MAX_SAFE_INTEGER },
      { currency: "usd" },
      { cadence: "someday" },
      { anchor: "2027-02-29" },
      { anchor: "March" },
      { suggestionKey: "unknown" },
    ]) {
      const response = await respond(() =>
        data.createSubscription("person", {
          ...plan,
          ...invalid,
        } as SubscriptionInput)
      )
      expect(response.status).toBe(400)
    }
    expect(data.getSubscriptions().subscriptions).toHaveLength(0)
    expect(data.listActivity().total).toBe(0)
    const { id } = data.createSubscription("person", plan)
    expect(() =>
      data.updateSubscription("person", id, { active: "false" as never })
    ).toThrow(data.InvalidInput)
    expect(() => data.updateSubscription("person", id, { amount: 0 })).toThrow(
      data.InvalidInput
    )
    expect(
      (
        await respond(() =>
          data.updateSubscription("person", id + 1, { active: false })
        )
      ).status
    ).toBe(404)
    data.updateSubscription("person", id, { ...plan, active: true })
    expect(data.listActivity().total).toBe(1)
  })
})

// Snapshot the real reports as well as the underlying transactions.
function ledger() {
  return {
    csv: data.transactionsCsv(),
    accounts: data.listAccounts(),
    categories: data.listCategoryGroups(),
    spending: data.spendingByCategory(),
    budget: data.getBudgetMonth(data.thisMonth()),
    worth: data.netWorth(),
  }
}

describe("subscription review on an existing budget", () => {
  const home = useTempHome()

  test("upgrade, review, reload and export leave the ledger alone", () => {
    vi.setSystemTime(new Date("2027-03-19T12:00:00Z"))
    seedDemo()
    const before = ledger()
    // Reopen the populated fixture at the schema immediately before subscriptions.
    db().$client.exec(`
      DROP TABLE subscriptions;
      DROP TABLE dismissed_subscriptions;
      DELETE FROM __drizzle_migrations WHERE name = '20261212105330_subscriptions';
    `)
    closeDatabase()
    const initial = data.getSubscriptions()
    expect(initial.totals).toEqual([])
    const music = initial.suggestions.find((s) => s.name === "Spotify")!
    const film = initial.suggestions.find((s) => s.name === "Netflix")!
    expect(music).toMatchObject({
      amount: 1199,
      currency: "EUR",
      accountName: "Credit card",
      cadence: "monthly",
    })
    expect(music.charges).toContainEqual({ date: "2027-03-04", amount: 1199 })
    // A failed save must not consume the suggestion.
    const confirm = { ...music, suggestionKey: music.key, name: "My music" }
    expect(() =>
      data.createSubscription("person", {
        ...confirm,
        amount: Number.MAX_SAFE_INTEGER,
      })
    ).toThrow(data.InvalidInput)
    const sub = data.createSubscription("person", confirm)
    expect(sub.charges).toEqual(music.charges)
    data.dismissSubscription("person", film.key)
    data.dismissSubscription("person", film.key, false)
    expect(data.getSubscriptions().suggestions).toContainEqual(film)
    data.dismissSubscription("person", film.key)
    expect(() => data.createSubscription("person", confirm)).toThrow(
      data.InvalidInput
    )
    expect(() =>
      data.createSubscription("person", { ...film, suggestionKey: film.key })
    ).toThrow(data.InvalidInput)
    expect(data.getSubscriptions().totals).toEqual([
      {
        currency: "EUR",
        monthly: 1199,
        yearly: 14388,
        converted: { monthly: 1199, yearly: 14388 },
      },
    ])
    data.updateSubscription("person", sub.id, { active: false, name: "Songs" })
    closeDatabase()
    expect(ledger()).toEqual(before)
    const copy = join(home.dir, "copy.db")
    writeFileSync(copy, data.databaseCopy())
    const exported = openDatabase(copy)
    try {
      expect(exported.select().from(schema.subscriptions).all()).toMatchObject([
        { name: "Songs", active: false },
      ])
      expect(
        exported.select().from(schema.dismissedSubscriptions).all()
      ).toEqual([{ key: film.key }])
    } finally {
      exported.$client.close()
    }
    vi.setSystemTime(new Date("2027-04-04T12:00:00Z"))
    const card = data.listAccounts().find((a) => a.name === "Credit card")!
    data.importTransactions("bank-sync:Demo", card.id, [
      { date: "2027-04-04", payee: "Spotify", amount: -1199 },
      { date: "2027-04-11", payee: "Netflix", amount: -1399 },
    ])
    closeDatabase()
    const [posted] = data.getSubscriptions().subscriptions
    expect(posted.charges[0]).toEqual({ date: "2027-04-04", amount: 1199 })
    expect(posted.nextRenewal).toBe("2027-05-04")
    vi.setSystemTime(new Date("2027-04-19T12:00:00Z"))
    const next = data.getSubscriptions()
    expect(next.subscriptions).toHaveLength(1)
    expect(next.totals).toEqual([])
    expect(next.suggestions.map((s) => s.name)).not.toContain("Spotify")
    expect(next.suggestions.map((s) => s.name)).not.toContain("Netflix")
  })
})

describe("local evidence", () => {
  useTempHome()

  test("finds uncategorized foreign charges, not pending, income, closed accounts or a manual duplicate", () => {
    vi.setSystemTime(new Date("2027-04-19T12:00:00Z"))
    const card = data.createAccount("person", {
      name: "Card",
      type: "credit",
      currency: "USD",
    })
    const closed = data.createAccount("person", {
      name: "Old",
      type: "checking",
    })
    const income = data.listCategoryGroups().find((group) => group.isIncome)!
      .categories[0]
    for (const month of ["01", "02", "03", "04"]) {
      const charge = {
        date: `2027-${month}-03`,
        amount: -999,
        accountId: card.id,
      }
      data.createTransactions("person", [
        { ...charge, payeeName: "News" },
        { ...charge, payeeName: "Old plan", accountId: closed.id },
        { ...charge, payeeName: "Pending", status: "pending" },
        { ...charge, payeeName: "Income", categoryId: income.id },
      ])
    }
    data.updateAccount("person", closed.id, { closed: true })
    expect(data.getSubscriptions().suggestions).toMatchObject([
      { name: "News", amount: 999, currency: "USD" },
    ])
    const manual = data.createSubscription("person", {
      ...plan,
      name: "news",
      currency: "USD",
      anchor: "2027-05-03",
    })
    expect(data.getSubscriptions().suggestions).toEqual([])
    data.updateSubscription("person", manual.id, { active: false })
    expect(data.getSubscriptions().suggestions).toEqual([])
  })
})

function history() {
  const card = data.createAccount("person", { name: "Card", type: "credit" })
  return (payeeName: string, amount: number, dates: string[]) =>
    data.createTransactions(
      "person",
      dates.map((date) => ({ date, payeeName, amount, accountId: card.id }))
    )
}

function track() {
  const [suggestion] = data.getSubscriptions().suggestions
  return data.createSubscription("person", {
    ...suggestion,
    suggestionKey: suggestion.key,
  })
}

describe("an early charge", () => {
  useTempHome()

  test("pays its cycle, at the month end and mid-month", () => {
    vi.setSystemTime(new Date("2026-01-29T12:00:00Z"))
    const add = history()
    add("Music", -999, ["2025-11-30", "2025-12-31", "2026-01-29"])
    expect(data.getSubscriptions().suggestions[0].nextRenewal).toBe(
      "2026-02-28"
    )
    expect(track().nextRenewal).toBe("2026-02-28")
    vi.setSystemTime(new Date("2026-01-31T12:00:00Z"))
    expect(data.getSubscriptions().subscriptions[0].nextRenewal).toBe(
      "2026-02-28"
    )

    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"))
    add("Paper", -500, ["2025-10-04", "2025-11-04", "2025-12-04"])
    const paper = track()
    expect(paper.nextRenewal).toBe("2026-01-04")
    vi.setSystemTime(new Date("2026-01-03T12:00:00Z"))
    add("Paper", -500, ["2026-01-03"])
    const after = data.getSubscriptions().subscriptions
    expect(after.find((s) => s.id === paper.id)?.nextRenewal).toBe("2026-02-04")
  })
})

describe("a deleted payee", () => {
  useTempHome()

  test("doesn't pass its reviews to the next payee with its id", () => {
    vi.setSystemTime(new Date("2026-01-31T12:00:00Z"))
    const add = history()
    add("Music", -999, ["2025-11-30", "2025-12-31", "2026-01-29"])
    const music = track()
    add("Paper", -500, ["2025-11-05", "2025-12-05", "2026-01-05"])
    const [paper] = data.getSubscriptions().suggestions
    data.dismissSubscription("person", paper.key)
    for (const payee of data.listPayees().items)
      data.deletePayee("person", payee.id)
    add("Sports", -4500, ["2025-11-30", "2025-12-31", "2026-01-31"])
    add("Gym", -2000, ["2025-11-10", "2025-12-10", "2026-01-10"])
    const result = data.getSubscriptions()
    expect(result.subscriptions).toMatchObject([
      { id: music.id, name: "Music", source: "manual", charges: [] },
    ])
    expect(result.suggestions.map((s) => s.name).sort()).toEqual([
      "Gym",
      "Sports",
    ])
  })
})

describe("merging payees", () => {
  useTempHome()

  test("keeps tracked and dismissed reviews with the charges", () => {
    vi.setSystemTime(new Date("2026-01-31T12:00:00Z"))
    const add = history()
    const music = data.createPayee("person", "Music")
    add("Music AB", -999, ["2025-11-30", "2025-12-31", "2026-01-29"])
    const tracked = track()
    add("Paper Ltd", -500, ["2025-11-05", "2025-12-05", "2026-01-05"])
    const paper = data.createPayee("person", "Paper")
    data.dismissSubscription(
      "person",
      data.getSubscriptions().suggestions[0].key
    )
    const id = (name: string) =>
      data.listPayees().items.find((p) => p.name === name)!.id
    data.mergePayees("person", music.id, [id("Music AB")])
    data.mergePayees("person", paper.id, [id("Paper Ltd")])
    const result = data.getSubscriptions()
    expect(result.suggestions).toEqual([])
    expect(result.subscriptions).toMatchObject([
      { id: tracked.id, source: "suggested", charges: tracked.charges },
    ])
    expect(result.totals[0].monthly).toBe(999)
  })
})

describe("a first renewal the person picks", () => {
  useTempHome()

  test("isn't paid by a charge already in, but is by a later early one", () => {
    vi.setSystemTime(new Date("2026-01-03T12:00:00Z"))
    const add = history()
    add("Music", -999, ["2025-11-03", "2025-12-03", "2026-01-03"])
    const music = track()
    expect(music.nextRenewal).toBe("2026-02-03")
    expect(
      data.updateSubscription("person", music.id, {
        amount: 1499,
        anchor: "2026-01-04",
      }).nextRenewal
    ).toBe("2026-01-04")
    vi.setSystemTime(new Date("2026-01-04T12:00:00Z"))
    expect(data.getSubscriptions().subscriptions[0].nextRenewal).toBe(
      "2026-01-04"
    )
    // Moved on Feb 1 from the 3rd to the 4th, then paid on the 3rd.
    vi.setSystemTime(new Date("2026-02-01T12:00:00Z"))
    data.updateSubscription("person", music.id, { anchor: "2026-02-04" })
    vi.setSystemTime(new Date("2026-02-03T12:00:00Z"))
    add("Music", -999, ["2026-02-03"])
    for (const day of ["2026-02-03", "2026-02-04"]) {
      vi.setSystemTime(new Date(`${day}T12:00:00Z`))
      expect(data.getSubscriptions().subscriptions[0].nextRenewal).toBe(
        "2026-03-04"
      )
    }
  })
})

describe("relabelling a plan's currency", () => {
  useTempHome()

  test("keeps the cycle its charge just paid", () => {
    vi.setSystemTime(new Date("2026-01-29T12:00:00Z"))
    const add = history()
    add("Music", -999, ["2025-11-30", "2025-12-31", "2026-01-29"])
    add("Paper", -500, ["2025-11-29", "2025-12-29", "2026-01-29"])
    for (const tracked of [track(), track()])
      data.updateSubscription("person", tracked.id, { currency: "USD" })
    expect(
      data.getSubscriptions().subscriptions.map((s) => [s.name, s.nextRenewal])
    ).toEqual([
      ["Music", "2026-02-28"],
      ["Paper", "2026-02-28"],
    ])
  })
})

function imported(rows: { payee: string; amount: number }[], dates: string[]) {
  const card = data.createAccount("person", { name: "Card", type: "credit" })
  data.importTransactions(
    "import",
    card.id,
    dates.flatMap((date) => rows.map((row) => ({ date, ...row })))
  )
}

describe("a rule that moves all of a payee's charges", () => {
  useTempHome()

  test("carries its reviews to the one payee they move to", () => {
    vi.setSystemTime(new Date("2026-01-03T12:00:00Z"))
    imported(
      [
        { payee: "Music AB", amount: -999 },
        { payee: "Rent Ltd", amount: -100000 },
      ],
      ["2025-11-03", "2025-12-03", "2026-01-03"]
    )
    const music = track()
    data.dismissSubscription(
      "person",
      data.getSubscriptions().suggestions[0].key
    )
    data.saveRules("person", [
      { pattern: "music", payee: "Music" },
      { pattern: "rent", payee: "Rent" },
    ])
    expect(data.applyRules("person", {}).payeesRemoved).toBe(2)
    const result = data.getSubscriptions()
    expect(result.suggestions).toEqual([])
    expect(result.subscriptions).toMatchObject([
      { id: music.id, source: "suggested", charges: music.charges },
    ])
  })
})

describe("a rule moving charges off payees with default categories", () => {
  useTempHome()

  test("carries their reviews too", () => {
    vi.setSystemTime(new Date("2026-01-03T12:00:00Z"))
    imported(
      [
        { payee: "Music AB", amount: -999 },
        { payee: "Rent Ltd", amount: -100000 },
      ],
      ["2025-11-03", "2025-12-03", "2026-01-03"]
    )
    const category = data.listCategoryGroups().find((g) => !g.isIncome)!
      .categories[0]
    for (const payee of data.listPayees().items)
      data.setPayeeCategory("person", payee.id, category.id)
    const music = track()
    data.dismissSubscription(
      "person",
      data.getSubscriptions().suggestions[0].key
    )
    data.saveRules("person", [
      { pattern: "music", payee: "Music" },
      { pattern: "rent", payee: "Rent" },
    ])
    expect(data.applyRules("person", {}).payeesRemoved).toBe(0)
    const result = data.getSubscriptions()
    expect(result.suggestions).toEqual([])
    expect(result.subscriptions).toMatchObject([
      { id: music.id, source: "suggested", charges: music.charges },
    ])
  })
})

describe("a rule naming a payee in another case", () => {
  useTempHome()

  test("carries the review to the payee the charges land on", () => {
    vi.setSystemTime(new Date("2026-01-03T12:00:00Z"))
    data.createPayee("person", "Öresund")
    imported(
      [{ payee: "Bridge AB", amount: -2500 }],
      ["2025-11-03", "2025-12-03", "2026-01-03"]
    )
    const bridge = track()
    data.saveRules("person", [{ pattern: "bridge", payee: "öresund" }])
    data.applyRules("person", {})
    const result = data.getSubscriptions()
    expect(result.suggestions).toEqual([])
    expect(result.subscriptions).toMatchObject([
      { id: bridge.id, source: "suggested", charges: bridge.charges },
    ])
  })
})

describe("a rule combining two tracked payees", () => {
  useTempHome()

  test("leaves the outgoing plan's paid cycle paid", () => {
    vi.setSystemTime(new Date("2026-01-29T12:00:00Z"))
    imported(
      [
        { payee: "Music AB", amount: -999 },
        { payee: "Music", amount: -1299 },
      ],
      ["2025-11-30", "2025-12-31", "2026-01-29"]
    )
    const [a, b] = [track(), track()]
    data.saveRules("person", [{ pattern: "music ab", payee: "Music" }])
    data.applyRules("person", {})
    const result = data.getSubscriptions().subscriptions
    expect(result.map((s) => [s.id, s.nextRenewal]).sort()).toEqual(
      [
        [a.id, "2026-02-28"],
        [b.id, "2026-02-28"],
      ].sort()
    )
    expect(result.filter((s) => s.source === "manual")).toHaveLength(1)
  })
})

describe("a first renewal moved before its early charge", () => {
  useTempHome()

  test("is paid by that charge", () => {
    vi.setSystemTime(new Date("2026-01-10T12:00:00Z"))
    const add = history()
    add("Music", -999, ["2025-11-03", "2025-12-03", "2026-01-03"])
    const music = track()
    vi.setSystemTime(new Date("2026-02-01T12:00:00Z"))
    expect(
      data.updateSubscription("person", music.id, { anchor: "2026-02-04" })
        .nextRenewal
    ).toBe("2026-02-04")
    vi.setSystemTime(new Date("2026-02-03T12:00:00Z"))
    add("Music", -999, ["2026-02-03"])
    for (const day of ["2026-02-03", "2026-02-04"]) {
      vi.setSystemTime(new Date(`${day}T12:00:00Z`))
      expect(data.getSubscriptions().subscriptions[0]).toMatchObject({
        nextRenewal: "2026-03-04",
        charges: [{ date: "2026-02-03" }, {}, {}],
      })
    }
  })
})

describe("one rule run moving a payee's charges on and others onto it", () => {
  useTempHome()

  test("moves each review one step", () => {
    vi.setSystemTime(new Date("2026-01-03T12:00:00Z"))
    imported(
      [
        { payee: "Video AB", amount: -999 },
        { payee: "Music", amount: -1599 },
      ],
      ["2025-11-03", "2025-12-03", "2026-01-03"]
    )
    const video = data
      .getSubscriptions()
      .suggestions.find((s) => s.name === "Video AB")!
    const tracked = data.createSubscription("person", {
      ...video,
      suggestionKey: video.key,
    })
    data.saveRules("person", [
      { pattern: "music", payee: "Streaming" },
      { pattern: "video", payee: "Music" },
    ])
    data.applyRules("person", {})
    const result = data.getSubscriptions()
    expect(result.subscriptions).toMatchObject([
      { id: tracked.id, source: "suggested", charges: tracked.charges },
    ])
    expect(result.suggestions.map((s) => [s.name, s.amount])).toEqual([
      ["Streaming", 1599],
    ])
  })
})

describe("picking the next renewal on the day an early charge posts", () => {
  function setUp() {
    vi.setSystemTime(new Date("2026-01-10T12:00:00Z"))
    const add = history()
    add("Music", -999, ["2025-11-03", "2025-12-03", "2026-01-03"])
    const music = track()
    expect(music.nextRenewal).toBe("2026-02-03")
    vi.setSystemTime(new Date("2026-02-03T08:00:00Z"))
    return { add, music }
  }

  function expectNext(next: string) {
    for (const day of ["2026-02-03", "2026-02-04"]) {
      vi.setSystemTime(new Date(`${day}T18:00:00Z`))
      expect(data.getSubscriptions().subscriptions[0]).toMatchObject({
        nextRenewal: next,
        charges: [{ date: "2026-02-03" }, {}, {}],
      })
    }
  }

  describe("picked before the charge arrives", () => {
    useTempHome()

    test("counts the charge as paying it", () => {
      const { add, music } = setUp()
      data.updateSubscription("person", music.id, { anchor: "2026-02-04" })
      add("Music", -999, ["2026-02-03"])
      expectNext("2026-03-04")
    })
  })

  describe("picked after the charge arrived", () => {
    useTempHome()

    test("keeps the picked date", () => {
      const { add, music } = setUp()
      add("Music", -999, ["2026-02-03"])
      data.updateSubscription("person", music.id, { anchor: "2026-02-04" })
      expectNext("2026-02-04")
    })
  })
})

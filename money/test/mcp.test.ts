// The MCP driven by the SDK's own client over streamable HTTP (the /mcp
// handler, with and without a token), against a real database in a temporary
// folder.
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"
import { useTempHome } from "./setup"
import {
  FAKE_ACCOUNT,
  FAKE_CLIENT_ID,
  FAKE_CONSUMER_KEY,
  startFakeSnapTrade,
} from "./snaptrade/fake-snaptrade"
import * as data from "@/server/data"
import { handleMcpRequest } from "@/server/mcp/http"
import { tools } from "@/server/mcp/tools"
import { seedDemo } from "@/server/seed"
import { connectSnapTrade } from "@/server/snaptrade"
import type { Subscriptions } from "@/shared/subscriptions"

useTempHome()

const MONTH = new Date().toISOString().slice(0, 7)
const day = (d: number) => `${MONTH}-${String(d).padStart(2, "0")}`

function categoryId(name: string): number {
  for (const g of data.listCategoryGroups()) {
    const c = g.categories.find((x) => x.name === name)
    if (c) return c.id
  }
  throw new Error(`no category ${name}`)
}

let checking: number
beforeAll(() => {
  checking = data.createAccount("person", {
    name: "Checking",
    type: "checking",
    startingBalance: 200_000,
    startingDate: day(1),
  }).id
  data.importTransactions("import", checking, [
    { date: day(1), amount: -4_250, payee: "LIDL 1234" },
    { date: day(1), amount: -1_890, payee: "Cafe Central" },
    { date: day(1), amount: -95_000, payee: "Landlord" },
    { date: day(1), amount: -3_120, payee: "LIDL 1234" },
  ])
})

/** The /mcp handler as the client's fetch, so requests go through the token check. */
function httpClient(token?: string) {
  const transport = new StreamableHTTPClientTransport(
    new URL("http://florin.test/mcp"),
    {
      requestInit: token
        ? { headers: { authorization: `Bearer ${token}` } }
        : undefined,
      fetch: (url, init) => handleMcpRequest(new Request(url, init)),
    }
  )
  return { client: new Client({ name: "test", version: "1.0.0" }), transport }
}

type Result = { isError?: boolean; content: { type: string; text: string }[] }

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {}
) {
  const result = (await client.callTool({ name, arguments: args })) as Result
  const text = result.content[0].text
  if (result.isError) throw new Error(text)
  return JSON.parse(text) as Record<string, any>
}

describe("over HTTP", () => {
  let token: { id: number; name: string; token: string }
  let http: ReturnType<typeof httpClient>

  beforeAll(() => {
    token = data.createMcpToken("person", "Claude laptop")
    http = httpClient(token.token)
  })
  afterAll(() => http.client.close())

  test("without a token the answer is a clear 401, even with a session cookie", async () => {
    const response = await handleMcpRequest(
      new Request("http://florin.test/mcp", {
        method: "POST",
        headers: { cookie: "florin_session=whatever" },
        body: "{}",
      })
    )
    expect(response.status).toBe(401)
    expect((await response.json()).error).toMatch(/Authorization: Bearer/)
    const anonymous = httpClient()
    await expect(
      anonymous.client.connect(anonymous.transport)
    ).rejects.toThrow()
  })

  test("lists every tool with annotations", async () => {
    const { client, transport } = httpClient(token.token)
    await client.connect(transport)
    expect(client.getInstructions()).toMatch(/envelope budget/)
    const listed = (await client.listTools()).tools
    expect(listed.map((t) => t.name)).toEqual(tools.map((t) => t.name))
    const byName = new Map(listed.map((t) => [t.name, t]))
    expect(byName.get("overview")!.annotations).toMatchObject({
      readOnlyHint: true,
    })
    expect(byName.get("delete_transactions")!.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    })
    expect(byName.get("update_transactions")!.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    })
    for (const name of ["get_subscriptions", "get_dashboard_report"])
      expect(byName.get(name)?.annotations?.readOnlyHint).toBe(true)
    expect(byName.get("sync_snaptrade")?.annotations?.openWorldHint).toBe(true)
    for (const name of [
      "create_subscription",
      "update_subscription",
      "dismiss_subscription_suggestion",
      "sync_snaptrade",
    ])
      expect(byName.get(name)?.annotations?.readOnlyHint).toBe(false)
    await client.close()
  })

  test("a realistic session, recorded under the token's name", async () => {
    const { client, transport } = http
    await client.connect(transport)

    const lay = await call(client, "overview")
    expect(lay.currency).toBe("EUR")
    expect(lay.accounts).toEqual([
      expect.objectContaining({ name: "Checking", balance: 200_000 - 104_260 }),
    ])
    expect(lay.uncategorized).toBe(4)

    const found = await call(client, "search_transactions", {
      uncategorized: true,
    })
    expect(found.total).toBe(4)
    expect(found.items[0]).toMatchObject({ currency: "EUR" })

    const groceries = categoryId("Groceries")
    const dining = categoryId("Dining out")
    const rent = categoryId("Rent")
    const pick = (payee: string) =>
      payee === "Lidl 1234"
        ? groceries
        : payee === "Cafe Central"
          ? dining
          : rent
    const updated = await call(client, "update_transactions", {
      updates: found.items.map((t: { id: number; payee: string }) => ({
        id: t.id,
        categoryId: pick(t.payee),
      })),
    })
    expect(updated.updated).toBe(4)
    expect((await call(client, "overview")).uncategorized).toBe(0)

    // A foreign account with no exchange rate yet is named, not silently dropped.
    expect(lay.netWorthLeavesOut).toBeUndefined()
    const usd = data.createAccount("person", {
      name: "Broker USD",
      type: "investment",
      currency: "USD",
      startingBalance: 50_000,
    })
    const partial = await call(client, "overview")
    expect(partial.netWorthLeavesOut).toEqual([
      expect.objectContaining({ name: "Broker USD", currency: "USD" }),
    ])
    expect(partial.netWorthNote).toMatch(/exchange rate/)
    data.deleteAccount("person", usd.id)

    const set = await call(client, "set_budget", {
      month: MONTH,
      amounts: [
        { categoryId: groceries, amount: 30_000 },
        { categoryId: dining, amount: 5_000 },
        { categoryId: rent, amount: 95_000 },
      ],
    })
    expect(set).toMatchObject({ budgeted: 130_000, toBudget: 70_000 })

    const moved = await call(client, "move_money", {
      month: MONTH,
      moves: [
        { fromCategoryId: groceries, toCategoryId: dining, amount: 2_000 },
      ],
    })
    expect(moved.toBudget).toBe(70_000)
    expect(moved.categories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: dining,
          budgeted: 7_000,
          available: 5_110,
        }),
        expect.objectContaining({ id: groceries, budgeted: 28_000 }),
      ])
    )

    const assigned = await call(client, "move_money", {
      month: MONTH,
      moves: [{ fromCategoryId: null, toCategoryId: rent, amount: 1_000 }],
    })
    expect(assigned.toBudget).toBe(69_000)

    const report = await call(client, "get_report", {
      report: "spending",
      from: day(1),
      to: day(28),
    })
    expect(report.currency).toBe("EUR")
    expect(report.rows[0]).toMatchObject({
      categoryName: "Rent",
      amount: 95_000,
    })

    const log = await call(client, "get_activity", { actor: "mcp:" })
    expect(log.total).toBe(4 + 3 + 1 + 1)
    expect(new Set(log.items.map((c: { actor: string }) => c.actor))).toEqual(
      new Set(["mcp:Claude laptop"])
    )
    expect(data.listMcpTokens()[0].lastUsedAt).not.toBeNull()
  })

  test("cover_overspending plans what went over from the money not planned yet", async () => {
    const { client } = http
    const dining = categoryId("Dining out")
    await expect(
      call(client, "cover_overspending", { month: MONTH })
    ).rejects.toThrow(/nothing is over plan/)
    const card = data.createAccount("person", { name: "Card", type: "credit" })
    data.createTransaction("person", {
      accountId: card.id,
      date: day(3),
      amount: -6_000,
      categoryId: dining,
    })
    const result = await call(client, "cover_overspending", { month: MONTH })
    expect(result).toMatchObject({
      overspent: 0,
      toBudget: 69_000 - 890,
      covered: [{ categoryId: dining, name: "Dining out", amount: 890 }],
    })
  })

  test("the monthly goal: set, read in overview and get_budget_month, categories left out", async () => {
    const { client } = http
    const rent = categoryId("Rent")
    expect((await call(client, "overview")).budget.goal).toBeNull()
    const set = await call(client, "set_monthly_goal", { amount: 500_000 })
    expect(set.goal).toMatchObject({ amount: 500_000 })
    const spent = set.goal.spent
    await call(client, "save_category", { id: rent, outsideGoal: true })
    const listed = await call(client, "list_categories")
    expect(
      listed
        .flatMap((g: { categories: { id: number }[] }) => g.categories)
        .find((c: { id: number }) => c.id === rent)
    ).toMatchObject({ outsideGoal: true })
    const month = await call(client, "get_budget_month", { month: MONTH })
    expect(month.goal).toMatchObject({
      amount: 500_000,
      spent: spent - 95_000,
      left: 500_000 - (spent - 95_000),
    })
    expect((await call(client, "overview")).budget.goal.spent).toBe(
      spent - 95_000
    )
    await call(client, "save_category", { id: rent, outsideGoal: false })
    expect(
      (await call(client, "set_monthly_goal", { amount: null })).goal
    ).toBeNull()
  })

  test("bulk writes are all or nothing, and the error names the item", async () => {
    const before = data.listTransactions({ accountId: checking }).items
    await expect(
      call(http.client, "update_transactions", {
        updates: [
          { id: before[0].id, notes: "changed" },
          { id: before[1].id, categoryId: 999_999 },
        ],
      })
    ).rejects.toThrow(/item 2 of 2: category 999999 not found/)
    expect(data.getTransaction(before[0].id).notes).toBe("")
  })

  test("a transfer between currencies keeps each side's amount", async () => {
    const usd = data.createAccount("person", {
      name: "Brokerage cash",
      type: "savings",
      currency: "USD",
    })
    const added = await call(http.client, "add_transactions", {
      transactions: [
        {
          accountId: checking,
          date: day(2),
          amount: -10_000,
          transferAccountId: usd.id,
          transferAmount: 10_850,
        },
      ],
    })
    expect(added.items[0]).toMatchObject({
      amount: -10_000,
      currency: "EUR",
      transferAccount: "Brokerage cash",
      transferAmount: 10_850,
      transferCurrency: "USD",
    })
    const [leg] = data.listTransactions({ accountId: usd.id }).items
    expect(leg.amount).toBe(10_850)
  })

  test("rules: saved in order, applied with a dry run first, then on import", async () => {
    const { client } = http
    const shopping = categoryId("Shopping")
    const account = data.createAccount("person", {
      name: "Rules account",
      type: "checking",
    }).id
    data.importTransactions("import", account, [
      {
        date: day(2),
        amount: -2_000,
        payee: "BEA, Apple Pay",
        notes: "BEA, Apple Pay Corner Shop 12 NR:AB123, 01.02.26/10:00",
      },
    ])

    await expect(
      call(client, "save_rules", { rules: [{ pattern: "(oops", payee: "X" }] })
    ).rejects.toThrow(/rule \/\(oops\/ has a pattern that is not a valid/)
    const saved = await call(client, "save_rules", {
      rules: [
        {
          pattern: "^corner shop \\d",
          payee: "Corner Shop",
          categoryId: shopping,
        },
        {
          pattern: "^BEA, [^,]*?Pay\\s+(.+?)\\s+NR:",
          payee: "$1",
          position: 1,
        },
      ],
    })
    expect(saved.rules).toEqual([
      expect.objectContaining({ position: 1, payee: "$1" }),
      expect.objectContaining({
        position: 2,
        payee: "Corner Shop",
        categoryId: shopping,
        category: "Shopping",
      }),
    ])
    expect((await call(client, "list_rules")).rules).toEqual(saved.rules)

    const dry = await call(client, "apply_rules", {
      accountId: account,
      dryRun: true,
    })
    expect(dry).toMatchObject({ checked: 1, changed: 1, payeesRemoved: 1 })
    expect(dry.sample).toEqual([
      expect.objectContaining({
        bankText: "BEA, Apple Pay",
        payee: { from: "BEA, Apple Pay", to: "Corner Shop" },
        category: { from: null, to: "Shopping" },
      }),
    ])
    const applied = await call(client, "apply_rules", { accountId: account })
    expect(applied.change).toEqual(expect.any(Number))
    expect(data.listPayees({ search: "Apple Pay" }).total).toBe(0)

    const imported = await call(client, "import_transactions", {
      accountId: account,
      rows: [
        {
          date: day(3),
          amount: -900,
          payee: "BEA, Google Pay",
          notes: "BEA, Google Pay CORNER SHOP 7 NR:CD9, 02.02.26/11:00",
        },
      ],
    })
    expect(imported.added).toBe(1)
    expect(
      data
        .listTransactions({ accountId: account })
        .items.map((t) => [t.payeeName, t.categoryName])
    ).toEqual([
      ["Corner Shop", "Shopping"],
      ["Corner Shop", "Shopping"],
    ])

    await call(client, "delete_rules", {
      ids: saved.rules.map((r: { id: number }) => r.id),
    })
    expect(data.listRules()).toEqual([])
    const log = data.listActivity({
      actor: "mcp:Claude laptop",
      limit: 2,
    }).items
    expect(log.map((c) => c.summary)).toEqual([
      "Deleted rule /^corner shop \\d/ → Corner Shop · Shopping",
      "Deleted rule /^BEA, [^,]*?Pay\\s+(.+?)\\s+NR:/ → $1",
    ])
  })

  test("delete_payees is all or none and keeps the transactions", async () => {
    const payee = data.createPayee("person", "Short lived")
    await expect(
      call(http.client, "delete_payees", { ids: [payee.id, 999_999] })
    ).rejects.toThrow(/payee 999999 not found/)
    expect(
      await call(http.client, "delete_payees", { ids: [payee.id] })
    ).toEqual({
      deleted: 1,
    })
    expect(data.listPayees({ search: "Short lived" }).total).toBe(0)
  })

  test("suggest_transfers finds a pair that link_transfers links, in one Activity entry", async () => {
    const savings = data.createAccount("person", {
      name: "Rainy day",
      type: "savings",
    })
    data.importTransactions("import", checking, [
      {
        date: day(3),
        amount: -25_000,
        payee: "TO RAINY DAY",
        importedId: "a1",
      },
    ])
    data.importTransactions("import", savings.id, [
      {
        date: day(4),
        amount: 25_000,
        payee: "FROM CHECKING",
        importedId: "b1",
      },
    ])
    const suggested = await call(http.client, "suggest_transfers", {
      accountId: savings.id,
    })
    expect(suggested.total).toBe(1)
    const [{ out, into, days }] = suggested.items
    expect(out).toMatchObject({ amount: -25_000, account: "Checking" })
    expect(into).toMatchObject({ amount: 25_000, account: "Rainy day" })
    expect(days).toBe(1)

    const before = data.listActivity({ limit: 1 }).items[0].id
    const linked = await call(http.client, "link_transfers", {
      pairs: [[into.id, out.id]],
    })
    expect(linked.linked).toBe(1)
    expect(linked.pairs[0].out).toMatchObject({
      id: out.id,
      transferAccount: "Rainy day",
      bankText: "TO RAINY DAY",
    })
    const lines = data
      .listActivity({ limit: 10 })
      .items.filter((c) => c.id > before)
    expect(new Set(lines.map((c) => c.batch)).size).toBe(1)

    const found = await call(http.client, "search_transactions", {
      accountId: savings.id,
    })
    expect(found.items[0]).toMatchObject({
      transferId: out.id,
      transferAccount: "Checking",
    })
    await expect(
      call(http.client, "link_transfers", { pairs: [[into.id, out.id]] })
    ).rejects.toThrow(/both are already transfers/)
  })

  test("a revoked token is refused", async () => {
    const other = data.createMcpToken("person", "Old phone")
    data.deleteMcpToken("person", other.id)
    const response = await handleMcpRequest(
      new Request("http://florin.test/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${other.token}` },
        body: "{}",
      })
    )
    expect(response.status).toBe(401)
    expect((await response.json()).error).toMatch(/revoked/)
  })
})

describe("tokens", () => {
  test("names are unique and the token is only stored as a hash", () => {
    const created = data.createMcpToken("person", "Agent")
    expect(created.token).toMatch(/^florin_/)
    expect(() => data.createMcpToken("person", "agent")).toThrow(
      /already exists/
    )
    const listed = data.listMcpTokens().find((t) => t.id === created.id)!
    expect(Object.keys(listed).sort()).toEqual(
      ["createdAt", "id", "lastUsedAt", "name"].sort()
    )
    expect(listed.lastUsedAt).toBeNull()
    expect(data.useMcpToken(created.token)?.name).toBe("Agent")
    expect(data.useMcpToken(created.token + "x")).toBeNull()
  })
})

describe("dashboard finance tools", () => {
  useTempHome()
  let client: Client
  beforeAll(async () => {
    seedDemo()
    const token = data.createMcpToken("person", "Finance")
    const http = httpClient(token.token)
    client = http.client
    await client.connect(http.transport)
  })
  afterAll(() => client.close())

  test("subscription review is opt-in, reversible and never books a charge", async () => {
    const before = data.transactionsCsv()
    const initial = (await call(client, "get_subscriptions")) as Subscriptions
    expect(initial.subscriptions).toEqual([])
    const { key, name, amount, anchor, cadence, currency } =
      initial.suggestions.find((item) => item.name === "Spotify")!
    const plan = { name, amount, anchor, cadence, currency, suggestionKey: key }
    await expect(call(client, "create_subscription", plan)).rejects.toThrow()
    const confirmed = { ...plan, confirmed: true }
    await call(client, "dismiss_subscription_suggestion", {
      key,
      dismissed: true,
    })
    await expect(
      call(client, "create_subscription", confirmed)
    ).rejects.toThrow(/no longer/)
    await call(client, "dismiss_subscription_suggestion", {
      key,
      dismissed: false,
    })
    const { id } = await call(client, "create_subscription", confirmed)
    await expect(
      call(client, "create_subscription", confirmed)
    ).rejects.toThrow(/no longer/)
    await call(client, "update_subscription", {
      id,
      amount: 1500,
      active: false,
    })
    expect((await call(client, "get_subscriptions")).totals).toEqual([])
    await call(client, "update_subscription", { id, active: true })
    await call(client, "create_subscription", {
      name: "Manual",
      amount: 2000,
      currency: "JPY",
      cadence,
      anchor,
      confirmed: true,
    })
    const result = await call(client, "get_subscriptions")
    expect(result).toEqual(data.getSubscriptions())
    expect(result.totals).toMatchObject([
      { currency: "EUR", monthly: 1500 },
      { currency: "JPY", converted: null },
    ])
    expect(data.listActivity({ actor: "mcp:Finance" }).total).toBe(6)
    expect(data.transactionsCsv()).toBe(before)
  })

  test("dashboard breakdowns and the compact report keep their own shapes", async () => {
    const accountIds = [
      data.listAccounts().find((account) => account.onBudget)!.id,
    ]
    const query = { accountIds, from: day(1), to: day(7) }
    const reports = {
      net_worth: data.netWorthReport({ ...query, step: "week" }),
      spending: data.spendingReport(query),
      income_expenses: data.incomeExpenseReport(query),
      cash_flow: data.cashFlowReport(query),
    }
    for (const [report, expected] of Object.entries(reports)) {
      const result = await call(client, "get_dashboard_report", {
        ...query,
        report,
        ...(report === "net_worth" ? { step: "week" } : {}),
      })
      expect(result).toEqual({ currency: "EUR", report, ...expected })
    }
    expect(
      await call(client, "get_dashboard_report", {
        report: "spending_by_day",
        month: MONTH,
      })
    ).toMatchObject(data.spendingByDay(MONTH))
    await expect(
      call(client, "get_dashboard_report", {
        report: "spending_by_day",
        accountIds,
      })
    ).rejects.toThrow(/month/)
    expect(
      (await call(client, "get_report", { report: "spending" })).rows
    ).toEqual(data.spendingByCategory())
  })

  test("an exact transaction lookup respects report scope and other filters", async () => {
    const row = data.listTransactions({ search: "Spotify" }).items[0]
    const filters = {
      transactionId: row.id,
      accountIds: [row.accountId],
      categoryIds: [row.categoryId!],
      scope: "spending",
    }
    expect(await call(client, "search_transactions", filters)).toMatchObject({
      total: 1,
      items: [{ id: row.id, payeeId: row.payeeId }],
    })
    expect(
      (
        await call(client, "search_transactions", {
          ...filters,
          scope: "income",
        })
      ).items
    ).toEqual([])
    expect(
      (
        await call(client, "search_transactions", {
          ...filters,
          transactionId: 999999,
        })
      ).items
    ).toEqual([])
  })

  test("SnapTrade refresh only uses existing links, without disclosing keys or broker ids", async () => {
    const fake = await startFakeSnapTrade()
    vi.stubEnv("FLORIN_SNAPTRADE_URL", fake.url)
    try {
      await expect(call(client, "sync_snaptrade")).rejects.toThrow(/linked/)
      expect(fake.calls).toHaveLength(0)
      const linked = await connectSnapTrade("person", {
        clientId: FAKE_CLIENT_ID,
        consumerKey: FAKE_CONSUMER_KEY,
        snaptradeAccountId: FAKE_ACCOUNT,
        accountId: null,
      })
      const accountId = linked.accounts[0].id
      const before = data.listTransactions({ accountId }).total
      fake.activities.push({
        ...fake.activities[4],
        transaction_id: "mcp-new",
        date: "2026-12-03T00:00:00Z",
      })
      const result = await call(client, "sync_snaptrade")
      expect(result.accounts).toMatchObject([
        { id: accountId, value: 400000, lastError: null },
      ])
      expect(data.listTransactions({ accountId }).total).toBe(before + 1)
      for (const hidden of [
        FAKE_ACCOUNT,
        FAKE_CLIENT_ID,
        FAKE_CONSUMER_KEY,
        "externalId",
        "keys",
      ])
        expect(JSON.stringify(result).includes(hidden)).toBe(false)
      fake.disabled = true
      expect(
        (await call(client, "sync_snaptrade")).accounts[0].lastError
      ).toMatch(/broken/)
      expect(data.listTransactions({ accountId }).total).toBe(before + 1)
    } finally {
      vi.unstubAllEnvs()
      await fake.close()
    }
  })
})

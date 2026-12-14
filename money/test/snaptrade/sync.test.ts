// The SnapTrade connector against a fake SnapTrade with made-up numbers:
// signed requests with only the Personal key, connecting several brokerages
// (Schwab and tastytrade) into their own investment accounts, independent
// syncing when one account fails, unlinking one account alone, rows from
// Schwab's files not coming in twice, deposit pairing for tastytrade,
// upgrading an existing single-Schwab setup, and disconnecting.
import { readFileSync } from "node:fs"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest"
import { useTempHome } from "../setup"
import {
  FAKE_ACCOUNT,
  FAKE_CLIENT_ID,
  FAKE_CONSUMER_KEY,
  FAKE_TASTYTRADE_ACCOUNT,
  sampleActivities,
  sampleTastytradeActivities,
  startFakeSnapTrade,
} from "./fake-snaptrade"
import type { FakeSnapTrade } from "./fake-snaptrade"
import * as data from "@/server/data"
import { configPath } from "@/server/config"
import { db, schema } from "@/server/db"
import { getJob } from "@/server/jobs"
import { importSchwabFiles } from "@/server/schwab"
import { setSecret } from "@/server/secrets"
import {
  SNAPTRADE_JOB,
  SnapTradeError,
  connectSnapTrade,
  disconnectSnapTrade,
  getSnapTradeStatus,
  listSnapTradeAccounts,
  syncSnapTradeNow,
  unlinkSnapTradeAccount,
  updateSnapTradeKeys,
} from "@/server/snaptrade"
import { KEYS_KEY } from "@/server/snaptrade/sync"
import "@/server/job-list"

const home = useTempHome()

const keys = { clientId: FAKE_CLIENT_ID, consumerKey: FAKE_CONSUMER_KEY }
let fake: FakeSnapTrade

beforeAll(async () => {
  fake = await startFakeSnapTrade()
  process.env.FLORIN_SNAPTRADE_URL = fake.url
})
afterAll(async () => {
  delete process.env.FLORIN_SNAPTRADE_URL
  await fake.close()
})
beforeEach(() => {
  fake.calls.length = 0
  fake.disabled = false
  fake.tastytradeDisabled = false
  fake.failWith = null
  fake.failAccount = {}
  fake.activities = sampleActivities()
  fake.tastytradeActivities = sampleTastytradeActivities()
  fake.pageSize = 1000
})

const rows = (accountId: number) =>
  data
    .listTransactions({ accountId, limit: 1000 })
    .items.map((t) => ({
      date: t.date,
      amount: t.amount,
      payee: t.payeeName,
      notes: t.notes,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount)

describe("the SnapTrade connector", () => {
  test("lists the investment accounts with only the Personal key, signed", async () => {
    expect(await listSnapTradeAccounts(keys)).toEqual([
      {
        id: FAKE_ACCOUNT,
        name: "Schwab · Individual ****0001",
        currency: "USD",
      },
      {
        id: FAKE_TASTYTRADE_ACCOUNT,
        name: "tastytrade · Margin ****0002",
        currency: "USD",
      },
    ])
    expect(fake.calls.length).toBeGreaterThan(0)
    for (const call of fake.calls) {
      expect(call.params.clientId).toBe("set")
      expect(call.params.timestamp).toMatch(/^\d{10}$/)
      expect(call.params).not.toHaveProperty("userId")
      expect(call.params).not.toHaveProperty("userSecret")
    }
  })

  test("refuses a wrong key in plain words, keeping nothing", async () => {
    const error = await listSnapTradeAccounts({
      ...keys,
      consumerKey: "wrongConsumerKey0123456789",
    }).catch((e) => e)
    expect(error).toBeInstanceOf(SnapTradeError)
    expect(error.message).toMatch(/^SnapTrade doesn't accept these keys\./)
    expect(error.message).not.toContain(FAKE_CLIENT_ID)
    await expect(
      listSnapTradeAccounts({ ...keys, clientId: "PERS-OTHER" })
    ).rejects.toThrow("doesn't accept these keys")
    await expect(listSnapTradeAccounts({})).rejects.toThrow(
      "Paste the Client ID and Consumer Key"
    )
    expect(getSnapTradeStatus().keys.set).toBe(false)
  })

  test("refuses an account in another currency, or owned by another connection", async () => {
    const eur = data.createAccount("person", {
      name: "Euro broker",
      type: "investment",
      currency: "EUR",
      onBudget: false,
    }).id
    await expect(
      connectSnapTrade("person", {
        ...keys,
        snaptradeAccountId: FAKE_ACCOUNT,
        accountId: eur,
      })
    ).rejects.toThrow(
      "Schwab's account is in USD and Euro broker is in EUR. Pick a USD investment account, or create one."
    )
    await expect(
      connectSnapTrade("person", {
        ...keys,
        snaptradeAccountId: "not-there",
        accountId: null,
      })
    ).rejects.toThrow("SnapTrade has no such account")
    expect(getSnapTradeStatus().keys.set).toBe(false)
    data.deleteAccount("person", eur)
  })

  test("a failed first link never inherits a successful unconfigured job", async () => {
    await syncSnapTradeNow()
    expect(getJob(SNAPTRADE_JOB).lastSuccessAt).not.toBeNull()
    fake.disabled = true
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: null,
    })
    expect(status.accounts[0].lastError).toMatch(/broken/)
    expect(status.accounts[0].lastSyncAt).toBeNull()
    expect(status.lastSyncAt).toBeNull()
    fake.failWith = 503
    expect((await syncSnapTradeNow()).accounts[0].lastSyncAt).toBeNull()
    disconnectSnapTrade("person")
    data.deleteAccount("person", status.accounts[0].id)
  })

  test("connects into a new account and syncs holdings, value and transactions", async () => {
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: null,
    })
    expect(status).toMatchObject({
      configured: true,
      keys: { set: true },
      accounts: [
        {
          name: "Schwab",
          externalId: FAKE_ACCOUNT,
          currency: "USD",
          value: 400000,
          asOf: "2026-12-03",
          lastError: null,
        },
      ],
      lastError: null,
      running: false,
    })
    expect(status.lastSyncAt).not.toBeNull()
    expect(status.accounts[0].lastSyncAt).not.toBeNull()
    // The keys are in config.json, never in what the API answers.
    expect(JSON.stringify(status)).not.toContain(FAKE_CONSUMER_KEY)
    expect(JSON.stringify(status)).not.toContain(FAKE_CLIENT_ID)
    expect(readFileSync(configPath(), "utf8")).toContain(FAKE_CONSUMER_KEY)
    expect(configPath().startsWith(home.dir)).toBe(true)

    const account = data.getAccount(status.accounts[0].id)
    expect(account).toMatchObject({
      type: "investment",
      onBudget: false,
      provider: "snaptrade",
      externalId: FAKE_ACCOUNT,
      balance: 400000,
    })
    expect(
      data.listHoldings(account.id).map((h) => ({
        symbol: h.symbol,
        assetClass: h.assetClass,
        value: h.value,
        costBasis: h.costBasis,
        unrealizedPnl: h.unrealizedPnl,
      }))
    ).toEqual([
      {
        symbol: "VTI",
        assetClass: "etf",
        value: 250000,
        costBasis: 200000,
        unrealizedPnl: 50000,
      },
      {
        symbol: "VXUS",
        assetClass: "etf",
        value: 121000,
        costBasis: 110000,
        unrealizedPnl: 11000,
      },
      // The sweep fund is in the cash already, so it isn't a holding too.
      {
        symbol: "USD",
        assetClass: "cash",
        value: 29000,
        costBasis: null,
        unrealizedPnl: null,
      },
    ])
    expect(rows(account.id)).toEqual([
      {
        date: "2026-11-17",
        amount: 2840,
        payee: "VTI dividend",
        notes: "Qualified Dividend",
      },
      {
        date: "2026-11-18",
        amount: -426,
        payee: "VTI withholding tax",
        notes: "NRA Tax Adj",
      },
      {
        date: "2026-11-20",
        amount: 500000,
        payee: "Deposit",
        notes: "Contribution",
      },
      {
        date: "2026-11-25",
        amount: -280120,
        payee: "Bought 10 VTI",
        notes: "10 × US$280.12",
      },
      {
        date: "2026-11-30",
        amount: 137,
        payee: "Interest",
        notes: "SCHWAB1 INT 11/01-11/30",
      },
      {
        date: "2026-12-01",
        amount: 60435,
        payee: "Sold 10 VXUS",
        notes: "10 × US$60.50 · fee US$0.65",
      },
      {
        date: "2026-12-02",
        amount: -25000,
        payee: "Withdrawal",
        notes: "Withdrawal",
      },
      { date: "2026-12-02", amount: -1500, payee: "Fees", notes: "WIRE FEE" },
      {
        date: "2026-12-02",
        amount: 0,
        payee: "Split ABCD",
        notes: "3 ABCD · Stock split",
      },
    ])
    const activity = data.listActivity({ limit: 1 }).items[0]
    expect(activity.actor).toBe("bank-sync:Schwab")
  })

  test("a later sync asks only for recent transactions and adds only new ones", async () => {
    const id = getSnapTradeStatus().accounts[0].id
    const before = rows(id).length
    fake.pageSize = 2
    fake.activities.push({
      transaction_id: "t-div-vxus",
      type: "DIVIDEND",
      date: "2026-12-03T00:00:00Z",
      description: "Qualified Dividend",
      instrument: { kind: "etf", symbol: "VXUS" },
      priced_in: { kind: "cash", code: "USD" },
      amount: "12.34",
      price: null,
      units: "0",
      fee: "0",
    })
    const status = await syncSnapTradeNow()
    expect(status.lastError).toBeNull()
    expect(rows(id)).toHaveLength(before + 1)
    expect(rows(id).at(-1)).toMatchObject({ payee: "VXUS dividend" })
    const asked = fake.calls.filter((c) => c.path.endsWith("/transactions"))
    expect(asked[0].params.startDate).toBe("2026-11-02")
    expect(asked.length).toBeGreaterThan(1)
  })

  test("a broken link to Schwab says so in plain words and changes nothing", async () => {
    const id = getSnapTradeStatus().accounts[0].id
    const before = rows(id).length
    fake.disabled = true
    fake.activities.push({
      ...sampleActivities()[4],
      transaction_id: "t-new",
      date: "2026-12-03T00:00:00Z",
    })
    const status = await syncSnapTradeNow()
    expect(status.lastError).toBe(
      "SnapTrade's link to Schwab is broken, so Schwab isn't up to date. Open SnapTrade's dashboard, go to Connections and reconnect the brokerage; florin syncs again on its own once it's fixed."
    )
    expect(status.accounts[0].lastError).toBe(status.lastError)
    expect(rows(id)).toHaveLength(before)
    fake.disabled = false
    fake.failWith = 503
    expect((await syncSnapTradeNow()).lastError).toMatch(/busy right now/)
    fake.failWith = null
    expect((await syncSnapTradeNow()).lastError).toBeNull()
    expect(rows(id)).toHaveLength(before + 1)
  })

  test("links tastytrade alongside Schwab, syncs both independently, and unlinks one alone", async () => {
    const schwabId = getSnapTradeStatus().accounts[0].id

    // Linking tastytrade into Schwab's already-linked account is refused.
    await expect(
      connectSnapTrade("person", {
        snaptradeAccountId: FAKE_TASTYTRADE_ACCOUNT,
        accountId: schwabId,
      })
    ).rejects.toThrow("Schwab is already linked to another SnapTrade account")

    // Linking tastytrade into a new account keeps Schwab linked and names it after the brokerage.
    const linked = await connectSnapTrade("person", {
      snaptradeAccountId: FAKE_TASTYTRADE_ACCOUNT,
      accountId: null,
    })
    expect(linked.lastError).toBeNull()
    expect(linked.accounts).toHaveLength(2)
    expect(linked.accounts.map((a) => [a.name, a.value])).toEqual([
      ["Schwab", 400000],
      ["tastytrade", 150000],
    ])
    const tastyId = linked.accounts[1].id
    expect(data.getAccount(schwabId)).toMatchObject({
      provider: "snaptrade",
      externalId: FAKE_ACCOUNT,
    })
    expect(data.getAccount(tastyId)).toMatchObject({
      name: "tastytrade",
      type: "investment",
      currency: "USD",
      provider: "snaptrade",
      externalId: FAKE_TASTYTRADE_ACCOUNT,
      balance: 150000,
    })
    expect(data.listHoldings(tastyId).map((h) => [h.symbol, h.value])).toEqual([
      ["SPY", 116000],
      ["USD", 34000],
    ])
    expect(rows(tastyId)).toEqual([
      {
        date: "2026-11-21",
        amount: 150000,
        payee: "Deposit",
        notes: "Contribution",
      },
      {
        date: "2026-11-26",
        amount: -116000,
        payee: "Bought 2 SPY",
        notes: "2 × US$580.00",
      },
      {
        date: "2026-12-01",
        amount: 350,
        payee: "SPY dividend",
        notes: "Cash Dividend",
      },
    ])
    expect(data.listActivity({ limit: 1 }).items[0].actor).toBe(
      "bank-sync:tastytrade"
    )

    // Linking the same SnapTrade account a second time is refused without unlinking first.
    await expect(
      connectSnapTrade("person", {
        snaptradeAccountId: FAKE_TASTYTRADE_ACCOUNT,
        accountId: null,
      })
    ).rejects.toThrow("tastytrade's account is already linked to tastytrade")

    // When Schwab's connection breaks, tastytrade still syncs cleanly.
    const schwabBefore = rows(schwabId).length
    const tastyBefore = rows(tastyId).length
    fake.disabled = true
    fake.tastytradeActivities.push({
      transaction_id: "tt-int-1",
      type: "INTEREST",
      date: "2026-12-03T00:00:00Z",
      description: "Credit interest",
      instrument: null,
      priced_in: { kind: "cash", code: "USD" },
      amount: "2.15",
      price: null,
      units: "0",
      fee: "0",
    })
    const partial = await syncSnapTradeNow()
    expect(partial.lastError).toMatch(/link to Schwab is broken/)
    expect(partial.accounts[0].lastError).toMatch(/link to Schwab is broken/)
    expect(partial.accounts[1].lastError).toBeNull()
    expect(rows(schwabId)).toHaveLength(schwabBefore)
    expect(rows(tastyId)).toHaveLength(tastyBefore + 1)

    // A 503 on Schwab alone also doesn't stop tastytrade from syncing.
    fake.disabled = false
    fake.failAccount[FAKE_ACCOUNT] = 503
    fake.tastytradeActivities.push({
      transaction_id: "tt-fee-1",
      type: "FEE",
      date: "2026-12-03T00:00:00Z",
      description: "Regulatory fee",
      instrument: null,
      priced_in: { kind: "cash", code: "USD" },
      amount: "-0.50",
      price: null,
      units: "0",
      fee: "0",
    })
    const partial503 = await syncSnapTradeNow()
    expect(partial503.lastError).toMatch(/^Schwab: .*busy right now/)
    expect(partial503.accounts[0].lastError).toMatch(/busy right now/)
    expect(partial503.accounts[1].lastError).toBeNull()
    expect(rows(tastyId)).toHaveLength(tastyBefore + 2)

    // A connection-level failure replaces stale per-account errors instead of hiding behind them.
    fake.failAccount = {}
    fake.failWith = 503
    const whole503 = await syncSnapTradeNow()
    expect(whole503.lastError).toMatch(/busy right now/)
    expect(whole503.accounts.map((a) => a.lastError)).toEqual([null, null])
    fake.failWith = null

    // Updating keys keeps both linked accounts and refuses bad keys.
    await expect(
      updateSnapTradeKeys({
        ...keys,
        consumerKey: "wrongConsumerKey0123456789",
      })
    ).rejects.toThrow("doesn't accept these keys")
    const rekeyed = await updateSnapTradeKeys(keys)
    expect(rekeyed.lastError).toBeNull()
    expect(rekeyed.accounts).toHaveLength(2)

    // Unlinking a failing account clears its stale error when the other is healthy.
    fake.tastytradeDisabled = true
    const tastyBroken = await syncSnapTradeNow()
    expect(tastyBroken.lastError).toMatch(/link to tastytrade is broken/)
    const afterUnlink = unlinkSnapTradeAccount("person", tastyId)
    expect(afterUnlink.configured).toBe(true)
    expect(afterUnlink.keys.set).toBe(true)
    expect(afterUnlink.accounts.map((a) => a.id)).toEqual([schwabId])
    expect(afterUnlink.lastError).toBeNull()
    expect(data.getAccount(tastyId).provider).toBeNull()
    expect(rows(tastyId)).toHaveLength(tastyBefore + 2)
    expect(data.getAccount(schwabId).provider).toBe("snaptrade")

    // Unlinking an already-manual account is refused.
    expect(() => unlinkSnapTradeAccount("person", tastyId)).toThrow(
      "isn't linked to SnapTrade"
    )
    data.deleteAccount("person", tastyId)
  })

  test("disconnecting forgets the keys and keeps every linked account by hand", async () => {
    const schwabId = getSnapTradeStatus().accounts[0].id
    const tastyId = (
      await connectSnapTrade("person", {
        snaptradeAccountId: FAKE_TASTYTRADE_ACCOUNT,
        accountId: null,
      })
    ).accounts.find((a) => a.externalId === FAKE_TASTYTRADE_ACCOUNT)!.id
    const status = disconnectSnapTrade("person")
    expect(status).toMatchObject({
      configured: false,
      keys: { set: false },
      accounts: [],
      lastError: null,
    })
    expect(readFileSync(configPath(), "utf8")).not.toContain(FAKE_CONSUMER_KEY)
    for (const id of [schwabId, tastyId]) {
      expect(data.getAccount(id).provider).toBeNull()
      expect(rows(id).length).toBeGreaterThan(0)
      data.deleteAccount("person", id)
    }
  })

  test("connecting an account filled from Schwab's files doesn't bring its rows in twice", async () => {
    const schwab = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    importSchwabFiles("person", schwab, {
      transactions: readFileSync(
        new URL("../fixtures/schwab/transactions.csv", import.meta.url),
        "utf8"
      ),
    })
    const fromFile = rows(schwab)
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: schwab,
    })
    expect(status.lastError).toBeNull()
    expect(status.accounts.map((a) => a.id)).toEqual([schwab])
    const after = rows(schwab)
    // The file's buy, deposit, dividend and tax stay as they were; only
    // SnapTrade's other rows are new.
    expect(after).toHaveLength(fromFile.length + 5)
    for (const payee of [
      "Bought 10 VTI",
      "VTI dividend",
      "VTI withholding tax",
      "Deposit",
    ])
      expect(after.filter((r) => r.payee === payee)).toEqual(
        fromFile.filter((r) => r.payee === payee)
      )
    // A second sync finds them all known.
    await syncSnapTradeNow()
    expect(rows(schwab)).toHaveLength(after.length)
    disconnectSnapTrade("person")
    data.deleteAccount("person", schwab)
  })

  test("equal deposits from Schwab's file and SnapTrade pair one to one, days apart", async () => {
    const id = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    importSchwabFiles("person", id, {
      transactions: [
        `"Transactions  for account Individual ...999 as of 11/30/2026 09:41 PM ET"`,
        `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"`,
        `"11/04/2026","MoneyLink Transfer","","Tfr EXAMPLE BANK, A HOLDER","","","","$100.00"`,
        `"11/01/2026","MoneyLink Transfer","","Tfr EXAMPLE BANK, A HOLDER","","","","$100.00"`,
        `Transactions Total,"","","","","","","$200.00"`,
      ].join("\n"),
    })
    const deposit = (transaction_id: string, date: string) => ({
      transaction_id,
      type: "CONTRIBUTION",
      date,
      description: "Tfr EXAMPLE BANK, A HOLDER",
      instrument: null,
      priced_in: { kind: "cash", code: "USD" },
      amount: "100",
      price: null,
      units: "0",
      fee: "0",
    })
    // SnapTrade dates each two days after the file.
    fake.activities = [
      deposit("t-dep-1", "2026-11-03T00:00:00Z"),
      deposit("t-dep-2", "2026-11-06T00:00:00Z"),
    ]
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: id,
    })
    expect(status.lastError).toBeNull()
    expect(rows(id).map((r) => r.amount)).toEqual([10000, 10000])
    disconnectSnapTrade("person")
    data.deleteAccount("person", id)
  })

  test("SnapTrade's deposits take over the rule's transfer legs one to one, days apart", async () => {
    const schwab = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    const bank = data.createAccount("person", {
      name: "Dollar current",
      type: "checking",
      currency: "USD",
    }).id
    data.linkAccount("person", bank, {
      provider: "enablebanking",
      externalId: "usd-1",
    })
    data.saveRules("person", [
      { pattern: "to schwab one", transferAccountId: schwab },
    ])
    // Two $100 transfers from the bank three days apart: the rule makes a
    // leg in Schwab One for each, on the bank's dates.
    data.importTransactions("bank-sync:Test Bank", bank, [
      {
        importedId: "b1",
        date: "2026-11-01",
        amount: -10_000,
        payee: "Transfer to Schwab One",
      },
      {
        importedId: "b2",
        date: "2026-11-04",
        amount: -10_000,
        payee: "Transfer to Schwab One",
      },
    ])
    expect(rows(schwab)).toHaveLength(2)
    const deposit = (transaction_id: string, date: string) => ({
      transaction_id,
      type: "CONTRIBUTION",
      date,
      description: "Tfr EXAMPLE BANK, A HOLDER",
      instrument: null,
      priced_in: { kind: "cash", code: "USD" },
      amount: "100",
      price: null,
      units: "0",
      fee: "0",
    })
    // The brokerage books each two days after the bank sent it.
    fake.activities = [
      deposit("t-dep-1", "2026-11-03T00:00:00Z"),
      deposit("t-dep-2", "2026-11-06T00:00:00Z"),
    ]
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: schwab,
    })
    expect(status.lastError).toBeNull()
    expect(rows(schwab).map((r) => [r.date, r.amount])).toEqual([
      ["2026-11-03", 10_000],
      ["2026-11-06", 10_000],
    ])
    disconnectSnapTrade("person")
    data.deleteAccount("person", schwab)
    data.deleteAccount("person", bank)
  })

  test("SnapTrade's deposits take over a euro bank's transfer legs one to one, amounts close", async () => {
    const schwab = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    const bank = data.createAccount("person", {
      name: "Euro current",
      type: "checking",
      currency: "EUR",
    }).id
    data.linkAccount("person", bank, {
      provider: "enablebanking",
      externalId: "eur-1",
    })
    data.saveFxRates("person", [
      { date: "2026-10-30", currency: "USD", rate: 1 },
    ])
    data.saveRules("person", [
      { pattern: "to schwab one", transferAccountId: schwab },
    ])
    // €1000 and €1060 a day apart: the rule makes legs of $1000 and $1060
    // at the day's rate.
    data.importTransactions("bank-sync:Test Bank", bank, [
      {
        importedId: "b1",
        date: "2026-11-01",
        amount: -100_000,
        payee: "Transfer to Schwab One",
      },
      {
        importedId: "b2",
        date: "2026-11-02",
        amount: -106_000,
        payee: "Transfer to Schwab One",
      },
    ])
    expect(rows(schwab).map((r) => r.amount)).toEqual([100_000, 106_000])
    const deposit = (transaction_id: string, date: string, amount: string) => ({
      transaction_id,
      type: "CONTRIBUTION",
      date,
      description: "Tfr EXAMPLE BANK, A HOLDER",
      instrument: null,
      priced_in: { kind: "cash", code: "USD" },
      amount,
      price: null,
      units: "0",
      fee: "0",
    })
    // The bank's rate made $1030 of the €1060 and $1000 of the €1000; the
    // $1030 is within 3% of both legs, the $1000 only of the first.
    fake.activities = [
      deposit("t-dep-2", "2026-11-03T00:00:00Z", "1030"),
      deposit("t-dep-1", "2026-11-04T00:00:00Z", "1000"),
    ]
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: schwab,
    })
    expect(status.lastError).toBeNull()
    expect(rows(schwab).map((r) => [r.date, r.amount])).toEqual([
      ["2026-11-03", 103_000],
      ["2026-11-04", 100_000],
    ])
    disconnectSnapTrade("person")
    data.deleteAccount("person", schwab)
    data.deleteAccount("person", bank)
  })

  test("tastytrade deposits pair with bank rule transfer legs and Schwab-file dedupe does not touch tastytrade rows", async () => {
    const tasty = data.createAccount("person", {
      name: "tastytrade",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    const bank = data.createAccount("person", {
      name: "Euro checking",
      type: "checking",
      currency: "EUR",
    }).id
    data.linkAccount("person", bank, {
      provider: "enablebanking",
      externalId: "eur-tt",
    })
    data.saveFxRates("person", [
      { date: "2026-10-30", currency: "USD", rate: 1 },
    ])
    data.saveRules("person", [
      { pattern: "to tastytrade", transferAccountId: tasty },
    ])
    // A manual/CSV row in tastytrade (NOT from Schwab's files) must not be
    // adopted by Schwab-file dedupe.
    data.importTransactions("import:manual.csv", tasty, [
      {
        date: "2026-11-26",
        amount: -116_000,
        payee: "Manual trade note",
      },
    ])
    // Two euro bank transfers before tastytrade is linked: the rule creates
    // transfer legs in tastytrade.
    data.importTransactions("bank-sync:Test Bank", bank, [
      {
        importedId: "tt-bank-1",
        date: "2026-11-01",
        amount: -100_000,
        payee: "Wire to tastytrade",
      },
      {
        importedId: "tt-bank-2",
        date: "2026-11-02",
        amount: -106_000,
        payee: "Wire to tastytrade",
      },
    ])
    const deposit = (
      transaction_id: string,
      date: string,
      amount: string,
      type = "CONTRIBUTION",
      instrument: { kind: string; symbol: string } | null = null
    ) => ({
      transaction_id,
      type,
      date,
      description: "ACH DEPOSIT",
      instrument,
      priced_in: { kind: "cash", code: "USD" },
      amount,
      price: null,
      units: "0",
      fee: "0",
    })
    fake.tastytradeActivities = [
      deposit("tt-dep-2", "2026-11-03T00:00:00Z", "1030"),
      deposit("tt-dep-1", "2026-11-04T00:00:00Z", "1000"),
      {
        transaction_id: "tt-buy-spy",
        type: "BUY",
        date: "2026-11-26T00:00:00Z",
        description: "SPDR S&P 500 ETF TRUST",
        instrument: { kind: "etf", symbol: "SPY" },
        priced_in: { kind: "cash", code: "USD" },
        amount: "-1160.00",
        price: "580.00",
        units: "2",
        fee: "0",
      },
    ]

    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_TASTYTRADE_ACCOUNT,
      accountId: tasty,
    })
    expect(status.lastError).toBeNull()

    // Both pre-existing transfer legs were adopted one to one (no double count),
    // linked to the bank rows, while the non-Schwab manual CSV row was left alone.
    const tastyTxns = data.listTransactions({
      accountId: tasty,
      limit: 100,
    }).items
    const deposits = tastyTxns
      .filter((t) => t.amount > 0)
      .sort((a, b) => a.date.localeCompare(b.date))
    expect(deposits.map((t) => [t.date, t.amount, !!t.transferId])).toEqual([
      ["2026-11-03", 103_000, true],
      ["2026-11-04", 100_000, true],
    ])
    // Both the manual CSV row and the SnapTrade BUY exist (Schwab-file dedupe did NOT misfire).
    expect(tastyTxns.filter((t) => t.amount === -116_000)).toHaveLength(2)

    // Ongoing sync after tastytrade is linked: a new bank transfer waits for
    // tastytrade's cash transfer (including cash instrument), then links one to one.
    data.importTransactions("bank-sync:Test Bank", bank, [
      {
        importedId: "tt-bank-3",
        date: "2026-11-28",
        amount: -50_000,
        payee: "Wire to tastytrade",
      },
    ])
    fake.tastytradeActivities.push(
      deposit("tt-dep-3", "2026-11-30T00:00:00Z", "495", "TRANSFER", {
        kind: "cash",
        symbol: "USD",
      })
    )
    expect((await syncSnapTradeNow()).lastError).toBeNull()
    const afterOngoing = data
      .listTransactions({ accountId: tasty, limit: 100 })
      .items.filter((t) => t.amount > 0)
      .sort((a, b) => a.date.localeCompare(b.date))
    expect(afterOngoing.map((t) => [t.date, t.amount, !!t.transferId])).toEqual(
      [
        ["2026-11-03", 103_000, true],
        ["2026-11-04", 100_000, true],
        ["2026-11-30", 49_500, true],
      ]
    )

    disconnectSnapTrade("person")
    data.deleteAccount("person", tasty)
    data.deleteAccount("person", bank)
  })

  test("linking before the first post-upgrade sync carries success to the legacy account only", async () => {
    const original = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: null,
    })
    const prior = getJob(SNAPTRADE_JOB).lastSuccessAt
    expect(prior).not.toBeNull()
    db()
      .delete(schema.settings)
      .where(eq(schema.settings.key, "snaptrade.state"))
      .run()
    fake.disabled = true
    fake.tastytradeDisabled = true
    const status = await connectSnapTrade("person", {
      snaptradeAccountId: FAKE_TASTYTRADE_ACCOUNT,
      accountId: null,
    })
    expect(status.accounts[0].id).toBe(original.accounts[0].id)
    expect(status.accounts.map((account) => account.lastSyncAt)).toEqual([
      prior,
      null,
    ])
    disconnectSnapTrade("person")
    for (const account of status.accounts)
      data.deleteAccount("person", account.id)
  })

  test("an existing single-Schwab setup survives the upgrade with no action and nothing re-imported", async () => {
    // Simulate a database upgraded from the single-account SnapTrade release:
    // keys in config.json, Schwab linked with provider="snaptrade", existing
    // snaptrade:* transactions, jobs row with lastSuccessAt, and NO snaptrade.state row.
    setSecret(KEYS_KEY, JSON.stringify(keys))
    const schwab = data.createAccount("person", {
      name: "Schwab",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    data.linkAccount("person", schwab, {
      provider: "snaptrade",
      externalId: FAKE_ACCOUNT,
    })
    data.setAccountValue("bank-sync:Schwab", schwab, "2026-12-03", 400000)
    data.importTransactions("bank-sync:Schwab", schwab, [
      {
        importedId: "snaptrade:t-buy-vti",
        date: "2026-11-25",
        amount: -280120,
        payee: "Bought 10 VTI",
        notes: "10 × US$280.12",
      },
      {
        importedId: "snaptrade:t-moneylink",
        date: "2026-11-20",
        amount: 500000,
        payee: "Deposit",
        notes: "Contribution",
      },
    ])
    const priorSync = "2026-12-03T15:00:00.000Z"
    db()
      .insert(schema.jobs)
      .values({
        name: SNAPTRADE_JOB,
        lastStartedAt: priorSync,
        lastSuccessAt: priorSync,
        lastError: null,
      })
      .onConflictDoUpdate({
        target: schema.jobs.name,
        set: { lastSuccessAt: priorSync, lastError: null },
      })
      .run()
    db()
      .delete(schema.settings)
      .where(eq(schema.settings.key, "snaptrade.state"))
      .run()

    const beforeIds = new Map(
      data
        .listTransactions({ accountId: schwab, limit: 100 })
        .items.map((t) => [t.importedId, t.id])
    )

    // Immediately after upgrade, status shows the existing Schwab account intact.
    const beforeSync = getSnapTradeStatus()
    expect(beforeSync).toMatchObject({
      configured: true,
      keys: { set: true },
      lastSyncAt: priorSync,
      lastError: null,
      accounts: [
        {
          id: schwab,
          name: "Schwab",
          externalId: FAKE_ACCOUNT,
          value: 400000,
          asOf: "2026-12-03",
          lastSyncAt: priorSync,
          lastError: null,
        },
      ],
    })

    // Syncing with no action keeps existing rows untouched (same ids, no duplicates)
    // and brings in only genuinely new rows.
    fake.activities = [
      sampleActivities()[0], // t-buy-vti (already in DB)
      sampleActivities()[1], // t-moneylink (already in DB)
      {
        transaction_id: "t-new-div",
        type: "DIVIDEND",
        date: "2026-12-04T00:00:00Z",
        description: "Qualified Dividend",
        instrument: { kind: "etf", symbol: "VTI" },
        priced_in: { kind: "cash", code: "USD" },
        amount: "15.00",
        price: null,
        units: "0",
        fee: "0",
      },
    ]
    const afterSync = await syncSnapTradeNow()
    expect(afterSync.lastError).toBeNull()
    expect(afterSync.accounts).toHaveLength(1)
    const txnsAfter = data.listTransactions({
      accountId: schwab,
      limit: 100,
    }).items
    expect(txnsAfter).toHaveLength(3)
    for (const [impId, origId] of beforeIds) {
      expect(txnsAfter.find((t) => t.importedId === impId)?.id).toBe(origId)
    }

    // Adding tastytrade alongside the upgraded Schwab keeps Schwab untouched.
    const withTasty = await connectSnapTrade("person", {
      snaptradeAccountId: FAKE_TASTYTRADE_ACCOUNT,
      accountId: null,
    })
    expect(withTasty.lastError).toBeNull()
    expect(withTasty.accounts.map((a) => a.name)).toEqual([
      "Schwab",
      "tastytrade",
    ])
    expect(
      data.listTransactions({ accountId: schwab, limit: 100 }).items
    ).toHaveLength(3)

    const tastyId = withTasty.accounts[1].id
    disconnectSnapTrade("person")
    data.deleteAccount("person", schwab)
    data.deleteAccount("person", tastyId)
  })

  test("a split and a journal of shares from Schwab's file and SnapTrade show once", async () => {
    const id = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    importSchwabFiles("person", id, {
      transactions: [
        `"Transactions  for account Individual ...999 as of 11/30/2026 09:41 PM ET"`,
        `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"`,
        `"11/12/2026","Stock Split","ABCD","ABCD CORP","30","","",""`,
        `"11/02/2026","Journaled Shares","WXYZ","WXYZ INC","12","","",""`,
        `Transactions Total,"","","","","","",""`,
      ].join("\n"),
    })
    const fromFile = rows(id)
    expect(fromFile.map((r) => r.payee)).toEqual([
      "Journaled Shares WXYZ",
      "Stock Split ABCD",
    ])
    const shares = (
      transaction_id: string,
      type: string,
      date: string,
      symbol: string,
      units: string
    ) => ({
      transaction_id,
      type,
      date,
      description: "Made-up shares",
      instrument: { kind: "stock", symbol },
      priced_in: { kind: "cash", code: "USD" },
      amount: "0",
      price: null,
      units,
      fee: "0",
    })
    // SnapTrade words them "Split" and "Transfer", a day after the file.
    fake.activities = [
      shares("t-journal", "TRANSFER", "2026-11-03T00:00:00Z", "WXYZ", "12"),
      shares("t-split", "SPLIT", "2026-11-13T00:00:00Z", "ABCD", "30"),
    ]
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: id,
    })
    expect(status.lastError).toBeNull()
    expect(rows(id)).toEqual(fromFile)
    await syncSnapTradeNow()
    expect(rows(id)).toEqual(fromFile)
    disconnectSnapTrade("person")
    data.deleteAccount("person", id)
  })

  test("a split from Schwab's file whose memo the person edited shows once after SnapTrade", async () => {
    const id = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    importSchwabFiles("person", id, {
      transactions: [
        `"Transactions  for account Individual ...999 as of 11/30/2026 09:41 PM ET"`,
        `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"`,
        `"11/12/2026","Stock Split","ABCD","ABCD CORP","30","","",""`,
        `Transactions Total,"","","","","","",""`,
      ].join("\n"),
    })
    const split = data.listTransactions({ accountId: id, limit: 10 }).items[0]
    data.updateTransaction("person", split.id, { notes: "2-for-1 split" })
    const fromFile = rows(id)
    fake.activities = [
      {
        transaction_id: "t-split",
        type: "SPLIT",
        date: "2026-11-13T00:00:00Z",
        description: "Made-up shares",
        instrument: { kind: "stock", symbol: "ABCD" },
        priced_in: { kind: "cash", code: "USD" },
        amount: "0",
        price: null,
        units: "30",
        fee: "0",
      },
    ]
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: id,
    })
    expect(status.lastError).toBeNull()
    expect(rows(id)).toEqual(fromFile)
    disconnectSnapTrade("person")
    data.deleteAccount("person", id)
  })
})

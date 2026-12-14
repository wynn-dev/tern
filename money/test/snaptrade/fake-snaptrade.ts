// A fake SnapTrade API for tests and development, with made-up numbers. It
// behaves like the real one where florin cares: every request must carry
// clientId and timestamp and a Signature header that is the HMAC-SHA256 of
// {"content":null,"path":…,"query":…} keyed with the consumer key (else 401,
// code 1076, as SnapTrade answers); it serves a Schwab account and a
// tastytrade account with their connections, balances, positions and paged
// transactions.
//
// Development: node test/snaptrade/fake-snaptrade.ts [port]
// then start florin with FLORIN_SNAPTRADE_URL=http://127.0.0.1:<port>, and
// connect with the Client ID and Consumer Key below.
import { createHmac } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import type { RawActivity } from "@/server/snaptrade/client"

export const FAKE_CLIENT_ID = "PERS-FAKE-CLIENT-01"
export const FAKE_CONSUMER_KEY =
  "fakeConsumerKey0123456789abcdefABCDEF0123456789"
export const FAKE_ACCOUNT = "4d7c1f0e-0000-4000-8000-000000000001"
export const FAKE_TASTYTRADE_ACCOUNT = "4d7c1f0e-0000-4000-8000-000000000002"
const SCHWAB_CONNECTION = "c0ec7000-0000-4000-8000-000000000001"
const TASTYTRADE_CONNECTION = "c0ec7000-0000-4000-8000-000000000002"

export type FakeSnapTrade = {
  url: string
  /** Every request: its path and query parameters (clientId replaced by "set"). */
  calls: { path: string; params: Record<string, string> }[]
  /** The connection to Schwab is broken (re-link in SnapTrade). */
  disabled: boolean
  /** The connection to tastytrade is broken (re-link in SnapTrade). */
  tastytradeDisabled: boolean
  /** Answer every request with this HTTP status. */
  failWith: number | null
  /** Answer requests for a specific SnapTrade account id with this HTTP status. */
  failAccount: Record<string, number>
  activities: RawActivity[]
  tastytradeActivities: RawActivity[]
  /** Transactions per page, to test paging. */
  pageSize: number
  close: () => Promise<void>
}

const AS_OF = "2026-12-03T14:30:00.000Z"

/** Made-up activities mirroring Schwab's sample file's November rows, plus newer ones. */
export function sampleActivities(): RawActivity[] {
  const usd = { kind: "cash", code: "USD" }
  const vti = {
    kind: "etf",
    symbol: "VTI",
    description: "VANGUARD TOTAL STOCK MARKET ETF",
  }
  const base = { priced_in: usd, price: null, units: "0", fee: "0" }
  return [
    {
      ...base,
      transaction_id: "t-buy-vti",
      type: "BUY",
      date: "2026-11-25T00:00:00Z",
      description: "VANGUARD TOTAL STOCK MARKET ETF",
      instrument: vti,
      amount: "-2801.20",
      price: "280.12",
      units: "10",
    },
    {
      ...base,
      transaction_id: "t-moneylink",
      type: "CONTRIBUTION",
      date: "2026-11-20T00:00:00Z",
      description: "Tfr EXAMPLE BANK, A HOLDER",
      instrument: null,
      amount: "5000",
    },
    {
      ...base,
      transaction_id: "t-tax-vti",
      type: "TAX",
      date: "2026-11-18T00:00:00Z",
      description: "NRA Tax Adj",
      instrument: vti,
      amount: "-4.26",
    },
    {
      ...base,
      transaction_id: "t-div-vti",
      type: "DIVIDEND",
      date: "2026-11-17T00:00:00Z",
      description: "Qualified Dividend",
      instrument: vti,
      amount: "28.40",
    },
    {
      ...base,
      transaction_id: "t-int-nov",
      type: "INTEREST",
      date: "2026-11-30T00:00:00Z",
      description: "SCHWAB1 INT 11/01-11/30",
      instrument: null,
      amount: "1.37",
    },
    {
      ...base,
      transaction_id: "t-sell-vxus",
      type: "SELL",
      date: "2026-12-01T00:00:00Z",
      description: "VANGUARD TOTAL INTL STOCK ETF",
      instrument: { kind: "etf", symbol: "VXUS" },
      amount: "604.35",
      price: "60.50",
      units: "-10",
      fee: "0.65",
    },
    {
      ...base,
      transaction_id: null,
      type: "SPLIT",
      date: "2026-12-02T00:00:00Z",
      description: "Stock split",
      instrument: { kind: "stock", symbol: "ABCD" },
      amount: "0",
      units: "3",
    },
    {
      ...base,
      transaction_id: "t-wire-out",
      type: "WITHDRAWAL",
      date: "2026-12-02T00:00:00Z",
      description: "WIRED FUNDS DISBURSED TO A HOLDER",
      instrument: null,
      amount: "-250",
    },
    {
      ...base,
      transaction_id: "t-fee",
      type: "FEE",
      date: "2026-12-02T00:00:00Z",
      description: "WIRE FEE",
      instrument: null,
      amount: "-15",
    },
  ]
}

/** Made-up activities for the fake tastytrade account. */
export function sampleTastytradeActivities(): RawActivity[] {
  const usd = { kind: "cash", code: "USD" }
  const spy = {
    kind: "etf",
    symbol: "SPY",
    description: "SPDR S&P 500 ETF TRUST",
  }
  const base = { priced_in: usd, price: null, units: "0", fee: "0" }
  return [
    {
      ...base,
      transaction_id: "tt-deposit-1",
      type: "CONTRIBUTION",
      date: "2026-11-21T00:00:00Z",
      description: "ACH DEPOSIT EXAMPLE BANK",
      instrument: null,
      amount: "1500",
    },
    {
      ...base,
      transaction_id: "tt-buy-spy",
      type: "BUY",
      date: "2026-11-26T00:00:00Z",
      description: "SPDR S&P 500 ETF TRUST",
      instrument: spy,
      amount: "-1160.00",
      price: "580.00",
      units: "2",
    },
    {
      ...base,
      transaction_id: "tt-div-spy",
      type: "DIVIDEND",
      date: "2026-12-01T00:00:00Z",
      description: "Cash Dividend",
      instrument: spy,
      amount: "3.50",
    },
  ]
}

export async function startFakeSnapTrade(port = 0): Promise<FakeSnapTrade> {
  const fake: FakeSnapTrade = {
    url: "",
    calls: [],
    disabled: false,
    tastytradeDisabled: false,
    failWith: null,
    failAccount: {},
    activities: sampleActivities(),
    tastytradeActivities: sampleTastytradeActivities(),
    pageSize: 1000,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fake")
    const query = url.search.slice(1)
    const params = Object.fromEntries(url.searchParams)
    fake.calls.push({
      path: url.pathname,
      params: { ...params, clientId: params.clientId ? "set" : "" },
    })
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" })
      res.end(JSON.stringify(body))
    }
    const signature = createHmac("sha256", FAKE_CONSUMER_KEY)
      .update(JSON.stringify({ content: null, path: url.pathname, query }))
      .digest("base64")
    if (params.clientId !== FAKE_CLIENT_ID)
      return send(401, {
        detail: `Invalid clientId provided - ${params.clientId}`,
        status_code: 401,
        code: "1083",
      })
    if (req.headers.signature !== signature || !params.timestamp)
      return send(401, {
        detail: "Unable to verify signature sent",
        status_code: 401,
        code: "1076",
      })
    if (fake.failWith)
      return send(fake.failWith, { detail: "failed", code: "0000" })

    const path = url.pathname
    if (path === "/accounts/all")
      return send(200, {
        results: [
          {
            kind: "investment",
            id: FAKE_ACCOUNT,
            connection_id: SCHWAB_CONNECTION,
            display_name: "Individual ****0001",
            masked_account_number: "****0001",
            net_value: { amount: 4000, currency: "USD" },
          },
          {
            kind: "investment",
            id: FAKE_TASTYTRADE_ACCOUNT,
            connection_id: TASTYTRADE_CONNECTION,
            display_name: "Margin ****0002",
            masked_account_number: "****0002",
            net_value: { amount: 1500, currency: "USD" },
          },
          {
            kind: "deposit",
            id: "d0000000-0000-4000-8000-000000000002",
            connection_id: SCHWAB_CONNECTION,
            display_name: "Checking ****0002",
          },
        ],
      })
    if (path === "/authorizations")
      return send(200, [
        {
          id: SCHWAB_CONNECTION,
          disabled: fake.disabled,
          brokerage: { name: "Schwab", display_name: "Schwab" },
        },
        {
          id: TASTYTRADE_CONNECTION,
          disabled: fake.tastytradeDisabled,
          brokerage: { name: "tastytrade", display_name: "tastytrade" },
        },
      ])
    const m = /^\/accounts\/([^/]+)\/(.+)$/.exec(path)
    if (!m) return send(404, { detail: "Not found", code: "1011" })
    const accountId = m[1]
    if (fake.failAccount[accountId])
      return send(fake.failAccount[accountId], {
        detail: "failed",
        code: "0000",
      })

    if (accountId === FAKE_ACCOUNT) {
      if (m[2] === "balances/v2")
        return send(200, {
          account_id: FAKE_ACCOUNT,
          net_value: { amount: "4000.00", currency: "USD" },
          cash: [{ currency: "USD", amount: "290.00" }],
          data_freshness: { as_of: AS_OF },
        })
      if (m[2] === "positions/all")
        return send(200, {
          results: [
            {
              instrument: {
                kind: "etf",
                symbol: "VTI",
                description: "Vanguard Total Stock Market ETF",
              },
              units: "10",
              price: "250.00",
              cost_basis: "200.00",
              currency: "USD",
            },
            {
              instrument: { kind: "etf", symbol: "VXUS", description: null },
              units: "20",
              price: "60.50",
              cost_basis: "55",
              currency: "USD",
            },
            {
              instrument: { kind: "mutualfund", symbol: "SWVXX" },
              units: "100",
              price: "1",
              cost_basis: "1",
              currency: "USD",
              cash_equivalent: true,
            },
          ],
          data_freshness: { as_of: AS_OF },
        })
      if (m[2] === "transactions") {
        const from = params.startDate ?? "0000-00-00"
        const all = fake.activities
          .filter((a) => (a.date ?? "").slice(0, 10) >= from)
          .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
        const offset = Number(params.offset ?? 0)
        const limit = Math.min(Number(params.limit ?? 1000), fake.pageSize)
        return send(200, {
          data: all.slice(offset, offset + limit),
          pagination: { offset, limit, total: all.length },
        })
      }
    }

    if (accountId === FAKE_TASTYTRADE_ACCOUNT) {
      if (m[2] === "balances/v2")
        return send(200, {
          account_id: FAKE_TASTYTRADE_ACCOUNT,
          net_value: { amount: "1500.00", currency: "USD" },
          cash: [{ currency: "USD", amount: "340.00" }],
          data_freshness: { as_of: AS_OF },
        })
      if (m[2] === "positions/all")
        return send(200, {
          results: [
            {
              instrument: {
                kind: "etf",
                symbol: "SPY",
                description: "SPDR S&P 500 ETF Trust",
              },
              units: "2",
              price: "580.00",
              cost_basis: "550.00",
              currency: "USD",
            },
          ],
          data_freshness: { as_of: AS_OF },
        })
      if (m[2] === "transactions") {
        const from = params.startDate ?? "0000-00-00"
        const all = fake.tastytradeActivities
          .filter((a) => (a.date ?? "").slice(0, 10) >= from)
          .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
        const offset = Number(params.offset ?? 0)
        const limit = Math.min(Number(params.limit ?? 1000), fake.pageSize)
        return send(200, {
          data: all.slice(offset, offset + limit),
          pagination: { offset, limit, total: all.length },
        })
      }
    }

    return send(404, { detail: "Not found", code: "1011" })
  })
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", () => resolve())
  )
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return fake
}

if (process.argv[1]?.endsWith("fake-snaptrade.ts")) {
  const fake = await startFakeSnapTrade(Number(process.argv[2] ?? 4791))
  console.log(`fake SnapTrade at ${fake.url}`)
}

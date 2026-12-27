// Every operation Tern can run on Money, with the query fields it takes. This
// table is the only allow-list: requests are matched here once, and the
// handler maps in ledger.ts and Tern's money-owner.ts are typed by its keys.
// Tern loads it before Money starts, so keep data and database imports out.
const report = ["from", "to", "accounts", "all", "step"]

/** What any linked client may do. */
const ledger = {
  "GET /settings": [],
  "GET /attention": [],
  "GET /accounts": [],
  "POST /accounts": [],
  "GET /accounts/:id": [],
  "PATCH /accounts/:id": [],
  "DELETE /accounts/:id": [],
  "GET /accounts/:id/balances": ["months"],
  "GET /accounts/:id/holdings": [],
  "GET /accounts/:id/values": [],
  "PUT /accounts/:id/values": [],
  "GET /activity": [
    "source",
    "kind",
    "from",
    "to",
    "before",
    "entry",
    "limit",
  ],
  "GET /activity/:id": [],
  "GET /activity/sources": [],
  "GET /activity/transactions/:id": [],
  "GET /transactions": [
    "transactionId",
    "accountId",
    "accountIds",
    "categoryId",
    "categoryIds",
    "change",
    "payeeId",
    "scope",
    "uncategorized",
    "status",
    "from",
    "to",
    "search",
    "limit",
    "offset",
  ],
  "POST /transactions": [],
  "PATCH /transactions": [],
  "DELETE /transactions": [],
  "GET /transactions/:id": [],
  "PATCH /transactions/:id": [],
  "DELETE /transactions/:id": [],
  "POST /transactions/link": [],
  "GET /budget/:month": [],
  "PUT /budget/:month": [],
  "GET /budget/:month/:id": [],
  "PUT /budget/:month/:id": [],
  "POST /budget/:month/move": [],
  "POST /budget/:month/cover": [],
  "PUT /budget/goal": [],
  "GET /categories": [],
  "POST /categories": [],
  "PATCH /categories/:id": [],
  "DELETE /categories/:id": ["transferTo"],
  "POST /category-groups": [],
  "PATCH /category-groups/:id": [],
  "DELETE /category-groups/:id": ["transferTo"],
  "GET /payees": ["search", "limit", "offset"],
  "POST /payees": [],
  "PATCH /payees/:id": [],
  "DELETE /payees/:id": [],
  "POST /payees/:id/merge": [],
  "GET /rules": [],
  "GET /subscriptions": [],
  "POST /subscriptions": [],
  "PATCH /subscriptions/:id": [],
  "POST /subscriptions/dismiss": [],
  "GET /reports/net-worth": report,
  "GET /reports/spending": report,
  "GET /reports/income-expenses": report,
  "GET /reports/cash-flow": report,
  "GET /reports/spending-by-day": ["month"],
  "GET /fx/convert": ["amount", "from", "to", "date"],
} satisfies Record<string, string[]>

/** What only the owner may do: setup, rules, imports, connections and keys. */
const owner = {
  "PATCH /settings": [],
  "GET /setup": [],
  "POST /setup/categories": [],
  "POST /rules": [],
  "POST /rules/test": [],
  "POST /rules/apply": [],
  "DELETE /rules/:id": [],
  "POST /accounts/:id/import": [],
  "POST /accounts/:id/import-preview": [],
  "POST /accounts/:id/schwab": [],
  "GET /jobs": [],
  "POST /jobs/ecb/run": [],
  "POST /jobs/enable-banking/run": [],
  "POST /jobs/ibkr/run": [],
  "POST /jobs/snaptrade/run": [],
  "GET /fx/status": [],
  "POST /fx/refresh": [],
  "GET /mcp-tokens": [],
  "POST /mcp-tokens": [],
  "DELETE /mcp-tokens/:id": [],
  "GET /connections/enable-banking": [],
  "GET /connections/enable-banking/banks": ["country"],
  "PUT /connections/enable-banking/credentials": [],
  "PUT /connections/enable-banking/interval": [],
  "GET /connections/enable-banking/links": [],
  "POST /connections/enable-banking/links": [],
  "DELETE /connections/enable-banking/links/:id": [],
  "POST /connections/enable-banking/links/:id/renew": [],
  "POST /connections/enable-banking/links/:id/accounts": [],
  "POST /connections/enable-banking/links/:id/sync": [],
  "GET /connections/enable-banking/result": ["flow"],
  "POST /connections/enable-banking/sync": [],
  "GET /connections/ibkr": [],
  "PUT /connections/ibkr": [],
  "DELETE /connections/ibkr": [],
  "POST /connections/ibkr/pull": [],
  "GET /connections/snaptrade": [],
  "PUT /connections/snaptrade": [],
  "PATCH /connections/snaptrade": [],
  "DELETE /connections/snaptrade": [],
  "POST /connections/snaptrade/accounts": [],
  "DELETE /connections/snaptrade/accounts/:id": [],
  "POST /connections/snaptrade/sync": [],
} satisfies Record<string, string[]>

type Target = {
  /** The `:id` in the path, 0 when it has none. */
  id: number
  /** The `:month` in the path, "" when it has none. */
  month: string
  query: Record<string, string | undefined>
}
export type LedgerKey = keyof typeof ledger
export type OwnerKey = keyof typeof owner
export type LedgerOperation = Target & {
  key: LedgerKey
  ownerOnly?: undefined
  body?: unknown
}
export type OwnerOperation = Target & {
  key: OwnerKey
  ownerOnly: true
  body?: unknown
}
export type Operation = LedgerOperation | OwnerOperation

const positiveId = (value: string) =>
  /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))

/** The operation a method and path name, or null when Money has no such one. */
export function matchOperation(method: string, path: string): Operation | null {
  const [route, search, extra] = path.split("?")
  if (extra !== undefined || !/^\/[a-z0-9/-]+$/.test(route)) return null
  const target: Target = { id: 0, month: "", query: {} }
  const pattern = route
    .split("/")
    .map((part) => {
      if (positiveId(part)) {
        target.id = Number(part)
        return ":id"
      }
      if (/^20\d\d-(0[1-9]|1[0-2])$/.test(part)) {
        target.month = part
        return ":month"
      }
      return part
    })
    .join("/")
  const key = `${method} ${pattern}`
  const ownerOnly = Object.hasOwn(owner, key)
  if (!ownerOnly && !Object.hasOwn(ledger, key)) return null
  if (search !== undefined) {
    const allowed: string[] = ownerOnly
      ? owner[key as OwnerKey]
      : ledger[key as LedgerKey]
    const params = [...new URLSearchParams(search)]
    if (!params.length) return null
    for (const [name, value] of params) {
      if (!allowed.includes(name) || Object.hasOwn(target.query, name))
        return null
      if (!value || value.includes("\0")) return null
      if ((name === "transactionId" || name === "transferTo") && !positiveId(value))
        return null
      const most = key === "GET /payees" ? 500 : 200
      if (name === "limit" && (!positiveId(value) || Number(value) > most))
        return null
      target.query[name] = value
    }
  }
  return ownerOnly
    ? { key: key as OwnerKey, ownerOnly, ...target }
    : { key: key as LedgerKey, ...target }
}

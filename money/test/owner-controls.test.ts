import { expect, test } from "bun:test"
import { QueryClient } from "@tanstack/react-query"
import { useTempHome } from "./setup"
import { budgetQueries } from "@/components/budget/queries"
import { copyText } from "@/components/settings/mcp"
import { undoImport } from "@/components/transactions/queries"
import * as data from "@/server/data"
import { db, schema } from "@/server/db"
import { ledgerRequest } from "@/server/tern/ledger"
import { operation } from "../../mobile/src/money/operation"
import { parseOperation } from "../../src/server/money-operations"
import { validRequest } from "../../src/web/money/operations"

useTempHome()

test("large budget group deletion counts every category without flooding the phone bridge", async () => {
  const original = globalThis.fetch
  const ids = Array.from({ length: 65 }, (_, index) => index + 1)
  const requested: number[] = []
  let pending = 0
  let peak = 0
  globalThis.fetch = (async (input: string) => {
    requested.push(Number(new URL(input, "http://localhost").searchParams.get("categoryId")))
    peak = Math.max(peak, ++pending)
    await Promise.resolve()
    pending--
    return Response.json({ total: 2 })
  }) as typeof fetch
  try {
    const count = await new QueryClient().fetchQuery(budgetQueries.transactionCount(ids))
    expect(count).toBe(130)
    expect(requested).toEqual(ids)
    expect(peak).toBeLessThan(32)
  } finally {
    globalThis.fetch = original
  }
})

test("CSV Undo preserves a bank credit matched by a transfer rule", async () => {
  const current = data.createAccount("person", { name: "Current", type: "checking" }).id
  const savings = data.createAccount("person", { name: "Savings", type: "savings" }).id
  data.linkAccount("person", savings, { provider: "enablebanking", externalId: "sav" })
  data.saveRules("person", [{ pattern: "to savings", transferAccountId: savings }])
  data.importTransactions("bank-sync:Test Bank", savings, [
    { date: "2026-09-05", amount: 30000, payee: "FROM CURRENT", importedId: "er:s2" },
  ])
  const [credit] = data.listTransactions({}).items
  const csv = "Date,Payee,Amount\n2026-09-06,TO SAVINGS,-300.00"
  const { change } = data.importCsv("import:test.csv", current, csv, data.previewCsv(current, csv).mapping)
  expect(change).toBeDefined()
  expect(data.listTransactions({ change }).total).toBe(2)
  expect(data.getTransaction(credit.id).transferAccountId).toBe(current)
  const original = globalThis.fetch
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    const body = init.body && JSON.parse(String(init.body))
    const result = ledgerRequest(init.method!, path, body)
    return result.status === 204 ? new Response(null, { status: 204 })
      : Response.json(result.data, { status: result.status })
  }) as typeof fetch
  try {
    await undoImport(change!)
    expect(data.listTransactions({}).items).toMatchObject([{
      id: credit.id, accountId: savings, amount: 30000, date: "2026-09-05",
      importedId: "er:s2", importedPayee: "FROM CURRENT", transferId: null,
    }])
    expect(db().select().from(schema.deletedImports).all()).toEqual([])
  } finally {
    globalThis.fetch = original
  }
})

test.each([1, 401])("CSV Undo removes all %i rows through supported requests", async (count) => {
  const original = globalThis.fetch
  const ids = Array.from({ length: count }, (_, index) => index + 1)
  const deleted: number[] = []
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const path = input.slice(4)
    const body = init.body && JSON.parse(String(init.body))
    const request = { type: "request", id: 1, method: init.method, path, body }
    expect(validRequest(request, "owner")).toBe(true)
    expect(operation(request, "owner")).toBeTruthy()
    expect(parseOperation({ context: "owner", method: init.method, path, body })).toBeTruthy()
    if (init.method === "DELETE") {
      expect(body.ids.length).toBeLessThanOrEqual(200)
      deleted.push(...body.ids)
      return new Response(null, { status: 204 })
    }
    expect(deleted).toEqual([])
    const params = new URL(input, "http://localhost").searchParams
    expect(params.get("change")).toBe("7")
    const offset = Number(params.get("offset"))
    const touched = [count + 1, ...ids]
    const page = touched.slice(offset, offset + Number(params.get("limit")))
    return Response.json({ items: page.map(id => ({ id, createdInChange: id <= count })), total: touched.length })
  }) as typeof fetch
  try {
    await undoImport(7)
    expect(deleted).toEqual(ids)
  } finally {
    globalThis.fetch = original
  }
})

test("redirect copy supplies the URL even when the menu takes back selection", async () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard")
  const dom = Object.getOwnPropertyDescriptor(globalThis, "document")
  const url = "https://money.example.test/connect/enable-banking/callback"
  let pasted = "previous clipboard contents"
  let listener: ((event: ClipboardEvent) => void) | undefined
  let removed = 0
  const area = {
    value: "", style: {}, setAttribute() {},
    select() {}, remove() { removed++ },
  }
  const document = {
    activeElement: { closest: () => ({ appendChild() {} }) },
    createElement: () => area,
    addEventListener(type: string, handler: typeof listener) {
      if (type === "copy") listener = handler
    },
    removeEventListener(type: string, handler: typeof listener) {
      if (type === "copy" && listener === handler) listener = undefined
    },
    execCommand(command: string) {
      let payload = ""
      listener?.({
        clipboardData: { setData(type: string, value: string) { if (type === "text/plain") payload = value } },
        preventDefault() { pasted = payload },
      } as ClipboardEvent)
      return command === "copy"
    },
  }
  try {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async () => { throw new Error("Clipboard denied") },
    } })
    Object.defineProperty(globalThis, "document", { configurable: true, value: document })
    await copyText(url)
    expect(pasted).toBe(url)
    expect(listener).toBeUndefined()
    document.execCommand = () => true
    await expect(copyText(url)).rejects.toThrow("copy failed")
    expect(listener).toBeUndefined()
    document.execCommand = () => false
    await expect(copyText(url)).rejects.toThrow("copy failed")
    expect(removed).toBe(3)
    expect(listener).toBeUndefined()
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard)
    else Reflect.deleteProperty(navigator, "clipboard")
    if (dom) Object.defineProperty(globalThis, "document", dom)
    else Reflect.deleteProperty(globalThis, "document")
  }
})

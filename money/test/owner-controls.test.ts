import { expect, test } from "bun:test"
import { copyText } from "@/components/settings/mcp"
import { undoImport } from "@/components/transactions/queries"
import { operation } from "../../mobile/src/money/operation"
import { parseOperation } from "../../src/server/money-operations"
import { validRequest } from "../../src/web/money/operations"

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
    const page = ids.slice(offset, offset + Number(params.get("limit")))
    return Response.json({ items: page.map(id => ({ id })), total: count })
  }) as typeof fetch
  try {
    await undoImport(7)
    expect(deleted).toEqual(ids)
  } finally {
    globalThis.fetch = original
  }
})

test("redirect copy falls back inside a sandboxed dialog and reports failure", async () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard")
  const dom = Object.getOwnPropertyDescriptor(globalThis, "document")
  const url = "https://money.example.test/connect/enable-banking/callback"
  let selected = ""
  let removed = 0
  const area = {
    value: "", style: {}, setAttribute() {},
    select() { selected = this.value }, remove() { removed++ },
  }
  const document = {
    activeElement: { closest: () => ({ appendChild() {} }) },
    createElement: () => area,
    execCommand: (command: string) => command === "copy",
  }
  try {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async () => { throw new Error("Clipboard denied") },
    } })
    Object.defineProperty(globalThis, "document", { configurable: true, value: document })
    await copyText(url)
    expect(selected).toBe(url)
    document.execCommand = () => false
    await expect(copyText(url)).rejects.toThrow("copy failed")
    expect(removed).toBe(2)
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard)
    else Reflect.deleteProperty(navigator, "clipboard")
    if (dom) Object.defineProperty(globalThis, "document", dom)
    else Reflect.deleteProperty(globalThis, "document")
  }
})

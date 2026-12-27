// Run by delete.test.ts in a bun of its own: the page has to exist before React is imported.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { GlobalWindow } from "happy-dom"
import { ledgerRequest, useTempHome } from "./setup"

const win = new GlobalWindow({ url: "http://localhost/" })
const g = globalThis as Record<string, unknown>
for (const k of Object.getOwnPropertyNames(win)) {
  if (k in globalThis && !/^(Event|EventTarget|\w+Event)$/.test(k)) continue
  try {
    g[k] = (win as unknown as Record<string, unknown>)[k]
  } catch {}
}
Object.assign(g, {
  window: win,
  document: win.document,
  IS_REACT_ACT_ENVIRONMENT: true,
})
g.matchMedia = () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
})
useTempHome()

const { act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query")
const { Toaster, toast } = await import("sonner")
const { DeleteDialog } = await import("@/components/transactions/delete-dialog")
const { useDeleteTransactions } =
  await import("@/components/transactions/queries")
const data = await import("@/server/data")
type Transaction = ReturnType<typeof data.getTransaction>

let main = 0
let savings = 0
beforeAll(() => {
  const account = (name: string) =>
    data.createAccount("person", { name, type: "checking", currency: "EUR" }).id
  main = account("Main")
  savings = account("Savings")
})

/** Tern: runs each call on the ledger, counts those under way, and can lose the answer to a POST. */
let running = 0
let most = 0
let loseAnswer = false
g.fetch = async (url: string, init: RequestInit) => {
  most = Math.max(most, ++running)
  await Bun.sleep(5)
  running--
  const method = init.method ?? "GET"
  const reply = await ledgerRequest(
    method,
    url,
    init.body && JSON.parse(init.body as string)
  )
  if (method === "POST" && loseAnswer)
    return Response.json({ error: "Couldn’t confirm the save." }, { status: 408 })
  return reply.status === 204
    ? new Response(null, { status: 204 })
    : Response.json(reply.data, { status: reply.status })
}

function Page({ rows }: { rows: Transaction[] }) {
  const remove = useDeleteTransactions()
  return (
    <>
      <Toaster />
      <DeleteDialog
        rows={rows}
        onCancel={() => {}}
        onDelete={(again, legs) => remove.mutate({ rows, legs, again })}
      />
    </>
  )
}

const settle = () => act(() => Bun.sleep(150))
const button = (name: RegExp) =>
  [...document.querySelectorAll("button")].find((b) =>
    name.test(b.textContent ?? "")
  )
const click = async (name: RegExp) => {
  await act(async () => button(name)!.click())
  await settle()
}
let close = async () => {}
async function open(rows: Transaction[]) {
  const view = createRoot(
    document.body.appendChild(document.createElement("div"))
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  await act(async () =>
    view.render(
      <QueryClientProvider client={client}>
        <Page rows={rows} />
      </QueryClientProvider>
    )
  )
  await settle()
  close = async () => {
    await act(async () => {
      toast.dismiss()
      view.unmount()
    })
    client.clear()
  }
}
beforeEach(async () => {
  await close()
  close = async () => {}
  loseAnswer = false
  most = 0
  const left = data.listTransactions({ limit: 1000 }).items
  // a leg goes with its other one
  const ids = left.filter((t) => !t.transferId || t.id < t.transferId)
  if (ids.length)
    data.deleteTransactions(
      "person",
      ids.map((t) => t.id)
    )
})
afterAll(async () => {
  await close()
  void win.happyDOM.close()
})

const entry = (over: object = {}) =>
  data.createTransaction("person", {
    accountId: main,
    date: "2026-03-10",
    amount: -100,
    ...over,
  })
const amounts = () =>
  data.listTransactions({ accountId: main }).items.map((t) => t.amount)

test("an entry changed since the dialog opened is left alone", async () => {
  const row = entry()
  await open([row])
  data.updateTransaction("person", row.id, { amount: -5800 })
  await click(/^Delete$/)
  expect(amounts()).toEqual([-5800])
  expect(document.body.textContent).toContain("nothing was deleted")
  expect(button(/Undo|Retry/)).toBeUndefined()
})

test("so is a transfer whose other leg changed", async () => {
  const row = entry({ transferAccountId: savings })
  await open([row])
  data.updateTransaction("person", row.transferId!, { notes: "theirs" })
  await click(/^Delete 2$/)
  expect(amounts()).toEqual([-100])
})

test("Undo whose answer was lost isn't sent a second time", async () => {
  await open([entry()])
  await click(/^Delete$/)
  expect(amounts()).toEqual([])
  loseAnswer = true
  await click(/^Undo$/)
  expect(document.body.textContent).toContain("Couldn’t confirm")
  if (button(/^Retry$/)) await click(/^Retry$/)
  expect(amounts()).toEqual([-100])
})

test("a long selection of transfers never makes Tern's 32 calls at once", async () => {
  const rows = Array.from({ length: 40 }, () =>
    entry({ transferAccountId: savings })
  )
  await open(rows)
  await click(/^Delete 80$/)
  expect(amounts()).toEqual([])
  expect(most).toBeGreaterThan(1)
  expect(most).toBeLessThan(16)
})

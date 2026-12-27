// Run by delete.test.ts in a bun of its own: the page has to exist before React is imported.
import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test"
import { GlobalWindow } from "happy-dom"
import { ledgerRequest, useTempHome } from "./setup"

setDefaultTimeout(30_000)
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
const { useCategorise, useDeleteTransactions } =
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

/**
 * Tern: runs each call on the ledger and counts those under way. A POST can go
 * unsent or lose its answer, and the ledger can change just before a delete.
 */
let running = 0
let most = 0
let reads: string[] = []
let posts: "answered" | "unsent" | "unconfirmed" = "answered"
let meanwhile: (() => void) | undefined
/** Reads that fail before they work again, and what one takes. */
let unread = 0
let wait = 5
g.fetch = async (url: string, init: RequestInit) => {
  most = Math.max(most, ++running)
  reads.push(url)
  await Bun.sleep(wait)
  running--
  const method = init.method ?? "GET"
  if (method === "GET" && unread && unread--)
    return Response.json({ error: "Couldn’t reach Tern." }, { status: 408 })
  if (method === "DELETE") meanwhile?.()
  if (method === "POST" && posts === "unsent")
    return Response.json(
      { error: "Nothing was saved.", unsent: true },
      { status: 408 }
    )
  const reply = await ledgerRequest(
    method,
    url,
    init.body && JSON.parse(init.body as string)
  )
  if (method === "POST" && posts === "unconfirmed")
    return Response.json(
      { error: "Couldn’t confirm the save." },
      { status: 408 }
    )
  return reply.status === 204
    ? new Response(null, { status: 204 })
    : Response.json(reply.data, { status: reply.status })
}

function Page({ rows }: { rows: Transaction[] }) {
  const remove = useDeleteTransactions()
  const { categorise } = useCategorise()
  return (
    <>
      <Toaster />
      <button onClick={() => categorise(rows, null)}>Uncategorise</button>
      <DeleteDialog
        rows={rows}
        onCancel={() => {}}
        onDelete={(again, legs) => remove.mutate({ rows, legs, again })}
      />
    </>
  )
}

/** Waits for the page to get there, however busy the machine is. */
async function until(done: () => unknown) {
  for (let i = 0; i < 300 && !done(); i++) await act(() => Bun.sleep(20))
  expect(done()).toBeTruthy()
}
const shows = (text: string) =>
  until(() => document.body.textContent?.includes(text))
const button = (name: RegExp) =>
  [...document.querySelectorAll("button")].find((b) =>
    name.test(b.textContent ?? "")
  )
const click = async (name: RegExp) => {
  await until(() => button(name) && !button(name)!.disabled)
  await act(async () => button(name)!.click())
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
  posts = "answered"
  meanwhile = undefined
  unread = 0
  wait = 5
  reads = []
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

test("an entry changed since the dialog opened, even as it is confirmed, is left alone with the rest", async () => {
  const rows = [entry(), entry({ amount: -200 })]
  await open(rows)
  meanwhile = () =>
    data.updateTransaction("person", rows[0].id, { amount: -5800 })
  await click(/^Delete 2$/)
  await shows("nothing was deleted")
  expect(amounts().sort()).toEqual([-200, -5800])
  expect(button(/Undo|Retry/)).toBeUndefined()
})

test("nothing is deleted when an entry is already gone", async () => {
  const rows = [entry(), entry({ amount: -200 })]
  await open(rows)
  data.deleteTransactions("person", [rows[0].id])
  await click(/^Delete 2$/)
  await shows("already deleted")
  expect(amounts()).toEqual([-200])
  expect(button(/Undo|Retry/)).toBeUndefined()
})

test("so is a transfer whose other leg changed", async () => {
  const row = entry({ transferAccountId: savings })
  await open([row])
  meanwhile = () =>
    data.updateTransaction("person", row.transferId!, { status: "pending" })
  await click(/^Delete 2$/)
  await shows("nothing was deleted")
  expect(amounts()).toEqual([-100])
})

test("Undo whose answer was lost isn't sent a second time", async () => {
  await open([entry()])
  await click(/^Delete$/)
  await shows("Deleted 1 transaction")
  expect(amounts()).toEqual([])
  posts = "unconfirmed"
  await click(/^Undo$/)
  await shows("Couldn’t confirm")
  if (button(/^Retry$/)) await click(/^Retry$/)
  expect(amounts()).toEqual([-100])
})

test("Undo that Tern never sent can be tried again, and adds the entry once", async () => {
  await open([entry()])
  await click(/^Delete$/)
  posts = "unsent"
  await click(/^Undo$/)
  await shows("Nothing was saved")
  expect(amounts()).toEqual([])
  posts = "answered"
  await click(/^Retry$/)
  await until(() => amounts().length)
  expect(amounts()).toEqual([-100])
})

test("a long selection of transfers never makes Tern's 32 calls at once", async () => {
  const rows = Array.from({ length: 40 }, () =>
    entry({ transferAccountId: savings })
  )
  await open(rows)
  await click(/^Delete 80$/)
  await shows("Deleted 40 transactions")
  expect(amounts()).toEqual([])
  expect(most).toBeGreaterThan(1)
  expect(most).toBeLessThan(16)
})

test("nor does Undo of a category given to entries from as many others", async () => {
  const group = data.listCategoryGroups()[0].id
  const categories = Array.from(
    { length: 40 },
    (_, i) => data.createCategory("person", { groupId: group, name: `C${i}` }).id
  )
  const rows = categories.map((categoryId) => entry({ categoryId }))
  await open(rows)
  await click(/^Uncategorise$/)
  await until(() => button(/^Undo$/))
  await until(() => !running)
  most = 0
  await click(/^Undo$/)
  await until(() =>
    rows.every((t) => data.getTransaction(t.id).categoryId === t.categoryId)
  )
  expect(most).toBeGreaterThan(1)
  expect(most).toBeLessThan(16)
})

test("nothing can be deleted before the other leg was read, and then only as it was read", async () => {
  const loan = data.createAccount("person", {
    name: "Loan",
    type: "checking",
    currency: "EUR",
    onBudget: false,
  }).id
  const debit = entry({ transferAccountId: loan })
  unread = 1
  await open([data.getTransaction(debit.transferId!)])
  await shows("nothing can be deleted yet")
  expect(document.body.textContent).not.toContain("can't be undone")
  expect(button(/^Delete 2$/)!.disabled).toBe(true)
  await click(/^Try again$/)
  // changed on the other side after that, which the picked row doesn't show
  meanwhile = () =>
    data.updateTransaction("person", debit.id, {
      categoryId: data.listCategoryGroups().flatMap((g) => g.categories)[0].id,
    })
  await click(/^Delete 2$/)
  await shows("nothing was deleted")
  expect(amounts()).toEqual([-100])
})

test("dialogs opened and cancelled one after another share the few reads at once, and stop theirs", async () => {
  const rows = Array.from({ length: 20 }, () =>
    entry({ transferAccountId: savings })
  )
  wait = 200
  for (let i = 0; i < 6; i++) {
    await open(rows.slice(i))
    await act(() => Bun.sleep(20))
    await close()
  }
  await until(() => !running)
  await act(() => Bun.sleep(50))
  expect(most).toBe(8)
  // the first dialog's eight were on their way; no later read was needed
  expect(reads).toHaveLength(8)
})

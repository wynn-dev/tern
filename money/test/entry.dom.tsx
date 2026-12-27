// Run by entry.test.ts in a bun of its own: the page has to exist before React is imported.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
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
const { TooltipProvider } = await import("@/components/ui/tooltip")
const { EntryPane } = await import("@/components/transactions/entry")
const { changeDraft, getDraft } =
  await import("@/components/transactions/drafts")
const { initialValues } = await import("@/components/transactions/values")
const { resume } = await import("@/embedded/navigation")
const data = await import("@/server/data")

const reads: string[] = []
g.fetch = async (url: string, init: RequestInit = {}) => {
  const method = init.method ?? "GET"
  if (method === "GET") reads.push(url)
  const reply = await ledgerRequest(
    method,
    url,
    init.body && JSON.parse(init.body as string)
  )
  return Response.json(reply.data, { status: reply.status })
}

/** Waits for the page to get there, however busy the machine is. */
async function until(done: () => unknown) {
  for (let i = 0; i < 300 && !done(); i++) await act(() => Bun.sleep(20))
  expect(done()).toBeTruthy()
}
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === name)
const click = async (name: string) => {
  await until(() => button(name) && !button(name)!.disabled)
  await act(async () => button(name)!.click())
}
let close = async () => {}
afterAll(async () => {
  await close()
  void win.happyDOM.close()
})

/**
 * A transfer moved to another tracking account and left unsaved. Meanwhile its
 * category is corrected and that account joins the budget. Back in Money the
 * entry is read again, but the accounts, read under 30 s ago, are not.
 */
async function comeBack() {
  await close()
  const account = (name: string, onBudget: boolean) =>
    data.createAccount("person", {
      name,
      type: "checking",
      currency: "EUR",
      onBudget,
    }).id
  const [main, loan, fund] = [
    account("Main", true),
    account("Loan", false),
    account("Fund", false),
  ]
  const [first, corrected] = data
    .listCategoryGroups()
    .flatMap((group) => group.categories)
  const { id } = data.createTransaction("person", {
    accountId: main,
    date: "2026-03-10",
    amount: -1200,
    transferAccountId: loan,
    categoryId: first.id,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  })
  const view = createRoot(
    document.body.appendChild(document.createElement("div"))
  )
  close = async () => {
    await act(async () => view.unmount())
    client.clear()
  }
  await act(async () =>
    view.render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <EntryPane
            id={id}
            onClose={() => {}}
            onSaved={() => {}}
            onDelete={() => {}}
          />
        </TooltipProvider>
      </QueryClientProvider>
    )
  )
  await until(() => document.querySelector("#t-budget-category"))
  const base = data.getTransaction(id)
  await act(async () =>
    changeDraft(
      id,
      () => ({ base, initial: initialValues(base, undefined, () => "EUR") }),
      { category: { type: "transfer", accountId: fund } }
    )
  )

  data.updateAccount("person", fund, { onBudget: true })
  data.updateTransaction("person", id, { categoryId: corrected.id })
  reads.length = 0
  await act(async () => resume())
  await until(
    () =>
      getDraft(id)?.theirs || getDraft(id)?.base?.categoryId === corrected.id
  )
  expect(reads.some((url) => url.endsWith("/accounts"))).toBe(false)
  expect(document.body.textContent).toContain(
    `Budget category is now ${corrected.name}`
  )
  // what choosing it undoes here, said before it is chosen
  expect(document.body.textContent).toContain(
    "Use current also goes back to → Loan"
  )
  expect(button("Save")).toBeUndefined()
  return { id, loan, fund, corrected: corrected.id }
}

test("Use current drops the move and keeps the corrected category", async () => {
  const { id, loan, corrected } = await comeBack()
  await click("Use current")
  expect(getDraft(id)).toBeUndefined()
  expect(data.getTransaction(id)).toMatchObject({
    transferAccountId: loan,
    categoryId: corrected,
  })
})

test("Keep mine isn't asked again, and Save makes the move", async () => {
  const { id, fund } = await comeBack()
  await click("Keep mine")
  await act(async () => resume())
  await act(() => Bun.sleep(100))
  expect(getDraft(id)?.theirs).toBeUndefined()
  await click("Save")
  await until(() => !getDraft(id))
  expect(data.getTransaction(id)).toMatchObject({
    transferAccountId: fund,
    categoryId: null,
  })
})

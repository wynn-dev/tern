import { expect, test, vi } from "bun:test"
import { FormApi } from "@tanstack/react-form"
import {
  connect,
  initialPath,
  startCode,
  startHost,
  startRole,
} from "@/embedded/bridge"
import { createMemoryHistory } from "@tanstack/react-router"
import { followHistory, type At } from "@/embedded/place"
import {
  discardEditor,
  goBack,
  pageOf,
  reportDrafts,
  reportNavigation,
  sectionOf,
  trackEditor,
} from "@/embedded/navigation"

const own = { shell: false, back: false }

function fixture() {
  const back = vi.fn()
  const go = vi.fn()
  const theme = vi.fn()
  const mount = vi.fn(async (..._: unknown[]) => ({ back, go, theme }))
  const send = vi.fn()
  const port = { postMessage: send, close: vi.fn() } as unknown as MessagePort
  const client = connect(port, mount)
  const receive = (data: unknown) =>
    port.onmessage?.call(port, new MessageEvent("message", { data }))
  return { client, mount, send, receive, back, go, theme }
}

test("only a positive exact transaction id can enter memory navigation", async () => {
  expect(initialPath()).toBe("/")
  for (const id of [0, -1, 0.1, NaN, Number.MAX_SAFE_INTEGER + 1])
    expect(() => initialPath(id)).toThrow()
  const { mount, receive, back, send } = fixture()
  await receive({ type: "start", open: 59 })
  expect(mount).toHaveBeenCalledWith(
    "/transactions?open=59",
    "ledger",
    undefined,
    own
  )
  await receive({ type: "back" })
  expect(back).toHaveBeenCalledOnce()
  await receive({ type: "start", open: 60 })
  expect(mount).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledWith({ type: "error" })
})

test.each([59, null])(
  "navigation protects editor %s before Find without sending draft fields",
  async (editorId) => {
    const { client, send, receive } = fixture()
    await receive(
      editorId ? { type: "start", open: editorId } : { type: "start" }
    )
    let canGoBack = false
    const notify = reportNavigation(
      client.send,
      () => canGoBack,
      () => ({ pathname: "/transactions", search: "" })
    )
    const form = new FormApi({
      defaultValues: { notes: "", amount: null as number | null },
    })
    const unmount = form.mount()
    const close = trackEditor(editorId, form.store)
    if (editorId) form.setFieldValue("notes", "private draft")
    else form.setFieldValue("amount", 12000)
    client.send({ type: "find" })
    canGoBack = true
    notify()
    form.setFieldValue("notes", "another change")
    close()
    unmount()
    const initial = {
      type: "navigation",
      canGoBack: false,
      editorId: null,
      dirty: false,
      section: "/transactions",
    }
    expect(send.mock.calls).toEqual([
      [initial],
      [{ ...initial, editorId }],
      [{ ...initial, editorId, dirty: true }],
      [{ type: "find" }],
      [{ ...initial, editorId, dirty: true, canGoBack: true }],
      [{ ...initial, canGoBack: true }],
    ])
    const legacy = send.mock.calls.map(([message]) => {
      if (message.type === "find") return "find"
      if (
        message.type === "navigation" &&
        typeof message.canGoBack === "boolean"
      )
        return message.canGoBack
      throw new Error("unsupported message")
    })
    expect(legacy).toEqual([false, false, false, "find", true, true])
  }
)

test("a consumed editor cannot clear or dirty its successor", () => {
  const send = vi.fn()
  reportNavigation(send, () => false, () => ({ pathname: "/accounts/3" }))
  const old = new FormApi({ defaultValues: { amount: 10 } })
  const next = new FormApi({ defaultValues: { amount: 20 } })
  const unmount = [old.mount(), next.mount()]
  const saved = trackEditor(1, old.store)
  old.setFieldValue("amount", 11)
  const close = trackEditor(2, next.store)
  saved()
  old.setFieldValue("amount", 12)
  expect(send).toHaveBeenLastCalledWith({
    type: "navigation",
    canGoBack: false,
    editorId: 2,
    dirty: false,
    section: "/accounts",
  })
  close()
  unmount.forEach((dispose) => dispose())
})

test("operation messages contain no headers or credentials; replies match by id", async () => {
  const { client, receive, send } = fixture()
  await expect(client.request("/api/settings")).rejects.toThrow()
  await receive({ type: "start" })
  await expect(client.request("/another-service")).rejects.toThrow()
  const read = client.request("/api/transactions?limit=1")
  const write = client.request("/api/transactions/3", {
    method: "PATCH",
    body: JSON.stringify({ notes: "sample" }),
    headers: { "x-fixture": "omit" },
  })
  expect(send.mock.calls).toEqual([
    [{ type: "request", id: 1, method: "GET", path: "/transactions?limit=1" }],
    [
      {
        type: "request",
        id: 2,
        method: "PATCH",
        path: "/transactions/3",
        body: { notes: "sample" },
      },
    ],
  ])
  await receive({ type: "response", id: 2, status: 204 })
  await receive({
    type: "response",
    id: 1,
    status: 404,
    body: { error: "not found" },
  })
  expect((await write).status).toBe(204)
  expect(await (await read).json()).toEqual({ error: "not found" })
})

test("malformed startup cannot mount, navigate or open a second channel", async () => {
  const { receive, mount, send, client } = fixture()
  await receive({ type: "start", open: "1" })
  await receive({ type: "start", open: 1 })
  expect(mount).not.toHaveBeenCalled()
  expect(send.mock.calls).toEqual([[{ type: "error" }]])
  await expect(client.request("/api/settings")).rejects.toThrow()
})

test("an unanswered write gives up alone: never sent again, its late answer ignored, Money still open", async () => {
  vi.useFakeTimers()
  try {
    const { receive, send, client } = fixture()
    await receive({ type: "start" })
    const pending = client.request("/api/transactions/3", { method: "DELETE" })
    pending.catch(() => {})
    vi.advanceTimersByTime(15000)
    await expect(pending).rejects.toThrow()
    await receive({ type: "response", id: 1, status: 204 })
    expect(send.mock.calls).toEqual([
      [{ type: "request", method: "DELETE", path: "/transactions/3", id: 1 }],
    ])
    const next = client.request("/api/transactions/3")
    await receive({ type: "response", id: 2, status: 200, body: { id: 3 } })
    expect(await (await next).json()).toEqual({ id: 3 })
  } finally {
    vi.useRealTimers()
  }
})

test.each([401, 403, 302, 503, 0])(
  "status %i drops pending work and closes the channel",
  async (status) => {
    const { client, receive, send } = fixture()
    await receive({ type: "start" })
    const pending = Promise.allSettled([client.request("/api/settings"), client.request("/api/accounts")])
    await receive({ type: "response", id: 1, status })
    expect((await pending).map(result => result.status)).toEqual(["rejected", "rejected"])
    await expect(client.request("/api/settings")).rejects.toThrow()
    expect(send).toHaveBeenLastCalledWith({ type: "error" })
  }
)

test("only Tern's exact owner role unlocks owner controls", async () => {
  expect(startRole({})).toBe("ledger")
  for (const role of ["Owner", "admin", true, 1, null, ["owner"]])
    expect(startRole({ role })).toBe("ledger")
  expect(startRole({ role: "owner" })).toBe("owner")
  const owner = fixture()
  await owner.receive({ type: "start", role: "owner" })
  expect(owner.mount).toHaveBeenCalledWith("/", "owner", undefined, own)
  const ledger = fixture()
  await ledger.receive({ type: "start", role: "ledger" })
  expect(ledger.mount).toHaveBeenCalledWith("/", "ledger", undefined, own)
})

test("a ledger client learns only its own well-formed code; an owner none", async () => {
  expect(startCode({ code: "baa1cf4984ca" })).toBe("baa1cf4984ca")
  expect(startCode({ role: "ledger", code: "baa1cf4984ca" })).toBe("baa1cf4984ca")
  expect(startCode({ role: "owner", code: "baa1cf4984ca" })).toBeUndefined()
  for (const code of ["BAA1CF4984CA", "baa1cf4984c", "baa1cf4984ca0", "<b>", 12, null])
    expect(startCode({ code })).toBeUndefined()
  const ledger = fixture()
  await ledger.receive({ type: "start", code: "baa1cf4984ca" })
  expect(ledger.mount).toHaveBeenCalledWith("/", "ledger", "baa1cf4984ca", own)
  const owner = fixture()
  await owner.receive({ type: "start", role: "owner", code: "baa1cf4984ca" })
  expect(owner.mount).toHaveBeenCalledWith("/", "owner", undefined, own)
})

test("an owner's long sync waits for Tern; a ledger request still times out at 15 s", async () => {
  vi.useFakeTimers()
  try {
    for (const [role, alive] of [
      ["ledger", false],
      ["owner", true],
    ] as const) {
      const { client, send, receive } = fixture()
      await receive({ type: "start", role })
      let gaveUp = false
      const answer = client.request("/api/connections/enable-banking/sync", {
        method: "POST",
      })
      answer.catch(() => (gaveUp = true))
      vi.advanceTimersByTime(5 * 60_000)
      await Promise.resolve()
      expect(gaveUp).toBe(!alive)
      if (alive) {
        const [[request]] = send.mock.calls.filter(
          ([m]) => m.type === "request"
        )
        await receive({
          type: "response",
          id: request.id,
          status: 200,
          body: {},
        })
        await expect(answer).resolves.toBeInstanceOf(Response)
      }
    }
  } finally {
    vi.useRealTimers()
  }
})

test("only Tern's exact shell words hand Money's navigation, Back and theme to it", () => {
  expect(startHost({})).toEqual(own)
  for (const shell of ["Host", "sidebar", true, 1, null, ["host"]])
    expect(startHost({ shell, back: "host" })).toEqual(own)
  expect(startHost({ shell: "host" })).toEqual({ shell: true, back: false })
  // Back is the host's only when it draws the rest too.
  expect(startHost({ back: "host" })).toEqual(own)
  expect(startHost({ shell: "host", back: "host", theme: "dark" })).toEqual({
    shell: true,
    back: true,
    theme: "dark",
  })
  for (const theme of ["Dark", "system", "", 1, null])
    expect(startHost({ shell: "host", theme })).toEqual({
      shell: true,
      back: false,
    })
})

test("each page reports its place; unknown and setup pages belong to Home", () => {
  for (const [path, section] of [
    ["/", "/"],
    ["/transactions", "/transactions"],
    ["/accounts/12", "/accounts"],
    ["/budget/2026-12", "/budget"],
    ["/reports/spending", "/reports"],
    ["/subscriptions", "/subscriptions"],
    ["/activity", "/activity"],
    ["/settings", "/settings"],
    ["/setup", "/"],
    ["/accountsx", "/"],
    ["", "/"],
  ])
    expect(sectionOf(path)).toBe(section)
})

test("a host goes only to Money's places, and never before start", async () => {
  const early = fixture()
  await early.receive({ type: "go", to: "/budget" })
  expect(early.send.mock.calls).toEqual([[{ type: "error" }]])
  expect(early.mount).not.toHaveBeenCalled()
  const { receive, go, theme, send } = fixture()
  await receive({ type: "start", shell: "host", theme: "light" })
  for (const to of [
    "/budget",
    "/reports/spending",
    "/settings?section=rules",
    "/accounts/3",
    "/reports/other",
    "/settings?section=rules&x=1",
    "https://example.test/",
    "/setup",
    1,
    null,
  ])
    await receive({ type: "go", to })
  for (const value of ["dark", "system", 0]) await receive({ type: "theme", value })
  expect(go.mock.calls).toEqual([
    ["/budget"],
    ["/reports/spending"],
    ["/settings?section=rules"],
  ])
  expect(theme.mock.calls).toEqual([["dark"]])
  expect(send).not.toHaveBeenCalled()
})

test("a place or theme asked for while Money starts waits for it", async () => {
  let finish = (_: unknown) => {}
  const go = vi.fn()
  const theme = vi.fn()
  const port = { postMessage: vi.fn(), close: vi.fn() } as unknown as MessagePort
  connect(
    port,
    () => new Promise((resolve) => (finish = resolve)) as never
  )
  const receive = (data: unknown) =>
    port.onmessage?.call(port, new MessageEvent("message", { data }))
  void receive({ type: "start", shell: "host" })
  await receive({ type: "go", to: "/reports" })
  await receive({ type: "go", to: "/budget" })
  await receive({ type: "theme", value: "dark" })
  expect(go).not.toHaveBeenCalled()
  finish({ back: vi.fn(), go, theme })
  await new Promise((resolve) => setTimeout(resolve))
  expect(go.mock.calls).toEqual([["/budget"]])
  expect(theme.mock.calls).toEqual([["dark"]])
})

test("reports and settings say which of their pages is open, for the host's nested rows", () => {
  expect(pageOf({ pathname: "/reports/cash-flow", search: "?range=6m" })).toBe(
    "/reports/cash-flow"
  )
  expect(pageOf({ pathname: "/settings" })).toBe("/settings?section=general")
  expect(pageOf({ pathname: "/settings", search: "?section=payees" })).toBe(
    "/settings?section=payees"
  )
  expect(pageOf({ pathname: "/settings", search: "?section=other" })).toBeNull()
  expect(pageOf({ pathname: "/reports" })).toBeNull()
  expect(pageOf({ pathname: "/budget" })).toBeNull()
  const send = vi.fn()
  reportNavigation(send, () => true, () => ({
    pathname: "/settings",
    search: "?section=rules",
  }))
  expect(send).toHaveBeenLastCalledWith({
    type: "navigation",
    canGoBack: true,
    editorId: null,
    dirty: false,
    section: "/settings",
    page: "/settings?section=rules",
  })
})

test("a place the host sends after asking closes the open editor, even the place it is in", () => {
  reportNavigation(vi.fn(), () => false, () => ({ pathname: "/transactions" }))
  const form = new FormApi({ defaultValues: { memo: "" } })
  const unmount = form.mount()
  const closed = vi.fn()
  const old = vi.fn()
  const consumed = trackEditor(null, form.store, old)
  consumed()
  const stop = trackEditor(null, form.store, closed)
  form.setFieldValue("memo", "unfinished")
  discardEditor()
  expect(closed).toHaveBeenCalledTimes(1)
  expect(old).not.toHaveBeenCalled()
  stop()
  discardEditor()
  expect(closed).toHaveBeenCalledTimes(1)
  unmount()
})

test("Back the host sends after asking closes the open editor, even when the page behind is the same", () => {
  reportNavigation(vi.fn(), () => true, () => ({ pathname: "/transactions" }))
  const form = new FormApi({ defaultValues: { memo: "" } })
  const unmount = form.mount()
  const closed = vi.fn()
  const stop = trackEditor(null, form.store, closed)
  form.setFieldValue("memo", "unfinished")
  const history = { canGoBack: () => true, back: vi.fn() }
  goBack(history)
  expect(closed).toHaveBeenCalledTimes(1)
  expect(history.back).toHaveBeenCalledTimes(1)
  stop()
  unmount()
})

test("Tern's history names each of Money's steps, and never hears what was searched for", () => {
  const history = createMemoryHistory({ initialEntries: ["/transactions"] })
  const moves: At[] = []
  const shown: string[] = []
  const steps = followHistory(history, "first-step", (at) => {
    if (at) moves.push(at)
    else shown.push(history.location.pathname)
  })
  expect(steps.at()).toEqual({
    path: "/transactions",
    key: "first-step",
    step: "replace",
  })
  history.replace("/transactions?search=private+clinic")
  history.push("/transactions?search=private+clinic&open=59")
  const [typed, opened] = moves
  expect(typed).toEqual({
    path: "/transactions",
    key: "first-step",
    step: "replace",
    was: "first-step",
  })
  expect(opened).toMatchObject({
    path: "/transactions?open=59",
    step: "push",
    was: "first-step",
  })
  expect(JSON.stringify(moves)).not.toContain("clinic")
  // Back and Forward find the search again; Tern has the step, and hears only which page shows
  steps.visit("/transactions", "first-step")
  expect(history.location.href).toBe("/transactions?search=private+clinic")
  steps.visit("/transactions?open=59", opened.key)
  expect(history.location.href).toBe(
    "/transactions?search=private+clinic&open=59"
  )
  // a step this frame never saw (Tern was reloaded) opens at its address alone
  steps.visit("/budget/2026-03", "unknown-step".replace("-", ""))
  expect(history.location.href).toBe("/budget/2026-03")
  expect(moves).toHaveLength(2)
  expect(shown).toEqual(["/transactions", "/transactions", "/budget/2026-03"])
  // the same step under another name: nothing moves
  steps.visit("/budget/2026-03", "returned1", "unknownstep")
  expect(steps.at().key).toBe("returned1")
  steps.stop()
})

test("the host's step and page start Money there; anything malformed starts it Home, without its history", async () => {
  expect(initialPath(undefined, "/transactions?open=9&search=x")).toBe(
    "/transactions?open=9"
  )
  expect(initialPath(undefined, "//elsewhere.example")).toBe("/")
  expect(startHost({ shell: "host", history: "host", key: "abcdef12" }).step).toBe(
    "abcdef12"
  )
  for (const start of [
    { history: "host" },
    { history: "host", key: "<b>" },
    { key: "abcdef12" },
  ])
    expect(startHost(start)).toEqual(own)
})

test("visits and returns reach Money; a visit to no page of Money's doesn't", async () => {
  const visit = vi.fn()
  const back = vi.fn()
  const port = { postMessage: vi.fn(), close: vi.fn() } as unknown as MessagePort
  connect(port, async () => ({
    back: vi.fn(),
    go: vi.fn(),
    theme: vi.fn(),
    visit,
    resume: back,
  }))
  const receive = (data: unknown) =>
    port.onmessage?.call(port, new MessageEvent("message", { data }))
  await receive({ type: "start" })
  await receive({ type: "visit", path: "/transactions?open=3", key: "abcdef12" })
  await receive({ type: "visit", path: "/api/settings", key: "abcdef12" })
  await receive({ type: "visit", path: "/budget", key: 4 })
  await receive({ type: "visit", path: "/budget", key: "abcdef34", was: "abcdef12" })
  await receive({ type: "resume" })
  expect(visit.mock.calls).toEqual([
    ["/transactions?open=3", "abcdef12", undefined],
    ["/budget", "abcdef34", "abcdef12"],
  ])
  expect(back).toHaveBeenCalledOnce()
})

test("Money covered while it still starts is paused once it has, unless it's back by then", async () => {
  for (const back of [false, true]) {
    const pause = vi.fn()
    const resume = vi.fn()
    const port = { postMessage: vi.fn(), close: vi.fn() } as unknown as MessagePort
    let ready = () => {}
    const mounted = new Promise<void>((done) => (ready = done))
    connect(port, async () => {
      await mounted
      return { back: vi.fn(), go: vi.fn(), theme: vi.fn(), pause, resume }
    })
    const receive = (data: unknown) =>
      port.onmessage?.call(port, new MessageEvent("message", { data }))
    const started = receive({ type: "start" })
    await receive({ type: "pause" })
    if (back) await receive({ type: "resume" })
    ready()
    await started
    expect(pause).toHaveBeenCalledTimes(back ? 0 : 1)
    await receive({ type: "pause" })
    expect(pause).toHaveBeenCalledTimes(back ? 1 : 2)
    await receive({ type: "resume" })
    expect(resume).toHaveBeenCalledOnce()
    expect(port.close).not.toHaveBeenCalled()
  }
})

test("kept edits are listed by entry, payee and date only, once per change", () => {
  const send = vi.fn()
  reportNavigation(send, () => false, () => ({ pathname: "/" }))
  send.mockClear()
  const draft = { id: 59, title: "Ticketmaster", date: "2026-06-25" }
  reportDrafts([{ ...draft, memo: "private" } as typeof draft])
  reportDrafts([draft])
  expect(send.mock.calls).toEqual([
    [
      {
        type: "navigation",
        canGoBack: false,
        editorId: null,
        dirty: true,
        section: "/",
        drafts: [draft],
      },
    ],
  ])
  reportDrafts([])
  expect(send).toHaveBeenLastCalledWith({
    type: "navigation",
    canGoBack: false,
    editorId: null,
    dirty: false,
    section: "/",
  })
})

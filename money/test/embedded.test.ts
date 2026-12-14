import { expect, test, vi } from "bun:test"
import { FormApi } from "@tanstack/react-form"
import { connect, initialPath, startCode, startRole } from "@/embedded/bridge"
import { reportNavigation, trackEditor } from "@/embedded/navigation"

function fixture() {
  const back = vi.fn()
  const mount = vi.fn(async (_path: string) => back)
  const send = vi.fn()
  const port = { postMessage: send, close: vi.fn() } as unknown as MessagePort
  const client = connect(port, mount)
  const receive = (data: unknown) =>
    port.onmessage?.call(port, new MessageEvent("message", { data }))
  return { client, mount, send, receive, back }
}

test("only a positive exact transaction id can enter memory navigation", async () => {
  expect(initialPath()).toBe("/")
  for (const id of [0, -1, 0.1, NaN, Number.MAX_SAFE_INTEGER + 1])
    expect(() => initialPath(id)).toThrow()
  const { mount, receive, back, send } = fixture()
  await receive({ type: "start", open: 59 })
  expect(mount).toHaveBeenCalledWith("/transactions?open=59", "ledger", undefined)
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
    const notify = reportNavigation(client.send, () => canGoBack)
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
  reportNavigation(send, () => false)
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

test("an unanswered write closes the channel without replay", async () => {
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
      [{ type: "error" }],
    ])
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
  expect(owner.mount).toHaveBeenCalledWith("/", "owner", undefined)
  const ledger = fixture()
  await ledger.receive({ type: "start", role: "ledger" })
  expect(ledger.mount).toHaveBeenCalledWith("/", "ledger", undefined)
})

test("a ledger client learns only its own well-formed code; an owner none", async () => {
  expect(startCode({ code: "baa1cf4984ca" })).toBe("baa1cf4984ca")
  expect(startCode({ role: "ledger", code: "baa1cf4984ca" })).toBe("baa1cf4984ca")
  expect(startCode({ role: "owner", code: "baa1cf4984ca" })).toBeUndefined()
  for (const code of ["BAA1CF4984CA", "baa1cf4984c", "baa1cf4984ca0", "<b>", 12, null])
    expect(startCode({ code })).toBeUndefined()
  const ledger = fixture()
  await ledger.receive({ type: "start", code: "baa1cf4984ca" })
  expect(ledger.mount).toHaveBeenCalledWith("/", "ledger", "baa1cf4984ca")
  const owner = fixture()
  await owner.receive({ type: "start", role: "owner", code: "baa1cf4984ca" })
  expect(owner.mount).toHaveBeenCalledWith("/", "owner", undefined)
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
      const answer = client.request("/api/connections/enable-banking/sync", {
        method: "POST",
      })
      answer.catch(() => {})
      vi.advanceTimersByTime(5 * 60_000)
      expect(send.mock.calls.some(([m]) => m.type === "error")).toBe(!alive)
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

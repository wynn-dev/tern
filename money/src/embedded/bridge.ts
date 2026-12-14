export type Reply = {
  type: "response"
  id: number
  status: number
  body?: unknown
}
export type Command =
  { type: "start"; open?: number } | { type: "back" } | Reply

export function initialPath(open?: number) {
  if (open === undefined) return "/"
  if (!Number.isSafeInteger(open) || open <= 0)
    throw new Error("Invalid selection")
  return `/transactions?open=${open}`
}

export function connect(
  port: MessagePort,
  mount: (path: string) => Promise<() => void>
) {
  let sequence = 0
  let started = false
  let closed = false
  let back: (() => void) | undefined
  const pending = new Map<number, (reply?: Reply) => void>()
  const send = (message: object) => {
    if (!closed) port.postMessage(message)
  }
  function close() {
    closed = true
    port.close()
    pending.forEach((settle) => settle())
    pending.clear()
  }
  function fail() {
    send({ type: "error" })
    close()
  }
  port.onmessageerror = fail
  port.onmessage = async ({ data }: MessageEvent<Command>) => {
    if (closed) return
    if (!started && data?.type === "start") {
      started = true
      try {
        back = await mount(initialPath(data.open))
      } catch {
        fail()
      }
    } else if (data?.type === "back") {
      back?.()
    } else if (data?.type === "response") {
      const settle = pending.get(data.id)
      if (!settle) return
      if (
        !Number.isInteger(data.status) ||
        data.status < 200 ||
        data.status >= 500 ||
        data.status === 401 ||
        data.status === 403 ||
        (data.status >= 300 && data.status < 400)
      )
        return fail()
      settle(data)
    } else {
      fail()
    }
  }
  function request(url: string, init: RequestInit = {}): Promise<Response> {
    if (!started || closed || !url.startsWith("/api/") || pending.size >= 48) {
      return Promise.reject(new Error("Money unavailable"))
    }
    const path = url.slice(4)
    const id = ++sequence
    const method = init.method ?? "GET"
    const body =
      typeof init.body === "string" ? JSON.parse(init.body) : undefined
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(fail, 15000)
      pending.set(id, (reply) => {
        clearTimeout(timeout)
        pending.delete(id)
        if (!reply) return reject(new Error("Money unavailable"))
        resolve(
          new Response(
            reply.status === 204 ? null : JSON.stringify(reply.body),
            { status: reply.status }
          )
        )
      })
      send({
        type: "request",
        id,
        method,
        path,
        ...(body === undefined ? {} : { body }),
      })
    })
  }
  return { request, send, close, fail }
}

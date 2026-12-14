import { isDestination, type Page, type Section } from "./navigation"

export type Reply = {
  type: "response"
  id: number
  status: number
  body?: unknown
}
export type Role = "owner" | "ledger"
export type Theme = "light" | "dark"
export type Command =
  | {
      type: "start"
      open?: number
      role?: Role
      code?: string
      shell?: "host"
      back?: "host"
      theme?: Theme
    }
  | { type: "back" }
  | { type: "go"; to: string }
  | { type: "theme"; value: Theme }
  | Reply

/**
 * How Tern draws Money. `shell`: Tern draws Money's places itself (its
 * sidebar, the iPhone's menu), so Money draws none. `back`: Tern also draws
 * Back (the iPhone's toolbar), so Money's pages leave out their way up.
 * `theme`: Tern's light or dark, which Money follows instead of its own.
 * An older Tern sends none of these and gets Money's own navigation.
 */
export type Host = { shell: boolean; back: boolean; theme?: Theme }

/** What the host may do once Money is running. */
export type Controls = {
  back: () => void
  go: (to: Section | Page) => void
  theme: (value: Theme) => void
}

const isTheme = (value: unknown): value is Theme =>
  value === "light" || value === "dark"

export function startHost(command: {
  shell?: unknown
  back?: unknown
  theme?: unknown
}): Host {
  const shell = command.shell === "host"
  return {
    shell,
    back: shell && command.back === "host",
    ...(isTheme(command.theme) && { theme: command.theme }),
  }
}

/** Tern says which role it approved; anything else is the plain ledger. */
export function startRole(command: { role?: unknown }): Role {
  return command.role === "owner" ? "owner" : "ledger"
}

/**
 * The code `tern money list` shows for this ledger client, which Tern sends so
 * Money can say exactly which `tern money owner CODE` to run. Never an owner's.
 */
export function startCode(command: { role?: unknown; code?: unknown }) {
  return startRole(command) === "ledger" &&
    typeof command.code === "string" &&
    /^[a-f0-9]{12}$/.test(command.code)
    ? command.code
    : undefined
}

export function initialPath(open?: number) {
  if (open === undefined) return "/"
  if (!Number.isSafeInteger(open) || open <= 0)
    throw new Error("Invalid selection")
  return `/transactions?open=${open}`
}

export function connect(
  port: MessagePort,
  mount: (
    path: string,
    role: Role,
    code: string | undefined,
    host: Host
  ) => Promise<Controls>
) {
  let sequence = 0
  // An owner's syncs and imports can take minutes; Tern allows them ten.
  let wait = 15000
  let started = false
  let closed = false
  let controls: Controls | undefined
  // A host may ask for a place or a theme as soon as Money reports where it
  // is, which can be before Money has finished starting: the latest of each
  // waits for it.
  let queued: { go?: Section | Page; theme?: Theme } = {}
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
      const role = startRole(data)
      if (role === "owner") wait = 10 * 60_000 + 15000
      try {
        controls = await mount(
          initialPath(data.open),
          role,
          startCode(data),
          startHost(data)
        )
      } catch {
        return fail()
      }
      if (closed) return
      if (queued.theme) controls.theme(queued.theme)
      if (queued.go) controls.go(queued.go)
      queued = {}
    } else if (data?.type === "back") {
      controls?.back()
    } else if (started && data?.type === "go") {
      // An unknown place is ignored, not fatal: a newer Tern may list more.
      if (!isDestination(data.to)) return
      if (controls) controls.go(data.to)
      else queued.go = data.to
    } else if (started && data?.type === "theme") {
      if (!isTheme(data.value)) return
      if (controls) controls.theme(data.value)
      else queued.theme = data.value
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
      const timeout = setTimeout(fail, wait)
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

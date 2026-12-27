import {
  isStepKey,
  publicPlace,
  type Step,
} from "../../../src/shared/money-place"
import { isDestination, type Destination } from "./navigation"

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
      history?: "host"
      path?: string
      key?: string
    }
  | { type: "back" }
  | { type: "pause" }
  | { type: "resume" }
  | ({ type: "visit"; was?: string } & Step)
  | { type: "go"; to: string }
  | { type: "theme"; value: Theme }
  | Reply

/**
 * How Tern draws Money. `shell`: Tern draws Money's places itself (its
 * sidebar, the iPhone's menu), so Money draws none. `back`: Tern also draws
 * Back (the iPhone's toolbar), so Money's pages leave out their way up.
 * `theme`: Tern's light or dark, which Money follows instead of its own.
 * `step`: Tern keeps Money's history in the browser's, and this names the step
 * Money starts on; without it Money keeps a history of its own.
 * An older Tern sends none of these and gets Money's own navigation.
 */
export type Host = {
  shell: boolean
  back: boolean
  theme?: Theme
  step?: string
}

/** What the host may do once Money is running. */
export type Controls = {
  back: () => void
  go: (to: Destination) => void
  visit?: (path: string, key: string, was?: string) => void
  pause?: () => void
  resume?: () => void
  theme: (value: Theme) => void
}

const isTheme = (value: unknown): value is Theme =>
  value === "light" || value === "dark"

export function startHost(command: {
  shell?: unknown
  back?: unknown
  theme?: unknown
  history?: unknown
  key?: unknown
}): Host {
  const shell = command.shell === "host"
  return {
    shell,
    back: shell && command.back === "host",
    ...(isTheme(command.theme) && { theme: command.theme }),
    ...(command.history === "host" &&
      isStepKey(command.key) && { step: command.key }),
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

/** Where Money opens: the page in Tern's address bar, one entry, or Home. */
export function initialPath(open?: number, path?: unknown) {
  if (path !== undefined) return publicPlace(path) ?? "/"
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
  let queued: { go?: () => void; theme?: Theme; paused?: boolean } = {}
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
          initialPath(data.open, data.path),
          role,
          startCode(data),
          startHost(data)
        )
      } catch {
        return fail()
      }
      if (closed) return
      if (queued.theme) controls.theme(queued.theme)
      queued.go?.()
      if (queued.paused) controls.pause?.()
      queued = {}
    } else if (data?.type === "back") {
      controls?.back()
    } else if (started && data?.type === "go") {
      // An unknown place is ignored, not fatal: a newer Tern may list more.
      if (!isDestination(data.to)) return
      const to = data.to
      const go = () => controls?.go(to)
      if (controls) go()
      else queued.go = go
    } else if (started && data?.type === "visit") {
      const { key, was } = data
      const path = publicPlace(data.path)
      if (!path || !isStepKey(key)) return
      const visit = () =>
        controls?.visit?.(path, key, isStepKey(was) ? was : undefined)
      if (controls) visit()
      else queued.go = visit
    } else if (started && data?.type === "pause") {
      if (controls) controls.pause?.()
      else queued.paused = true
    } else if (started && data?.type === "resume") {
      if (controls) controls.resume?.()
      else queued.paused = false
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
      // Only this call gives up: an unanswered save mustn't take the edit with
      // it. Its answer, should it still come, finds nobody waiting.
      const timeout = setTimeout(() => settle(), wait)
      const settle = (reply?: Reply) => {
        clearTimeout(timeout)
        pending.delete(id)
        if (!reply) return reject(new Error("Money didn’t answer"))
        resolve(
          new Response(
            reply.status === 204 ? null : JSON.stringify(reply.body),
            { status: reply.status }
          )
        )
      }
      pending.set(id, settle)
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

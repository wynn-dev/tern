import { connect } from "./bridge"
import type { Host, Role } from "./bridge"

export type ExportKind = "transactions" | "database"

export const embedded = true

let channel: ReturnType<typeof connect>
let role: Role = "ledger"
let code: string | undefined
let host: Host = { shell: false, back: false }
export function request(url: string, init: RequestInit) {
  return channel.request(url, init)
}

/**
 * Only a client Tern approved as owner (`tern money owner CODE`) manages
 * settings, connections, rules, imports and assistants. Tern's server refuses
 * those calls for anyone else; this only keeps the controls out of sight.
 */
export function canManage() {
  return role === "owner"
}

/** This ledger client's code in `tern money list`, when Tern gave it. */
export function clientCode() {
  return code
}

/** Tern draws Money's places (its sidebar, the iPhone's menu) and theme, so Money leaves them out. */
export function hostShell() {
  return host.shell
}

/** Tern draws Back too (the iPhone's toolbar), so pages leave out their way up. */
export function hostBack() {
  return host.back
}

/**
 * Tern's own keys work in Money too: a letter after G, C for a new message, a
 * comma for Settings, ? for the list of them. False where Tern doesn't take them.
 */
export function pressHost(key: string, going: boolean) {
  if (!host.step || key.length !== 1) return false
  if (!going && !["c", ",", "?"].includes(key)) return false
  channel.send({ type: "key", key, ...(going && { going }) })
  return true
}

/** Asks Tern to open a bank or broker page outside Money, after the person confirms. */
export function openExternal(url: string) {
  if (canManage()) channel.send({ type: "external", url })
}

export function download(kind: ExportKind) {
  if (canManage()) channel.send({ type: "export", kind })
}

export function launch(mount: Parameters<typeof connect>[1]) {
  if (
    window.parent === window ||
    window.origin !== "null" ||
    location.href !== "about:srcdoc"
  )
    return
  const { port1, port2 } = new MessageChannel()
  channel = connect(port1, (path, granted, listed, shell) => {
    role = granted
    code = listed
    host = shell
    return mount(path, granted, listed, shell)
  })
  window.addEventListener("pagehide", channel.close, { once: true })
  window.parent.postMessage({ type: "florin:ready" }, "*", [port2])
  return channel
}

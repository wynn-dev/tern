import { connect } from "./bridge"
import type { Role } from "./bridge"

export type ExportKind = "transactions" | "database"

export const embedded = true

let channel: ReturnType<typeof connect>
let role: Role = "ledger"
let code: string | undefined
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
  channel = connect(port1, (path, granted, listed) => {
    role = granted
    code = listed
    return mount(path, granted)
  })
  window.addEventListener("pagehide", channel.close, { once: true })
  window.parent.postMessage({ type: "florin:ready" }, "*", [port2])
  return channel
}

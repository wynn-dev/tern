import { connect } from "./bridge"

export const embedded = true

let channel: ReturnType<typeof connect>
export function request(url: string, init: RequestInit) {
  return channel.request(url, init)
}

export function launch(mount: Parameters<typeof connect>[1]) {
  if (
    window.parent === window ||
    window.origin !== "null" ||
    location.href !== "about:srcdoc"
  )
    return
  const { port1, port2 } = new MessageChannel()
  channel = connect(port1, mount)
  window.addEventListener("pagehide", channel.close, { once: true })
  window.parent.postMessage({ type: "florin:ready" }, "*", [port2])
  return channel
}

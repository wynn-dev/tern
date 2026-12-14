export const embedded = false

export function request(url: string, init: RequestInit) {
  return fetch(url, init)
}

/** Standalone florin is its own owner: every control is available. */
export function canManage() {
  return true
}

/** Standalone florin draws its own navigation, Back and theme. */
export function hostShell() {
  return false
}

export function hostBack() {
  return false
}

/** Tern's code for a ledger-only client; standalone has none. */
export function clientCode(): string | undefined {
  return undefined
}

/** Leaves for a bank or broker page; it sends the browser back when done. */
export function openExternal(url: string) {
  window.location.href = url
}

export type ExportKind = "transactions" | "database"

/** Downloads an export of the whole ledger. */
export function download(kind: ExportKind) {
  window.location.href = `/api/export/${kind}`
}

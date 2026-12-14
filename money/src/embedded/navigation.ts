type Editor = {
  editorId: number | null
  dirty: boolean
  close?: () => void
}
type EditorStore = {
  state: { isDirty: boolean }
  subscribe: (changed: () => void) => { unsubscribe: () => void }
}

/**
 * Money's top-level places, which a host that draws its own navigation (Tern's
 * sidebar, the iPhone's menu) may open with `{ type: "go", to }`. Keep in step
 * with Tern's sidebar (src/web/money/sections.ts) and the iPhone's menu.
 */
export const SECTIONS = [
  "/",
  "/transactions",
  "/budget",
  "/accounts",
  "/reports",
  "/subscriptions",
  "/activity",
  "/settings",
] as const
export type Section = (typeof SECTIONS)[number]

export const isSection = (to: unknown): to is Section =>
  typeof to === "string" && (SECTIONS as readonly string[]).includes(to)

/**
 * The places inside a place that a host lists under it (Tern's sidebar nests
 * them under Reports and Settings), so Money draws no strip of its own.
 */
export const PAGES = [
  "/reports/net-worth",
  "/reports/spending",
  "/reports/income-expenses",
  "/reports/cash-flow",
  "/settings?section=general",
  "/settings?section=connections",
  "/settings?section=payees",
  "/settings?section=rules",
] as const
export type Page = (typeof PAGES)[number]

export const isPage = (to: unknown): to is Page =>
  typeof to === "string" && (PAGES as readonly string[]).includes(to)

/** Where a host may send Money: a place, or a page inside one. */
export const isDestination = (to: unknown): to is Section | Page =>
  isSection(to) || isPage(to)

/** The page inside a place that `location` shows: Settings alone is General. */
export function pageOf(location: { pathname: string; search?: string }) {
  if (location.pathname === "/settings") {
    const section =
      new URLSearchParams(location.search).get("section") || "general"
    const page = `/settings?section=${section}`
    return isPage(page) ? page : null
  }
  return isPage(location.pathname) ? location.pathname : null
}

/** The place `pathname` belongs to: /accounts/12 is in Accounts; /setup and anything unknown, Home. */
export function sectionOf(pathname: string): Section {
  const top = `/${pathname.split("/")[1] ?? ""}`
  return isSection(top) ? top : "/"
}

let active: Editor | undefined
let notify: (() => void) | undefined

export function reportNavigation(
  send: (message: object) => void,
  canGoBack: () => boolean,
  location: () => { pathname: string; search?: string }
) {
  notify = () => {
    const here = location()
    const page = pageOf(here)
    send({
      type: "navigation",
      canGoBack: canGoBack(),
      editorId: active?.editorId ?? null,
      dirty: active?.dirty ?? false,
      section: sectionOf(here.pathname),
      ...(page && { page }),
    })
  }
  notify()
  return notify
}

export function trackEditor(
  editorId: number | null,
  store: EditorStore,
  close?: () => void
) {
  const editor: Editor = { editorId, dirty: store.state.isDirty, close }
  active = editor
  notify?.()
  const subscription = store.subscribe(() => {
    if (active !== editor || editor.dirty || !store.state.isDirty) return
    editor.dirty = true
    notify?.()
  })
  return () => {
    subscription.unsubscribe()
    if (active !== editor) return
    active = undefined
    notify?.()
  }
}

/**
 * Closes the open editor, its changes gone: the host has asked about them
 * before sending Money anywhere, even to the place it is already showing,
 * where nothing else would close it.
 */
export function discardEditor() {
  active?.close?.()
}

/**
 * Back, once the host has asked: the editor goes too, since the page behind
 * may be the same one (Transactions with its search) and keep it open.
 */
export function goBack(history: { canGoBack: () => boolean; back: () => void }) {
  discardEditor()
  if (history.canGoBack()) history.back()
}

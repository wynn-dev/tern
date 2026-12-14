type Editor = { editorId: number | null; dirty: boolean }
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
  pathname: () => string
) {
  notify = () =>
    send({
      type: "navigation",
      canGoBack: canGoBack(),
      editorId: active?.editorId ?? null,
      dirty: active?.dirty ?? false,
      section: sectionOf(pathname()),
    })
  notify()
  return notify
}

export function trackEditor(editorId: number | null, store: EditorStore) {
  const editor = { editorId, dirty: store.state.isDirty }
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

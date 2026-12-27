import {
  pageOf,
  sectionOf,
  type DraftNote,
} from "../../../src/shared/money-place"
import type { At } from "./place"

type Editor = {
  editorId: number | null
  dirty: boolean
  close?: () => void
}
type EditorStore = {
  state: { isDirty: boolean }
  subscribe: (changed: () => void) => { unsubscribe: () => void }
}

export {
  isDestination,
  isPage,
  isSection,
  pageOf,
  PAGES,
  sectionOf,
  SECTIONS,
  type Destination,
  type DraftNote,
  type Page,
  type Section,
} from "../../../src/shared/money-place"

let active: Editor | undefined
let drafts: DraftNote[] = []
let notify: ((at?: At) => void) | undefined

/**
 * Tells the host where Money is and what is unsaved in it. `at`, only where
 * the host keeps Money's history: the step just taken, for the address bar.
 */
export function reportNavigation(
  send: (message: object) => void,
  canGoBack: () => boolean,
  location: () => { pathname: string; search?: string }
) {
  notify = (at) => {
    const here = location()
    const page = pageOf(here)
    send({
      type: "navigation",
      canGoBack: canGoBack(),
      editorId: active?.editorId ?? null,
      dirty: active?.dirty || drafts.length > 0,
      section: sectionOf(here.pathname),
      ...(page && { page }),
      ...(drafts.length > 0 && { drafts }),
      ...(at && { at }),
    })
  }
  notify()
  return notify
}

/**
 * The entries with an unsaved edit, which Money keeps in memory while other
 * places show: the host lists them so there is always a way back. Only the
 * entry's id (null for a new one), payee and date; never what was typed.
 */
export function reportDrafts(next: DraftNote[]) {
  const same =
    next.length === drafts.length &&
    next.every(
      (d, i) =>
        d.id === drafts[i].id &&
        d.title === drafts[i].title &&
        d.date === drafts[i].date
    )
  if (same) return
  drafts = next.map(({ id, title, date }) => ({
    id,
    title: title.slice(0, 120),
    ...(date && { date }),
  }))
  notify?.()
}

const resumed = new Set<() => void>()
/** Runs `back` each time Money returns to view with its access just checked again; returns its own undo. */
export function onResume(back: () => void) {
  resumed.add(back)
  return () => void resumed.delete(back)
}
export const resume = () => resumed.forEach((back) => back())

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

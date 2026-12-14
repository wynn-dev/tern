type Editor = { editorId: number | null; dirty: boolean }
type EditorStore = {
  state: { isDirty: boolean }
  subscribe: (changed: () => void) => { unsubscribe: () => void }
}

let active: Editor | undefined
let notify: (() => void) | undefined

export function reportNavigation(
  send: (message: object) => void,
  canGoBack: () => boolean
) {
  notify = () =>
    send({
      type: "navigation",
      canGoBack: canGoBack(),
      editorId: active?.editorId ?? null,
      dirty: active?.dirty ?? false,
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

// Run by theme.test.ts in a bun of its own: the page has to exist before lib/theme is imported.
import { afterAll, expect, test } from "bun:test"
import { GlobalWindow } from "happy-dom"

const win = new GlobalWindow({ url: "http://localhost/" })
const g = globalThis as Record<string, unknown>
for (const k of Object.getOwnPropertyNames(win)) {
  if (k in globalThis && !/^(Event|EventTarget|\w+Event)$/.test(k)) continue
  try {
    g[k] = (win as unknown as Record<string, unknown>)[k]
  } catch {}
}
Object.assign(g, {
  window: win,
  document: win.document,
  IS_REACT_ACT_ENVIRONMENT: true,
})
// The OS is dark, and says so again later: Tern's own choice must still win.
const listeners = new Set<() => void>()
g.matchMedia = () => ({
  matches: true,
  addEventListener: (_: string, fn: () => void) => listeners.add(fn),
  removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
})
afterAll(() => void win.happyDOM.close())

const { act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { applyHostTheme, useTheme } = await import("@/lib/theme")

const root = document.documentElement
let current: ReturnType<typeof useTheme> | undefined
function Probe() {
  current = useTheme()
  return null
}

test("Money shows Tern's theme, not the OS's or its own setting", async () => {
  const view = createRoot(document.body.appendChild(document.createElement("div")))
  await act(async () => view.render(<Probe />))
  applyHostTheme("light")
  expect(root.classList.contains("dark")).toBe(false)
  await act(async () => {})
  expect(current?.[0]).toBe("light")

  // the OS turning dark changes nothing
  listeners.forEach((fn) => fn())
  expect(root.classList.contains("dark")).toBe(false)
  // nor does Money's own theme menu
  await act(async () => current?.[1]("dark"))
  expect(root.classList.contains("dark")).toBe(false)
  expect(localStorage.getItem("florin-theme")).toBeNull()

  // Tern switching does
  await act(async () => applyHostTheme("dark"))
  expect(root.classList.contains("dark")).toBe(true)
  expect(current?.[0]).toBe("dark")
  await act(async () => view.unmount())
})

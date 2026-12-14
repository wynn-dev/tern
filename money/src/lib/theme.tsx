import { useEffect, useState } from "react"
import { embedded } from "@/lib/platform"

export type Theme = "light" | "dark" | "system"

const KEY = "florin-theme"
let frameTheme: Theme = "system"
/** Set once Tern says which theme it shows: from then on only Tern changes it. */
let hostTheme: "light" | "dark" | null = null

/** Runs before first paint (inlined in <head>) so the page never flashes the wrong theme. */
export const themeScript = `(function(){try{var t=localStorage.getItem("${KEY}")||"system";var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d)}catch(e){}})()`

function toggle(dark: boolean) {
  const root = document.documentElement
  if (root.classList.contains("dark") === dark) return
  // Switch without every transition firing at once, as Tern does.
  root.classList.add("no-transitions")
  root.classList.toggle("dark", dark)
  requestAnimationFrame(() =>
    requestAnimationFrame(() => root.classList.remove("no-transitions"))
  )
}

function apply(theme: Theme) {
  if (hostTheme) return
  toggle(
    theme === "dark" ||
      (theme === "system" &&
        matchMedia("(prefers-color-scheme: dark)").matches)
  )
}

/** Tells every useTheme on the page (sidebar menu, settings) about a change. */
const CHANGE = "florin-theme-change"

/**
 * Shows Tern's resolved theme. Tern sends it at start and on every change;
 * while it is set, neither the OS setting nor Money's own preference applies,
 * so Money never drifts from the window around it.
 */
export function applyHostTheme(value: "light" | "dark") {
  hostTheme = value === "dark" ? "dark" : "light"
  toggle(hostTheme === "dark")
  window.dispatchEvent(new Event(CHANGE))
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setTheme] = useState<Theme>("system")
  useEffect(() => {
    const read = () =>
      setTheme(
        hostTheme ??
          (embedded
            ? frameTheme
            : ((localStorage.getItem(KEY) as Theme | null) ?? "system"))
      )
    read()
    window.addEventListener(CHANGE, read)
    return () => window.removeEventListener(CHANGE, read)
  }, [])
  useEffect(() => {
    if (theme !== "system") return
    const media = matchMedia("(prefers-color-scheme: dark)")
    const onChange = () => apply("system")
    media.addEventListener("change", onChange)
    return () => media.removeEventListener("change", onChange)
  }, [theme])
  return [
    theme,
    (next) => {
      if (hostTheme) return
      if (embedded) frameTheme = next
      else localStorage.setItem(KEY, next)
      setTheme(next)
      apply(next)
      window.dispatchEvent(new Event(CHANGE))
    },
  ]
}

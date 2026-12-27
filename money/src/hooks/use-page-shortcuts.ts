import { useEffect } from "react"
import { useNavigate } from "@tanstack/react-router"
import { pressHost } from "@/embedded/transport"
import { hasCommand, openPalette, runCommand } from "@/lib/commands"

/** Where Money has a history and keys of its own: an iPhone from before Money's native pages. */
const pages = {
  h: "/",
  t: "/transactions",
  b: "/budget",
  a: "/accounts",
  r: "/reports",
  y: "/activity",
  s: "/settings",
} as const

export function usePageShortcuts() {
  const navigate = useNavigate()
  useEffect(() => {
    let prefix = 0
    function onKey(event: KeyboardEvent) {
      const target = event.target
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (target instanceof HTMLElement &&
          (target.isContentEditable ||
            target.closest(
              "input,textarea,select,[role=dialog],[role=menu],[role=listbox]"
            ))) ||
        document.querySelector("[role=dialog][data-state=open]")
      )
        return
      const key = event.key.toLowerCase()
      const going = Date.now() - prefix < 1200
      if (pressHost(event.key, going)) {
        event.preventDefault()
        prefix = 0
        return
      }
      if (key === "/") {
        event.preventDefault()
        if (hasCommand("focus-search")) runCommand("focus-search")
        else openPalette()
      } else if (going && Object.hasOwn(pages, key)) {
        event.preventDefault()
        void navigate({ to: pages[key as keyof typeof pages] })
      }
      prefix = key === "g" && !event.shiftKey ? Date.now() : 0
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [navigate])
}

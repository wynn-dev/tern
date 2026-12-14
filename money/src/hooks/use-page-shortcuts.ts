import { useEffect } from "react"
import { useNavigate } from "@tanstack/react-router"
import { hasCommand, openPalette, runCommand } from "@/lib/commands"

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
      if (key === "/") {
        event.preventDefault()
        if (hasCommand("focus-search")) runCommand("focus-search")
        else openPalette()
      } else if (Date.now() - prefix < 1200 && Object.hasOwn(pages, key)) {
        event.preventDefault()
        void navigate({ to: pages[key as keyof typeof pages] })
      }
      prefix = key === "g" && !event.shiftKey ? Date.now() : 0
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [navigate])
}

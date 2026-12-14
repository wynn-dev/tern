import { useState } from "react"
import { useIsMobile } from "@/hooks/use-mobile"
import { embedded } from "@/lib/platform"

export function useEditorLayout(open: boolean) {
  const compact = useIsMobile()
  const [layout, setLayout] = useState({ open, compact })
  if (open !== layout.open) {
    setLayout({ open, compact: open ? compact : layout.compact })
  }
  return embedded ? layout.compact : compact
}

export function watchEditor(scroller: HTMLDivElement | null) {
  if (!embedded || !scroller) return
  let pending = 0
  const reveal = () => {
    cancelAnimationFrame(pending)
    pending = requestAnimationFrame(() => {
      const field = document.activeElement
      if (
        !field ||
        !scroller.contains(field) ||
        !field.matches('input,textarea,select,[contenteditable="true"]')
      )
        return
      const panel = scroller.getBoundingClientRect()
      const box = field.getBoundingClientRect()
      if (box.top < panel.top || box.bottom > panel.bottom) {
        scroller.scrollTop +=
          (box.top + box.bottom - panel.top - panel.bottom) / 2
      }
    })
  }
  const observer = new ResizeObserver(reveal)
  observer.observe(scroller)
  scroller.addEventListener("focusin", reveal)
  return () => {
    observer.disconnect()
    scroller.removeEventListener("focusin", reveal)
    cancelAnimationFrame(pending)
  }
}

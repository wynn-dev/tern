// The one page shape Money shares with Mail: a list of its own scroll at the
// left, and beside it what the list leads to. Where both don't fit, the page
// is one column, or the open side has it to itself.
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { createLink } from "@tanstack/react-router"
import { ArrowLeftIcon } from "lucide-react"
import type { ComponentPropsWithoutRef, ReactNode, UIEvent } from "react"
import { Action } from "@/components/detail"
import { usePlaceMemory } from "@/embedded/place"
import { cn } from "@/lib/utils"

/** The room a page has, and whether a list and its detail (at least `min` of it) fit beside each other. */
export function useSplit(min = 720) {
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = frame.current!
    // no width: Mail or Calendar is showing instead
    const measure = () => el.clientWidth && setWidth(el.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return {
    frame,
    width,
    split: width >= min,
    /** The list's width beside a detail, as Mail's. */
    index: width < 900 ? 320 : Math.min(540, Math.max(360, width * 0.35)),
  }
}

/** The open side stands where the list was, so its name is the page's heading. */
export const Covering = createContext(false)

/** The name of what is open: a heading under the list's, or in its place. */
export function OpenName(props: ComponentPropsWithoutRef<"h2">) {
  const Tag = useContext(Covering) ? "h1" : "h2"
  return <Tag {...props} />
}

export function Split({
  title,
  beside,
  note,
  actions,
  list,
  pane,
  stack,
  stackHead,
  covered = false,
  table = false,
}: {
  title: ReactNode
  /** A control that belongs to the title, such as which month. */
  beside?: ReactNode
  /** Quiet words beside the title, as Mail's "10 unread". */
  note?: ReactNode
  actions?: ReactNode
  list: ReactNode
  /** Beside the list: its own scroll unless it brings one. */
  pane: ReactNode
  /** One column's content; without it, the list or, `covered`, the pane has the page. */
  stack?: ReactNode
  /** That column's header, where it isn't the list's. */
  stackHead?: ReactNode
  covered?: boolean
  /** The list is a table: it gets the room, and the pane a side of it. */
  table?: boolean
}) {
  // a table with nothing open needs its width more than what stands beside it
  const { frame, width, split, index } = useSplit(
    table && stack !== undefined ? 980 : 720
  )
  const side = Math.min(420, Math.max(340, width * 0.34))
  const header = <ListHeader {...{ title, beside, note, actions }} />
  let content: ReactNode = null
  if (split)
    content = (
      <>
        <div
          className="flex min-w-0 shrink-0 flex-col border-r"
          style={{ width: table ? width - side : index }}
        >
          {header}
          <Scroller name="list">{list}</Scroller>
        </div>
        <div
          className={cn(
            "flex min-w-0 flex-1",
            table && "[--gutter:--spacing(6)]"
          )}
        >
          {pane}
        </div>
      </>
    )
  else if (width && stack !== undefined)
    content = (
      <Scroller name="page">
        {stackHead ?? header}
        {stack}
      </Scroller>
    )
  else if (width)
    content = (
      <>
        <div
          inert={covered}
          className={cn("flex w-full min-w-0 flex-col", covered && "invisible")}
        >
          {header}
          <Scroller name="list">{list}</Scroller>
        </div>
        {covered && (
          <div className="absolute inset-0 flex">
            <Covering.Provider value>{pane}</Covering.Provider>
          </div>
        )}
      </>
    )
  return (
    <div
      ref={frame}
      className="relative min-h-0 flex-1 [--gutter:--spacing(8)]"
    >
      <div className="absolute inset-0 flex">{content}</div>
    </div>
  )
}

/** Mail's list header: 56px, the view's name, a quiet count and what it can do. */
export function ListHeader({
  title,
  beside,
  note,
  actions,
}: {
  title: ReactNode
  beside?: ReactNode
  note?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="@container/header flex h-14 shrink-0 items-center gap-2 pr-3 pl-5">
      <h1 className="truncate text-headline">{title}</h1>
      {beside}
      {note && (
        <span className="min-w-0 truncate text-[12px] text-muted-foreground tabular-nums">
          {note}
        </span>
      )}
      <span className="flex-1" />
      {actions}
    </header>
  )
}

/** A page of one column with all the room: a report, or settings. */
export function Single({
  title,
  beside,
  name = "page",
  children,
}: {
  title: ReactNode
  beside?: ReactNode
  /** What its scroll is remembered as. */
  name?: string
  children: ReactNode
}) {
  return (
    <div className="relative min-h-0 flex-1">
      <div className="absolute inset-0 flex flex-col">
        <ListHeader title={title} beside={beside} />
        <Scroller key={name} name={name}>
          <div className="@container px-5">{children}</div>
        </Scroller>
      </div>
    </div>
  )
}

/** A column with its own scroll, found again where it was left. */
export function Scroller({
  name,
  className,
  children,
}: {
  name: string
  className?: string
  children: ReactNode
}) {
  const memory = usePlaceMemory()
  const el = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  // What it held may still be loading: wait until there is that much of it.
  useLayoutEffect(() => {
    const top = memory.get<number>(`scroll-${name}`)
    const box = el.current!
    if (!top) return
    const restore = () => {
      if (box.scrollHeight - box.clientHeight < top) return
      box.scrollTop = top
      observer.disconnect()
    }
    const observer = new ResizeObserver(restore)
    observer.observe(inner.current!)
    return () => observer.disconnect()
  }, [memory, name])
  return (
    <div
      ref={el}
      className="scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
      onScroll={(e: UIEvent<HTMLDivElement>) =>
        memory.set(`scroll-${name}`, e.currentTarget.scrollTop)
      }
    >
      <div
        ref={inner}
        className={cn(
          "pb-10 in-[.host-phone]:pb-[calc(4rem+env(safe-area-inset-bottom))]",
          className
        )}
      >
        {children}
      </div>
    </div>
  )
}

/**
 * What a list leads to, set as an open email: a bar, and one readable column
 * under it. Given `onClose` it is one of the list's rows, open; null when the
 * page always has one open.
 */
export function Pane({
  label,
  bar,
  foot,
  onClose,
  stacked = false,
  children,
}: {
  label: string
  bar?: ReactNode
  /** Kept in sight under the column, such as Save. */
  foot?: ReactNode
  onClose?: (() => void) | null
  /** Part of a single column: no scroll or bar of its own. */
  stacked?: boolean
  children: ReactNode
}) {
  const row = onClose !== undefined
  const body = (
    <div
      className={cn(
        "@container mx-auto w-full px-(--gutter) max-md:px-5",
        row ? "max-w-[640px] pt-6 max-md:pt-2" : "max-w-[860px]"
      )}
    >
      {children}
    </div>
  )
  const top = (bar || row) && (
    <header
      className={cn(
        "flex h-14 shrink-0 items-center",
        row
          ? "gap-0.5 px-[calc(var(--gutter)-0.75rem)] max-md:px-2"
          : "gap-2 px-(--gutter) max-md:px-5"
      )}
    >
      {onClose && (
        <Action label="Close" keys="Esc" onClick={onClose}>
          <ArrowLeftIcon />
        </Action>
      )}
      {bar}
    </header>
  )
  if (stacked)
    return (
      <section aria-label={label} className="pb-4">
        {top}
        {body}
      </section>
    )
  return (
    <section
      aria-label={label}
      tabIndex={-1}
      className="flex min-w-0 flex-1 flex-col bg-background outline-none"
    >
      {top}
      <Scroller name={row ? `pane-${label}` : "pane"}>{body}</Scroller>
      {foot}
    </section>
  )
}

/**
 * Mail's keys for a list and what it opens: j and k (or the arrows) go from
 * row to row, opening each while one is open, and Esc leaves a field, then
 * the row.
 */
export function useRowKeys(close?: () => void) {
  const keys = useRef<(e: KeyboardEvent) => void>(undefined)
  keys.current = (e) => {
    const target = e.target as HTMLElement
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
    if (
      target.closest?.(
        "[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[role=radiogroup]"
      ) ||
      document.querySelector(
        "[role=dialog][data-state=open],[role=alertdialog][data-state=open]"
      )
    )
      return
    const typing = target.closest?.("input,textarea,select,[contenteditable]")
    if (e.key === "Escape") {
      if (typing) {
        // out of the field; what was typed stays
        target.blur()
        target.closest<HTMLElement>("section[tabindex]")?.focus()
      } else if (close) close()
      else return
      return e.preventDefault()
    }
    const by = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 }[e.key]
    if (!by || typing) return
    const rows = [...document.querySelectorAll<HTMLElement>("[data-row]")]
    const open = rows.findIndex((row) => row.ariaCurrent)
    const at =
      open < 0 ? rows.indexOf(document.activeElement as HTMLElement) : open
    const next = rows[at < 0 ? 0 : at + by]
    if (!next) return
    e.preventDefault()
    next.scrollIntoView({ block: "nearest" })
    if (open < 0) next.focus({ preventScroll: true })
    else next.click()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current?.(e)
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
}

/** A group of rows under its name, as the days in a mailbox. */
export function Group({
  title,
  action,
  children,
  className,
}: {
  title: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn("pb-2", className)}>
      <div className="flex h-8 items-end justify-between gap-3 pr-5 pb-1.5 pl-8 text-[12px] text-muted-foreground tabular-nums max-md:[&>a]:-mb-2">
        <h2 className="truncate font-medium">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/** One row's box: Mail's height, inset, highlight and gutter (for a dot). */
export const ROW =
  "relative mx-2 flex min-h-11 flex-col justify-center rounded-md py-0.5 pr-3 pl-6 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset max-md:min-h-14"

type RowProps = {
  /** Whose it is, and at the right how much. */
  name: ReactNode
  value?: ReactNode
  /** Under them, what for, and at the right from where or when. */
  sub?: ReactNode
  meta?: ReactNode
  selected?: boolean
}

export function RowText({
  name,
  value,
  sub,
  meta,
}: Omit<RowProps, "selected">) {
  return (
    <>
      <span className="flex items-baseline gap-2.5 leading-5">
        <span className="min-w-0 flex-1 truncate text-[14px] font-[525]">
          {name}
        </span>
        <span className="shrink-0 text-[13px] font-medium tabular-nums">
          {value}
        </span>
      </span>
      {(sub || meta) && (
        <span className="flex items-center gap-2.5 text-[12px] leading-[18px] text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{sub}</span>
          <span className="shrink-0 tabular-nums">{meta}</span>
        </span>
      )}
    </>
  )
}

/** A row that opens something: a typed Link. */
export const RowLink = createLink(
  forwardRef<
    HTMLAnchorElement,
    Omit<ComponentPropsWithoutRef<"a">, "children"> & RowProps
  >(function RowAnchor(
    { name, value, sub, meta, selected, className, ...props },
    ref
  ) {
    return (
      <a
        ref={ref}
        aria-current={selected || undefined}
        data-row
        {...props}
        className={cn(
          ROW,
          selected ? "bg-selected" : "hover:bg-accent/60",
          className
        )}
      >
        <RowText name={name} value={value} sub={sub} meta={meta} />
      </a>
    )
  })
)

/** Quiet words that lead on, beside a title. */
export const QuietLink = createLink(
  forwardRef<HTMLAnchorElement, ComponentPropsWithoutRef<"a">>(
    function QuietAnchor({ className, ...props }, ref) {
      return (
        <a
          ref={ref}
          {...props}
          className={cn(
            "shrink-0 rounded-sm text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand max-md:py-2",
            className
          )}
        />
      )
    }
  )
)

import { useCallback, useMemo, useSyncExternalStore } from "react"
import { useMatch, type RouterHistory } from "@tanstack/react-router"
import { publicPlace, stepKey } from "../../../src/shared/money-place"

/**
 * What Money remembers about each step of the browser's history: the whole
 * location, with the search text its address leaves out, and whatever a page
 * keeps for coming back (scroll, an open group). In this frame's memory only;
 * it goes when the frame goes.
 */
type Step = { href: string; values: Map<string, unknown> }

const steps = new Map<string, Step>()
/** The last step each page was on, for a page still drawn while the next one loads. */
const last = new Map<string, string>()
let current = stepKey()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((listener) => listener())
const pathOf = (href: string) => href.split("?")[0]

function arrive(key: string, href: string, values: Map<string, unknown>) {
  current = key
  steps.set(key, { href, values })
  last.set(pathOf(href), key)
  changed()
}

/** Where Money is, as Tern's address bar and history know it. `was`: the step this one came after or took the name of. */
export type At = {
  path: string
  key: string
  step: "push" | "replace"
  was?: string
}

/**
 * Ties Money's own router to Tern's history: every move gets a step Tern can
 * put in the browser's history, and `visit` is Tern saying which one is open.
 * `moved` hears of both, a visit without a step: Tern's history has it already,
 * but its sidebar still has to learn which page that is.
 */
export function followHistory(
  history: RouterHistory,
  start: string | undefined,
  moved: (at?: At) => void
) {
  const href = () => `${history.location.pathname}${history.location.search}`
  const path = () => publicPlace(href()) ?? "/"
  let visiting: string | undefined
  arrive(start ?? stepKey(), href(), new Map())
  const stop = history.subscribe(({ action }) => {
    const was = current
    const push = action.type === "PUSH"
    const key = visiting ?? (push ? stepKey() : was)
    const here = steps.get(was)
    // the same page with another filter or entry open keeps its place; another page starts at its top
    const same = here && pathOf(here.href) === history.location.pathname
    const values = visiting
      ? steps.get(visiting)?.values
      : same
        ? push
          ? new Map(here.values)
          : here.values
        : undefined
    arrive(key, href(), values ?? new Map())
    moved(
      visiting
        ? undefined
        : { path: path(), key, step: push ? "push" : "replace", was }
    )
  })
  return {
    stop,
    at: (): At => ({ path: path(), key: current, step: "replace" }),
    /**
     * Tern opened this step (Back, Forward, a result from Find, a return from
     * Mail). `was`: it is the step Money is on under a new name, so nothing moves.
     */
    visit(to: string, key: string, was?: string) {
      const here = steps.get(current)
      if (was !== undefined && was === current && here) {
        return arrive(key, here.href, new Map(here.values))
      }
      const known = steps.get(key)
      const target = known && publicPlace(known.href) === to ? known.href : to
      if (key === current && target === href()) return
      visiting = key
      try {
        history.replace(target)
      } finally {
        visiting = undefined
      }
    },
  }
}

const read = (page: string) =>
  steps.get(
    pathOf(steps.get(current)?.href ?? "") === page
      ? current
      : (last.get(page) ?? "")
  )?.values

/** The page a component is drawn in, which is not yet the next one while that loads. */
const usePage = () =>
  useMatch({ strict: false, select: (match) => match.pathname }) as string

/**
 * State that belongs to this place in the browser's history: Back finds it as
 * it was left. For what isn't in the address, such as an open group.
 */
export function usePlaceState<T>(name: string, initial: T) {
  const page = usePage()
  const value = useSyncExternalStore(
    useCallback((listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    }, []),
    () => {
      const values = read(page)
      return values?.has(name) ? (values.get(name) as T) : initial
    }
  )
  const set = useCallback(
    (next: T) => {
      read(page)?.set(name, next)
      changed()
    },
    [page, name]
  )
  return [value, set] as const
}

/** The same memory without drawing again on each change: for a scroll position. */
export function usePlaceMemory() {
  const page = usePage()
  return useMemo(
    () => ({
      get: <T>(name: string) => read(page)?.get(name) as T | undefined,
      set: (name: string, value: unknown) => void read(page)?.set(name, value),
    }),
    [page]
  )
}

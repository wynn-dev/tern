import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Toaster } from "@/components/ui/sonner"
import { Masthead } from "@/components/masthead"
import { BottomBar } from "@/components/bottom-bar"
import { BankReturns } from "@/components/connections/enable-banking/connect-bank-dialog"
import { onOpenPalette } from "@/lib/commands"
import { usePageShortcuts } from "@/hooks/use-page-shortcuts"
import { Route as home } from "@/routes/_app/index"
import { Route as accounts } from "@/routes/_app/accounts/index"
import { Route as account } from "@/routes/_app/accounts/$id"
import { Route as budget } from "@/routes/_app/budget/index"
import { Route as month } from "@/routes/_app/budget/$month"
import { Route as reports } from "@/routes/_app/reports/index"
import { Route as report } from "@/routes/_app/reports/$report"
import { Route as subscriptions } from "@/routes/_app/subscriptions"
import { Route as activity } from "@/routes/_app/activity"
import { Route as transactions } from "@/routes/_app/transactions"
import { Route as settings } from "@/routes/_app/settings"
import { queries } from "@/lib/api"
import { setLocale, setTimeZone } from "@/lib/format"
import { applyHostTheme } from "@/lib/theme"
import { hostShell, launch } from "./transport"
import {
  discardEditor,
  goBack,
  pageOf,
  reportNavigation,
  resume,
} from "./navigation"
import { followHistory } from "./place"
import { EmbeddedSetup } from "./setup"
import "./styles.css"

function Money() {
  usePageShortcuts()
  // Inside Tern's shell, Tern's sidebar or the iPhone's menu holds Money's
  // places; Money draws only the page.
  const shell = hostShell()
  return (
    <TooltipProvider>
      <div className="flex min-h-svh flex-col">
        {!shell && <Masthead />}
        <main className="flex min-w-0 flex-1 flex-col">
          <Outlet />
        </main>
        {!shell && <BottomBar />}
      </div>
      <BankReturns />
      <Toaster
        position="bottom-center"
        offset={{ bottom: "var(--money-toast)" }}
        mobileOffset={{ bottom: "var(--money-toast)" }}
      />
    </TooltipProvider>
  )
}

// Like standalone florin's root: Settings › General changes the locale or
// zone, then invalidates the router so every page renders with the new ones.
const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  loader: async ({ context }) => {
    const preferences = await context.queryClient.ensureQueryData(
      queries.settings()
    )
    const locale = preferences.locale || "en-GB"
    setLocale(locale)
    // The zone of the computer running Tern unless one is set, as standalone
    // florin used its server's; the browser's only if Tern doesn't say.
    const timeZone =
      preferences.timeZone ||
      preferences.effectiveTimeZone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone
    setTimeZone(timeZone)
    return { locale, timeZone }
  },
  component: Preferences,
})

function Preferences() {
  const { locale, timeZone } = root.useLoaderData()
  return <Outlet key={`${locale} ${timeZone}`} />
}
export const app = createRoute({
  getParentRoute: () => root,
  id: "_app",
  component: Money,
})
const pages = [
  ["/", home],
  ["/transactions", transactions],
  ["/accounts/", accounts],
  ["/accounts/$id", account],
  ["/budget/", budget],
  ["/budget/$month", month],
  ["/reports/", reports],
  ["/reports/$report", report],
  ["/subscriptions", subscriptions],
  ["/activity", activity],
  ["/settings", settings],
] as const
const setup = createRoute({
  getParentRoute: () => app,
  path: "/setup",
  component: EmbeddedSetup,
})
const routeTree = root.addChildren([
  app.addChildren([
    ...pages.map(([path, page]) => {
      const options = { id: path, path, getParentRoute: () => app }
      return page.update(options as never)
    }),
    setup,
  ]),
])

export function embeddedRouter(
  history: ReturnType<typeof createMemoryHistory>,
  queryClient: QueryClient
) {
  return createRouter({
    routeTree,
    history,
    context: { queryClient },
    origin: "https://money.invalid",
    scrollRestoration: false,
  })
}

const channel = launch(async (path, _role, _code, host) => {
  const root = document.documentElement
  root.classList.toggle("host-shell", host.shell)
  root.classList.toggle("host-phone", host.back)
  if (host.theme) applyHostTheme(host.theme)
  else root.classList.toggle("dark", matchMedia("(prefers-color-scheme: dark)").matches)
  const history = createMemoryHistory({ initialEntries: [path] })
  const report = reportNavigation(
    (message) => channel?.send(message),
    () => !host.step && history.canGoBack(),
    () => history.location
  )
  const steps = followHistory(history, host.step, (at) =>
    report(host.step ? at : undefined)
  )
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30000 } },
  })
  void queryClient.prefetchQuery(queries.accounts())
  await queryClient.ensureQueryData(queries.settings())
  const router = embeddedRouter(history, queryClient)
  for (const event of ["click", "auxclick"])
    document.addEventListener(event, (e) => {
      if (e.target instanceof Element && e.target.closest("a"))
        e.preventDefault()
    })
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return
    const button = event.target.closest("button, input")
    if (
      !(
        button instanceof HTMLButtonElement ||
        button instanceof HTMLInputElement
      ) ||
      button.type !== "submit" ||
      !button.form ||
      button.disabled
    )
      return
    event.preventDefault()
    if (button.form.reportValidity()) {
      button.form.dispatchEvent(
        new SubmitEvent("submit", {
          bubbles: true,
          cancelable: true,
          submitter: button,
        })
      )
    }
  })
  document.addEventListener(
    "keydown",
    (e) => {
      const key = e.key.toLowerCase()
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        (key === "k" || (e.shiftKey && key === "f"))
      ) {
        e.preventDefault()
        e.stopPropagation()
        channel?.send({ type: "find" })
      }
    },
    true
  )
  // While Mail or Calendar shows, this page can't hold the keyboard; the field
  // someone was typing in gets it back, its caret where it was, once Tern has
  // given this page the keyboard. It never takes it: Tern may show Mail again
  // by the time this page hears it was back.
  let field: Element | null = null
  let returning = false
  document.addEventListener("focusin", (e) => {
    field = e.target instanceof Element ? e.target : null
  })
  const refocus = () => {
    if (!returning || !document.hasFocus()) return
    returning = false
    const at = document.activeElement
    if (at && at !== document.body) return
    if (field instanceof HTMLElement && field.isConnected)
      field.focus({ preventScroll: true })
  }
  window.addEventListener("focus", refocus)
  const stopFind = onOpenPalette((query) =>
    channel?.send({ type: "find", ...(query && { query }) })
  )
  const view = createRoot(document.getElementById("root")!, {
    onUncaughtError: () => channel?.fail(),
  })
  view.render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  window.addEventListener(
    "pagehide",
    () => {
      stopFind()
      view.unmount()
      queryClient.clear()
    },
    { once: true }
  )
  return {
    back: () => goBack(history),
    // Its own place again from a page inside it (Accounts from an account)
    // goes up to it. A host that keeps its own history has asked first if an
    // edit would be lost, so there the open editor closes even where nothing
    // moves; Tern's sidebar never asks, and an unsaved edit stays.
    go: (to) => {
      if (!host.step) discardEditor()
      const here = history.location
      if (to === `${here.pathname}${here.search}` || to === pageOf(here)) return
      // Another report keeps the period and accounts chosen for this one.
      const keep = new URLSearchParams(here.search)
      const reports =
        here.pathname.startsWith("/reports/") && to.startsWith("/reports/")
      const search = reports
        ? [...keep].filter(([key]) => ["range", "from", "to", "accounts"].includes(key))
        : []
      history.push(search.length ? `${to}?${new URLSearchParams(search)}` : to)
    },
    visit: steps.visit,
    pause: () => {
      returning = false
      document.body.inert = true
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur()
    },
    // What may have changed while Mail or Calendar showed is read again; an
    // unsaved edit is compared with its entry by whoever holds it.
    resume: () => {
      document.body.inert = false
      returning = true
      void queryClient.refetchQueries({ type: "active", stale: true })
      resume()
      refocus()
    },
    theme: (value) => {
      if (host.shell) applyHostTheme(value)
    },
  }
})

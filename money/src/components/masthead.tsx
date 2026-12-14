// The desktop frame: one quiet line across the top, like a paper's masthead.
// The wordmark, the five places as words, Find or do (⌘K), and at the right
// the sync state (a word only when something needs you) and ⋯ with Activity,
// Settings and the theme. Phones use the bottom bar and the page header.
import { Link, useNavigate, useRouterState } from "@tanstack/react-router"
import { EllipsisIcon, RefreshCwIcon, SearchIcon } from "lucide-react"
import { useState } from "react"
import { NAV, THEMES, isActive } from "@/components/nav"
import {
  ConnectionList,
  StatusDot,
  syncSummary,
  useConnections,
} from "@/components/sync-status"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Kbd } from "@/components/ui/kbd"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { openPalette } from "@/lib/commands"
import { canManage, embedded } from "@/lib/platform"
import { useTheme } from "@/lib/theme"
import type { Theme } from "@/lib/theme"
import { cn } from "@/lib/utils"

/** The width every page's frame shares with the masthead, so edges align. */
// Inside Tern's shell a page starts where Mail's list does: 20px from the sidebar.
export const FRAME =
  "mx-auto w-full max-w-[88rem] px-4 md:px-6 lg:px-8 md:in-[.host-shell]:px-5 lg:in-[.host-shell]:px-5"

export function Masthead() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  return (
    <header className="sticky top-0 z-30 hidden border-b border-rule bg-background/95 backdrop-blur-md md:block">
      <div className={cn(FRAME, "flex h-12 items-stretch gap-5 lg:gap-8")}>
        {!embedded && (
          <Link
            to="/"
            className="-mx-1 flex items-center self-center rounded-sm px-1 font-display text-[21px] leading-none font-semibold tracking-tight italic outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            florin
          </Link>
        )}
        <nav aria-label="Main" className="flex items-stretch gap-4 lg:gap-6">
          {/* Subscriptions has room here; the phone's bar stays at five. */}
          {[
            ...NAV,
            { to: "/subscriptions", label: "Subscriptions" } as const,
          ].map((item) => {
            const active = isActive(item.to, pathname)
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px flex items-center border-b-2 border-transparent text-sm whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline focus-visible:underline-offset-4",
                  active && "border-ink font-medium text-foreground"
                )}
              >
                {item.label}
              </Link>
            )
          })}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          {!embedded && <FindField />}
          {canManage() && <SyncState />}
          <MoreMenu />
        </div>
      </div>
    </header>
  )
}

/** The way in to everything: a field on wide screens, an icon on narrow. */
function FindField() {
  return (
    <>
      <button
        type="button"
        onClick={() => openPalette()}
        className="mr-1 hidden h-8 w-64 items-center gap-2 rounded-md border border-rule bg-muted/40 px-2.5 text-sm text-muted-foreground transition-colors outline-none hover:border-foreground/25 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring xl:flex"
      >
        <SearchIcon className="size-4" />
        Find or do…
        <Kbd className="ml-auto bg-transparent">⌘K</Kbd>
      </button>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="xl:hidden"
            onClick={() => openPalette()}
          >
            <SearchIcon />
            <span className="sr-only">Find or do</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          Find or do <Kbd>⌘K</Kbd>
        </TooltipContent>
      </Tooltip>
    </>
  )
}

/**
 * Connections at a glance. All well: a quiet icon, the last sync in its
 * tooltip. A problem: its words, in its tone, so it can't be missed. Either
 * opens the list with each connection's fix. Nothing connected: nothing.
 */
function SyncState() {
  const connections = useConnections()
  const summary = syncSummary(connections)
  const [open, setOpen] = useState(false)
  if (!summary) return null
  const problem = summary.tone !== "ok"
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size={problem ? "sm" : "icon-sm"}
              className={cn(
                "text-muted-foreground",
                problem && "max-w-72 gap-2 font-normal",
                summary.tone === "warning" && "text-warning",
                summary.tone === "negative" && "text-negative"
              )}
            >
              {summary.syncing ? (
                <Spinner />
              ) : problem ? (
                <StatusDot tone={summary.tone} />
              ) : (
                <RefreshCwIcon />
              )}
              {problem ? (
                <span className="truncate">{summary.text}</span>
              ) : (
                <span className="sr-only">{summary.text}</span>
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        {!problem && <TooltipContent>{summary.text}</TooltipContent>}
      </Tooltip>
      <PopoverContent align="end" className="w-80 px-4 py-1">
        <ConnectionList
          connections={connections}
          onNavigate={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Activity, Settings and the theme: there when wanted, never in the way. */
function MoreMenu() {
  const navigate = useNavigate()
  const [theme, setTheme] = useTheme()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
        >
          <EllipsisIcon />
          <span className="sr-only">More</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onSelect={() => void navigate({ to: "/activity" })}>
          Activity
          <DropdownMenuShortcut>G Y</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void navigate({ to: "/settings" })}>
          Settings
          <DropdownMenuShortcut>G S</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Theme
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(v) => setTheme(v as Theme)}
        >
          {THEMES.map((t) => (
            <DropdownMenuRadioItem key={t.value} value={t.value}>
              {t.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

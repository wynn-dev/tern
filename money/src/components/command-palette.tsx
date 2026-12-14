// ⌘K / Ctrl K, the sidebar's "Find or do…", or Search in a phone's header:
// find an entry, go anywhere, or start an action. Also the app's other
// global keys: "/" for the page's own search, and g then a letter to go.
import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { openAccounts } from "@/components/nav"
import { MoveMoneyDialog } from "@/components/budget/move-money-dialog"
import {
  runnableSyncs,
  useConnections,
  useRunConnections,
} from "@/components/sync-status"
import { Money } from "@/components/money"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command"
import { queries } from "@/lib/api"
import { onOpenPalette, runCommand } from "@/lib/commands"
import { usePageShortcuts } from "@/hooks/use-page-shortcuts"
import type { CommandName } from "@/lib/commands"
import { formatDate, formatMonth, today } from "@/lib/format"
import { useTheme } from "@/lib/theme"
import { cn } from "@/lib/utils"

/** "2026-11" and n months from it. */
function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return d.toISOString().slice(0, 7)
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return debounced
}

export function CommandPalette() {
  const [open, setOpen] = useState(false)
  const [moving, setMoving] = useState(false)
  const [search, setSearch] = useState("")
  const navigate = useNavigate()
  const [theme, setTheme] = useTheme()
  const allAccounts = useQuery(queries.accounts()).data
  const accounts = openAccounts(allAccounts)
  const connections = useConnections()

  useEffect(
    () =>
      onOpenPalette((query) => {
        setSearch(query ?? "")
        setOpen(true)
      }),
    []
  )

  usePageShortcuts()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const term = useDebounced(search.trim(), 150)
  const matches = useQuery({
    ...queries.transactions({ search: term, limit: 8 }),
    enabled: open && term.length >= 2,
  })

  const thisMonth = today().slice(0, 7)
  const lastMonth = addMonths(thisMonth, -1)

  function go(fn: () => unknown) {
    setOpen(false)
    setSearch("")
    void fn()
  }
  const to = (path: string, params?: Record<string, unknown>) => () =>
    navigate({ to: path as "/", search: params as never })
  const command = (path: string, name: CommandName) => async () => {
    await navigate({ to: path as "/" })
    runCommand(name)
  }

  // A bank to renew would leave for the bank's site, and a connection with
  // a fix needs the person: Sync now runs only what can simply run again,
  // and isn't offered when nothing can.
  const runnable = runnableSyncs(connections)
  const sync = useRunConnections()

  // Only entries for the text as it stands: while it's still settling, or the
  // last search's rows stand in for the new one's, there are none to show.
  const showMatches =
    term.length >= 2 &&
    term === search.trim() &&
    !matches.isPlaceholderData &&
    (matches.data?.items.length ?? 0) > 0

  // Entries arrive after the pages and actions have matched; when they do,
  // the newest is what Enter opens, as it would be had they come first.
  const [selected, setSelected] = useState("")
  const firstEntry = showMatches ? matches.data!.items[0].id : null
  useEffect(() => {
    if (firstEntry !== null) setSelected(`${search} transaction ${firstEntry}`)
  }, [firstEntry, search])

  const shortcut = (keys: string) => (
    <CommandShortcut className="hidden font-sans tracking-normal md:inline">
      {keys}
    </CommandShortcut>
  )

  return (
    <>
      <CommandDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o)
          if (!o) setSearch("")
        }}
        title="Find or do"
        className={cn(
          "top-[12vh] sm:max-w-xl",
          // A phone: the whole screen, the field at the top above the keyboard.
          "max-sm:inset-0 max-sm:top-0 max-sm:left-0 max-sm:h-dvh max-sm:max-w-none max-sm:translate-x-0 max-sm:rounded-none! max-sm:ring-0"
        )}
        description="Find an entry, go to a page or start an action"
      >
        <Command
          value={selected}
          onValueChange={setSelected}
          className={cn(
            "rounded-none! p-0 max-sm:h-dvh",
            // The field: large and bare, on a hairline.
            "[&_[data-slot=command-input-wrapper]]:flex-1 [&_[data-slot=command-input-wrapper]]:p-0",
            "[&_[data-slot=input-group]]:h-13! [&_[data-slot=input-group]]:rounded-none! [&_[data-slot=input-group]]:border-0 [&_[data-slot=input-group]]:bg-transparent! [&_[data-slot=input-group]]:px-2",
            "[&_[data-slot=command-input]]:text-base",
            // Groups: kicker headings, 40px rows (44px on a phone).
            "**:[[cmdk-group-heading]]:text-[11px] **:[[cmdk-group-heading]]:font-semibold **:[[cmdk-group-heading]]:tracking-[0.07em] **:[[cmdk-group-heading]]:uppercase",
            "[&_[data-slot=command-item]]:min-h-11 sm:[&_[data-slot=command-item]]:min-h-9"
          )}
        >
          <div className="flex items-center border-b border-rule">
            <CommandInput
              placeholder="Find an entry, a page or an action"
              value={search}
              onValueChange={setSearch}
              className="flex-1"
            />
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-13 shrink-0 px-4 text-sm text-muted-foreground sm:hidden"
            >
              Cancel
            </button>
          </div>
          <CommandList className="max-h-[min(28rem,70vh)] p-1 max-sm:max-h-none max-sm:flex-1 [&_[data-slot=command-item]>svg:last-child]:hidden">
            <CommandEmpty>
              {term.length >= 2 && matches.isFetching
                ? "Searching…"
                : "Nothing matches"}
            </CommandEmpty>
            {showMatches && (
              <CommandGroup heading="Entries">
                {matches.data!.items.map((t) => (
                  <CommandItem
                    key={t.id}
                    // Always matches what was typed: the server already searched.
                    value={`${search} transaction ${t.id}`}
                    onSelect={() =>
                      go(to("/transactions", { search: term, open: t.id }))
                    }
                  >
                    <span className="w-14 shrink-0 text-[13px] text-muted-foreground tabular-nums">
                      {formatDate(t.date)}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {t.transferAccountName
                        ? `→ ${t.transferAccountName}`
                        : (t.payeeName ?? t.importedPayee ?? "No payee")}
                      {t.notes && (
                        <span className="text-muted-foreground">
                          {" "}
                          · {t.notes}
                        </span>
                      )}
                    </span>
                    <Money
                      cents={t.amount}
                      currency={
                        allAccounts?.find((a) => a.id === t.accountId)
                          ?.currency ?? "EUR"
                      }
                      signed
                      className="ml-auto"
                    />
                  </CommandItem>
                ))}
                <CommandItem
                  value={`${search} all matching entries`}
                  onSelect={() => go(to("/transactions", { search: term }))}
                  className="text-muted-foreground"
                >
                  All entries matching “{term}”
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup heading="Go to">
              <CommandItem onSelect={() => go(to("/"))} keywords={["overview"]}>
                Home
                {shortcut("G H")}
              </CommandItem>
              <CommandItem onSelect={() => go(to("/transactions"))}>
                Transactions
                {shortcut("G T")}
              </CommandItem>
              <CommandItem onSelect={() => go(to("/budget"))}>
                Budget
                {shortcut("G B")}
              </CommandItem>
              <CommandItem onSelect={() => go(to("/accounts"))}>
                Accounts
                {shortcut("G A")}
              </CommandItem>
              <CommandItem onSelect={() => go(to("/reports"))}>
                Reports
                {shortcut("G R")}
              </CommandItem>
              <CommandItem
                onSelect={() => go(to("/subscriptions"))}
                keywords={["renewals", "recurring"]}
              >
                Subscriptions
              </CommandItem>
              <CommandItem
                onSelect={() => go(to("/activity"))}
                keywords={["history", "log", "changes"]}
              >
                Activity
                {shortcut("G Y")}
              </CommandItem>
              <CommandItem onSelect={() => go(to("/settings"))}>
                Settings
                {shortcut("G S")}
              </CommandItem>
              {[thisMonth, lastMonth].map((m) => (
                <CommandItem key={m} onSelect={() => go(to(`/budget/${m}`))}>
                  Budget for {formatMonth(m)}
                </CommandItem>
              ))}
            </CommandGroup>
            {accounts.length > 0 && (
              <CommandGroup heading="Accounts">
                {accounts.map((a) => (
                  <CommandItem
                    key={a.id}
                    value={`account ${a.name} ${a.id}`}
                    onSelect={() => go(to(`/accounts/${a.id}`))}
                  >
                    <span className="min-w-0 flex-1 truncate">{a.name}</span>
                    <Money
                      cents={a.balance}
                      currency={a.currency}
                      className="text-[13px] text-muted-foreground"
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandGroup heading="Do">
              <CommandItem
                onSelect={() => go(command("/transactions", "new-transaction"))}
                keywords={["add", "entry", "expense"]}
              >
                New transaction
              </CommandItem>
              <CommandItem
                onSelect={() => go(command("/transactions", "import-csv"))}
                keywords={["file", "upload"]}
              >
                Import CSV
              </CommandItem>
              <CommandItem
                onSelect={() =>
                  go(command("/subscriptions", "add-subscription"))
                }
                keywords={["recurring", "renewal"]}
              >
                Add subscription
              </CommandItem>
              <CommandItem
                onSelect={() =>
                  go(() =>
                    navigate({ to: "/accounts", search: { add: "choose" } })
                  )
                }
              >
                Add account
              </CommandItem>
              <CommandItem
                onSelect={() => go(() => setMoving(true))}
                keywords={["money", "budget", "plan", "cover", "over"]}
              >
                Move budget
              </CommandItem>
              {runnable.length > 0 && (
                <CommandItem
                  onSelect={() => go(() => sync.mutate(runnable))}
                  keywords={["refresh", "bank"]}
                >
                  Sync now
                </CommandItem>
              )}
              <CommandItem
                onSelect={() =>
                  go(() =>
                    setTheme(
                      document.documentElement.classList.contains("dark")
                        ? "light"
                        : "dark"
                    )
                  )
                }
                keywords={["dark", "light", "mode", theme]}
              >
                Toggle theme
              </CommandItem>
            </CommandGroup>
          </CommandList>
          <div className="hidden items-center gap-4 border-t border-rule px-3 py-2 text-[11px] text-muted-foreground sm:flex">
            <span>↑↓ choose</span>
            <span>↵ open</span>
            <span>/ page search</span>
            <span>G then a letter to go</span>
            <span className="ml-auto">esc</span>
          </div>
        </Command>
      </CommandDialog>
      <MoveMoneyDialog open={moving} onOpenChange={setMoving} />
    </>
  )
}

import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ChevronDownIcon, SearchIcon, XIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { useCommand } from "@/lib/commands"
import { api, queries } from "@/lib/api"
import { formatDayTime, today } from "@/lib/format"
import { sourceName } from "@/components/source-label"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { dateLabel, datePresets, scopes } from "./search"
import { transactionQueries } from "./queries"
import type { ReactNode } from "react"
import type { DateRange } from "react-day-picker"
import type { ActivityEntry } from "@/shared/activity"
import type { TransactionSearch } from "./search"

/** What the list is narrowed to: each filter in use says what it holds and can be taken off. */
export function TransactionFilters({
  search,
  onChange,
  accountId,
}: {
  search: TransactionSearch
  onChange: (next: TransactionSearch) => void
  accountId?: number
}) {
  const set = (patch: Partial<TransactionSearch>) =>
    onChange({ ...search, ...patch })
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {search.scope && (
        <Chip onRemove={() => set({ scope: undefined })}>
          {scopes[search.scope]}
        </Chip>
      )}
      {search.uncategorized && (
        <Chip onRemove={() => set({ uncategorized: undefined })}>
          Uncategorised
        </Chip>
      )}
      {accountId === undefined && (
        <WithClear
          active={!!search.accountId || !!search.accountIds}
          label="Account"
          onClear={() => set({ accountId: undefined, accountIds: undefined })}
        >
          <AccountFilter
            value={search.accountId}
            multiple={search.accountIds}
            onChange={(id) => set({ accountId: id, accountIds: undefined })}
          />
        </WithClear>
      )}
      <WithClear
        active={!!(search.from || search.to)}
        label="Date"
        onClear={() => set({ from: undefined, to: undefined })}
      >
        <DateFilter
          from={search.from}
          to={search.to}
          onChange={(from, to) => set({ from, to })}
        />
      </WithClear>
      {!search.uncategorized && (
        <WithClear
          active={!!search.categoryIds}
          label="Category"
          onClear={() => set({ categoryIds: undefined })}
        >
          <CategoryFilter
            value={search.categoryIds ?? []}
            onChange={(ids) =>
              set({ categoryIds: ids.length ? ids : undefined })
            }
          />
        </WithClear>
      )}
      {search.payeeId && (
        <PayeeChip
          id={search.payeeId}
          onRemove={() => set({ payeeId: undefined })}
        />
      )}
      {search.change && (
        <ChangeChip
          id={search.change}
          onRemove={() => set({ change: undefined })}
        />
      )}
    </div>
  )
}

const CHIP =
  "inline-flex h-7 max-w-full min-w-0 items-center rounded-md bg-accent text-[12px] font-medium"

function WithClear({
  active,
  label,
  onClear,
  children,
}: {
  active: boolean
  label: string
  onClear: () => void
  children: ReactNode
}) {
  if (!active) return children
  return (
    <span
      className={cn(
        CHIP,
        "[&>button:first-of-type]:pr-0.5 [&>button:first-of-type]:text-foreground [&>button:first-of-type>svg]:hidden"
      )}
    >
      {children}
      <Remove label={`Clear ${label.toLowerCase()}`} onClick={onClear} />
    </span>
  )
}

function Remove({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      className="relative flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
      onClick={onClick}
    >
      <XIcon className="size-3" />
    </button>
  )
}

/** Mail's search row: types freely, the list follows 120 ms after the last key. */
export function SearchField({
  value,
  onChange,
  onEnter,
  beforeFocus,
}: {
  value: string
  onChange: (value: string) => void
  /** Enter or Down: on to the first result. */
  onEnter: () => void
  /** "/" was pressed: whatever covers the list steps aside. */
  beforeFocus?: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  useCommand("focus-search", () => {
    beforeFocus?.()
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.select()
    })
  })
  const [text, setText] = useState(value)
  const [sent, setSent] = useState(value)
  // A value from outside (Clear, back button) replaces what's typed.
  if (value !== sent) {
    setSent(value)
    setText(value)
  }
  useEffect(() => {
    if (text === sent) return
    const timer = setTimeout(() => {
      setSent(text)
      onChange(text)
    }, 120)
    return () => clearTimeout(timer)
  }, [text, sent, onChange])

  return (
    <div className="flex h-10 shrink-0 items-center gap-2 px-5">
      <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        ref={input}
        type="search"
        placeholder="Search payees, memos and amounts"
        aria-label="Search transactions"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault()
            setText("")
            e.currentTarget.blur()
          } else if (e.key === "Enter" || e.key === "ArrowDown") {
            e.preventDefault()
            e.currentTarget.blur()
            onEnter()
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground max-md:text-[16px] [&::-webkit-search-cancel-button]:hidden"
      />
      {text ? (
        <Remove label="Clear search" onClick={() => setText("")} />
      ) : (
        <Kbd className="max-md:hidden">/</Kbd>
      )}
    </div>
  )
}

export function FilterButton({
  label,
  shown,
  open,
  ...props
}: {
  label: string
  /** What's picked, or null for nothing (the label shows, muted). */
  shown: ReactNode | null
  open: boolean
} & React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-expanded={open}
      className="max-w-56 min-w-0 shrink gap-1 px-2"
      {...props}
    >
      <span className="truncate">{shown ?? label}</span>
      <ChevronDownIcon className="size-3! text-muted-foreground" />
    </Button>
  )
}

function AccountFilter({
  value,
  multiple,
  onChange,
}: {
  value: number | undefined
  multiple?: number[]
  onChange: (id: number | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  const accounts = useQuery(queries.accounts()).data ?? []
  const current = accounts.find((a) => a.id === value)
  const pick = (id: number | undefined) => {
    onChange(id)
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <FilterButton
          label="Account"
          shown={
            multiple
              ? `${multiple.length} accounts`
              : (current?.name ?? (value ? `Account ${value}` : null))
          }
          open={open}
        />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-0">
        <Command>
          <CommandInput placeholder="Search accounts" />
          <CommandList>
            <CommandEmpty>No account matches.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="All accounts"
                data-checked={value === undefined && !multiple}
                onSelect={() => pick(undefined)}
              >
                All accounts
              </CommandItem>
              {accounts
                .filter(
                  (a) => !a.closed || a.id === value || multiple?.includes(a.id)
                )
                .map((a) => (
                  <CommandItem
                    key={a.id}
                    value={`${a.name} ${a.id}`}
                    data-checked={a.id === value || multiple?.includes(a.id)}
                    onSelect={() => pick(a.id)}
                  >
                    <span className="truncate">{a.name}</span>
                  </CommandItem>
                ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function isoOf(date: Date): string {
  return today(date)
}

export function DateFilter({
  from,
  to,
  onChange,
}: {
  from?: string
  to?: string
  onChange: (from?: string, to?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState(false)
  const [range, setRange] = useState<DateRange | undefined>()
  const presets = datePresets()
  const label = dateLabel(from, to)
  const isPreset = presets.some((p) => p.from === from && p.to === to)

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          setCustom(!!(from || to) && !isPreset)
          setRange(
            from || to
              ? {
                  from: from ? new Date(`${from}T00:00:00`) : undefined,
                  to: to ? new Date(`${to}T00:00:00`) : undefined,
                }
              : undefined
          )
        }
      }}
    >
      <PopoverTrigger asChild>
        <FilterButton label="Date" shown={label} open={open} />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-1">
        {custom ? (
          <div className="flex flex-col">
            <Calendar
              mode="range"
              numberOfMonths={1}
              selected={range}
              onSelect={setRange}
              defaultMonth={range?.from}
              weekStartsOn={1}
            />
            <div className="flex items-center justify-end gap-2 border-t p-2">
              <Button variant="ghost" onClick={() => setCustom(false)}>
                Back
              </Button>
              <Button
                disabled={!range?.from}
                onClick={() => {
                  onChange(
                    isoOf(range!.from!),
                    isoOf(range!.to ?? range!.from!)
                  )
                  setOpen(false)
                }}
              >
                Apply
              </Button>
            </div>
          </div>
        ) : (
          <Command className="w-48">
            <CommandList>
              <CommandGroup>
                {presets.map((p) => (
                  <CommandItem
                    key={p.label}
                    value={p.label}
                    data-checked={
                      p.from === from && p.to === to && (!!from || !!to)
                    }
                    onSelect={() => {
                      onChange(p.from, p.to)
                      setOpen(false)
                    }}
                  >
                    {p.label}
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandSeparator />
              <CommandGroup>
                <CommandItem
                  value="Custom"
                  data-checked={!!(from || to) && !isPreset}
                  onSelect={() => setCustom(true)}
                >
                  Custom…
                </CommandItem>
              </CommandGroup>
            </CommandList>
          </Command>
        )}
      </PopoverContent>
    </Popover>
  )
}

function CategoryFilter({
  value,
  onChange,
}: {
  value: number[]
  onChange: (ids: number[]) => void
}) {
  const [open, setOpen] = useState(false)
  const groups = useQuery(queries.categories()).data ?? []
  const all = groups.flatMap((g) => g.categories)
  const names = value.map(
    (id) => all.find((c) => c.id === id)?.name ?? `Category ${id}`
  )
  const label =
    names.length === 0
      ? null
      : names.length === 1
        ? names[0]
        : `${names.length} categories`
  const toggle = (id: number) =>
    onChange(
      value.includes(id) ? value.filter((v) => v !== id) : [...value, id]
    )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <FilterButton label="Category" shown={label} open={open} />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput placeholder="Search categories" />
          <CommandList>
            <CommandEmpty>No category matches.</CommandEmpty>
            {groups.map((group) => {
              const visible = group.categories.filter(
                (c) => !c.hidden || value.includes(c.id)
              )
              if (!visible.length) return null
              return (
                <CommandGroup key={group.id} heading={group.name}>
                  {visible.map((c) => (
                    <CommandItem
                      key={c.id}
                      value={`${c.name} ${c.id}`}
                      keywords={[group.name]}
                      data-checked={value.includes(c.id)}
                      onSelect={() => toggle(c.id)}
                    >
                      <span className="truncate">{c.name}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )
            })}
          </CommandList>
          {value.length > 0 && (
            <div className="border-t p-1">
              <Button
                variant="ghost"
                className="w-full justify-center text-muted-foreground"
                onClick={() => onChange([])}
              >
                Clear categories
              </Button>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** "Changed by Claude Desktop · 12 Nov 09:30", from an Activity entry; removable. */
function ChangeChip({ id, onRemove }: { id: number; onRemove: () => void }) {
  const entry = useQuery({
    queryKey: ["activity", "entry", id],
    queryFn: () => api<ActivityEntry>(`/activity/${id}`),
    staleTime: Infinity,
  }).data
  return (
    <Chip onRemove={onRemove}>
      {entry
        ? `Changed by ${sourceName(entry.actor)} · ${formatDayTime(entry.at)}`
        : "Changed in one Activity entry"}
    </Chip>
  )
}

/** "Payee: Bol.com", from Settings › Payees; removable. */
function PayeeChip({ id, onRemove }: { id: number; onRemove: () => void }) {
  const name = useQuery(transactionQueries.lastForPayee(id)).data?.payeeName
  return <Chip onRemove={onRemove}>Payee: {name ?? `#${id}`}</Chip>
}

function Chip({
  children,
  onRemove,
}: {
  children: ReactNode
  onRemove: () => void
}) {
  return (
    <span className={cn(CHIP, "pl-2")}>
      <span className="truncate">{children}</span>
      <Remove label="Remove filter" onClick={onRemove} />
    </span>
  )
}

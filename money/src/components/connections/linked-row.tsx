// The rows Settings › Connections is made of: one per thing florin syncs (a
// bank, a brokerage account), saying what it feeds and, only when something
// is wrong or about to be, what and the one step that fixes it. Everything
// else a row can do sits in its ⋯ menu.
import { EllipsisIcon } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { formatDateTime, formatRelative } from "@/lib/format"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export type Tone = "ok" | "warning" | "negative"

export const toneText: Record<Tone, string> = {
  ok: "text-muted-foreground",
  warning: "text-warning",
  negative: "text-negative",
}

/**
 * One linked thing. `problem` is the exception (with `fix`, its button);
 * healthy rows only say what they feed and when they last synced.
 */
export function LinkedRow({
  title,
  detail,
  value,
  problem,
  fix,
  menu,
  label,
}: {
  title: ReactNode
  /** What it feeds and when it last synced, muted. */
  detail?: ReactNode
  /** An amount at the right (a brokerage account's value). */
  value?: ReactNode
  problem?: {
    text: string
    tone: Exclude<Tone, "ok">
    /** The step when it isn't a button here: what to do, and where. */
    next?: string
  } | null
  /** The one step that fixes `problem`. */
  fix?: ReactNode
  /** The ⋯ menu's items. */
  menu?: ReactNode
  /** What the ⋯ button is for, for screen readers: the row's name. */
  label: string
}) {
  // Phone: the ⋯ beside the title, the fix under the words. Wider: one line,
  // words · value · fix · ⋯.
  return (
    <div className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-start gap-y-2 border-b border-rule py-3 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-center">
      <div className="col-start-1 row-start-1 flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-sm font-medium">{title}</span>
          {value && (
            <span className="shrink-0 text-sm tabular-nums sm:hidden">
              {value}
            </span>
          )}
        </div>
        {detail && (
          <span className="truncate text-[13px] text-muted-foreground">
            {detail}
          </span>
        )}
        {problem && (
          <span
            role={problem.tone === "negative" ? "alert" : undefined}
            className={cn("text-[13px] text-pretty", toneText[problem.tone])}
          >
            {problem.text}
          </span>
        )}
        {problem?.next && (
          <span className="text-[13px] text-pretty">{problem.next}</span>
        )}
      </div>
      {value && (
        <span className="hidden text-sm tabular-nums sm:col-start-2 sm:row-start-1 sm:ml-4 sm:block">
          {value}
        </span>
      )}
      {fix && (
        <div className="col-span-2 row-start-2 flex justify-end sm:col-span-1 sm:col-start-3 sm:row-start-1 sm:ml-3">
          {fix}
        </div>
      )}
      {menu && (
        <div className="col-start-2 row-start-1 -mt-1 ml-3 sm:col-start-4 sm:mt-0 sm:ml-2">
          <RowMenu label={label}>{menu}</RowMenu>
        </div>
      )}
    </div>
  )
}

/** A ⋯ button opening a row's or a section's less frequent actions. */
export function RowMenu({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          aria-label={`More for ${label}`}
        >
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** "synced 2 hr ago", its exact time on hover; "not synced yet" before. */
export function Synced({
  at,
  verb = "synced",
}: {
  at: string | null
  verb?: string
}) {
  if (!at) return <>not {verb} yet</>
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="tabular-nums">
          {verb} {formatRelative(at)}
        </span>
      </TooltipTrigger>
      <TooltipContent>{formatDateTime(at)}</TooltipContent>
    </Tooltip>
  )
}

// What an open row is set in, whichever list it came from: the bar's actions,
// fields that read as text until pointed at, and the parts under them.
import { useState } from "react"
import { ChevronDownIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Kbd } from "@/components/ui/kbd"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { formatDate, formatDayHeading, today } from "@/lib/format"
import { cn } from "@/lib/utils"

/** A value that reads as text, with a quiet mark that it can be changed. */
export const QUIET =
  "-ml-2 h-8 w-fit max-w-full justify-start gap-1 border-transparent bg-transparent! px-2 text-[13px] font-normal text-foreground shadow-none hover:bg-accent! aria-expanded:bg-accent! max-md:h-10 [&>svg]:size-3.5! [&>svg]:opacity-60 [&>svg]:transition-opacity hover:[&>svg]:opacity-100 focus-visible:[&>svg]:opacity-100 aria-expanded:[&>svg]:opacity-100"

export function Action({
  label,
  keys,
  onClick,
  children,
}: {
  label: string
  keys?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="max-md:size-10"
          aria-label={label}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label} {keys && <Kbd>{keys}</Kbd>}
      </TooltipContent>
    </Tooltip>
  )
}

export function Line({
  label,
  htmlFor,
  children,
}: {
  label: string
  htmlFor: string
  children: ReactNode
}) {
  return (
    <div className="group/line flex min-h-8 max-md:min-h-10">
      <label
        htmlFor={htmlFor}
        className="w-24 shrink-0 py-1.5 text-[13px] leading-5 text-muted-foreground max-md:py-2.5"
      >
        {label}
      </label>
      <div className="flex min-w-0 flex-1 items-center">{children}</div>
    </div>
  )
}

export function DatePicker({
  id,
  value,
  min,
  onChange,
  className,
}: {
  id: string
  value: string
  min?: string
  onChange: (value: string) => void
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="ghost"
          aria-label={`Date: ${formatDate(value)}. Change`}
          className={cn(QUIET, "tabular-nums", className)}
        >
          {formatDayHeading(value)}
          <ChevronDownIcon className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-1">
        <Calendar
          mode="single"
          weekStartsOn={1}
          selected={new Date(`${value}T00:00:00`)}
          defaultMonth={new Date(`${value}T00:00:00`)}
          disabled={min ? { before: new Date(`${min}T00:00:00`) } : undefined}
          onSelect={(date) => {
            if (!date) return
            onChange(today(date))
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

export function Part({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section className="mt-6 border-t pt-4 text-[13px]">
      <h3 className="mb-2 text-[12px] font-medium text-muted-foreground">
        {title}
      </h3>
      {children}
    </section>
  )
}

/** Mail's word for what is still being written. */
export function DraftMark() {
  return (
    <span className="shrink-0 text-[12px] font-normal text-muted-foreground italic">
      Draft
    </span>
  )
}

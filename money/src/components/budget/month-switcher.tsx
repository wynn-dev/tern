import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  addMonths,
  currentMonth,
  formatMonth,
  formatMonthShort,
} from "@/lib/format"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

/** ‹ "November 2026" (a month grid) ›, plus "This month" when away from it. */
export function MonthSwitcher({ month }: { month: string }) {
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(Number(month.slice(0, 4)))
  const now = currentMonth()

  return (
    <div className="flex shrink-0 items-center gap-1">
      <div className="flex items-center">
        <Button
          variant="ghost"
          size="icon-lg"
          className="size-7 text-muted-foreground max-md:size-10 @max-[280px]/header:size-7"
          asChild
        >
          <Link
            to="/budget/$month"
            search={true}
            params={{ month: addMonths(month, -1) }}
            aria-label="Previous month"
          >
            <ChevronLeftIcon />
          </Link>
        </Button>
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next)
            if (next) setYear(Number(month.slice(0, 4)))
          }}
        >
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              className="h-7 px-1 text-[13px] font-medium text-foreground tabular-nums max-md:h-10"
            >
              <span className="@max-[360px]/header:hidden">
                {formatMonth(month)}
              </span>
              <span className="hidden @max-[360px]/header:inline">
                {formatMonthShort(month)}
                <span className="@max-[280px]/header:hidden">
                  {" "}
                  {month.slice(0, 4)}
                </span>
              </span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 gap-2 p-2">
            <div className="flex items-center justify-between">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Previous year"
                onClick={() => setYear(year - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <span className="text-sm font-medium tabular-nums">{year}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Next year"
                onClick={() => setYear(year + 1)}
              >
                <ChevronRightIcon />
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {Array.from({ length: 12 }, (_, i) => {
                const m = `${year}-${String(i + 1).padStart(2, "0")}`
                return (
                  <Button
                    key={m}
                    variant={m === month ? "default" : "ghost"}
                    size="sm"
                    className={cn(
                      "h-9",
                      m === now &&
                        m !== month &&
                        "font-semibold underline underline-offset-4"
                    )}
                    asChild
                  >
                    <Link
                      to="/budget/$month"
                      search={true}
                      params={{ month: m }}
                      onClick={() => setOpen(false)}
                    >
                      {formatMonthShort(m)}
                    </Link>
                  </Button>
                )
              })}
            </div>
            {month !== now && (
              <Button variant="ghost" size="sm" className="h-9" asChild>
                <Link
                  to="/budget/$month"
                  search={true}
                  params={{ month: now }}
                  onClick={() => setOpen(false)}
                >
                  This month
                </Link>
              </Button>
            )}
          </PopoverContent>
        </Popover>
        <Button
          variant="ghost"
          size="icon-lg"
          className="size-7 text-muted-foreground max-md:size-10 @max-[280px]/header:size-7"
          asChild
        >
          <Link
            to="/budget/$month"
            search={true}
            params={{ month: addMonths(month, 1) }}
            aria-label="Next month"
          >
            <ChevronRightIcon />
          </Link>
        </Button>
      </div>
      {month !== now && (
        <Button
          variant="ghost"
          size="sm"
          className="text-[13px] text-muted-foreground @max-[560px]/header:hidden"
          asChild
        >
          <Link to="/budget/$month" search={true} params={{ month: now }}>
            This month
          </Link>
        </Button>
      )}
    </div>
  )
}

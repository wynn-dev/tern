import { Link, useRouterState } from "@tanstack/react-router"
import { SearchIcon } from "lucide-react"
import type { ReactNode } from "react"
import { PhoneMenu } from "@/components/bottom-bar"
import { Button } from "@/components/ui/button"
import { openPalette } from "@/lib/commands"
import { embedded, hostBack, hostShell } from "@/lib/platform"
import { cn } from "@/lib/utils"

/**
 * The top of every page: the serif title (after its breadcrumb parent), a
 * quiet dateline under it, and the page's actions at the right. On a phone
 * also Search, which opens the palette full-screen, and on Home the ⋯ menu.
 * On desktop the masthead above carries navigation, Find and the ⋯ menu.
 * Inside Tern's shell Tern carries them (and on the iPhone, Back too).
 */
export function SiteHeader({
  title,
  dateline,
  parent,
  actions,
}: {
  title: ReactNode
  dateline?: ReactNode
  parent?: { label: string; to: string }
  actions?: ReactNode
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  return (
    <header className="flex shrink-0 items-end gap-3 pt-4 pb-3 md:pt-8 md:pb-4 shell:h-14 shell:items-center shell:py-0">
      {/* Inside Tern's shell, Mail's header: a 56px bar, the dateline beside the title as Mail's "10 unread". */}
      <div className="flex min-h-8 min-w-0 flex-1 flex-col justify-end gap-1 shell:min-h-0 shell:flex-row shell:justify-start shell:items-baseline shell:gap-2">
        {parent && !hostBack() && (
          <Link
            to={parent.to}
            className="w-fit text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            ‹ {parent.label}
          </Link>
        )}
        <h1 className="truncate text-headline shell:leading-[1.5]!">{title}</h1>
        {/* Beside the title in Tern's shell, words that don't fit step out of
            sight rather than cut the title short. */}
        {dateline && (
          <div
            className={cn(
              "truncate text-[13px] text-muted-foreground shell:text-[12px]",
              typeof dateline === "string" && "shell:fit-or-drop"
            )}
          >
            {dateline}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5 pb-0.5 shell:pb-0">
        {actions}
        {!embedded && (
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            onClick={() => openPalette()}
          >
            <SearchIcon />
            <span className="sr-only">Search</span>
          </Button>
        )}
        {pathname === "/" && !hostShell() && (
          <PhoneMenu className="md:hidden" />
        )}
      </div>
    </header>
  )
}

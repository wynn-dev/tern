import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Field, FieldLabel, FieldTitle } from "@/components/ui/field"
import { Section } from "@/components/page"

/**
 * A settings row: the title at the left, its control at the right, a
 * separator under it, or the control under the title where there's no room
 * for both. No description: a row that needs explaining has the wrong title.
 */
export function SettingsRow({
  title,
  htmlFor,
  children,
  className,
}: {
  title: ReactNode
  /** The control's id, so the title is its label. */
  htmlFor?: string
  children: ReactNode
  className?: string
}) {
  return (
    <Field
      orientation="horizontal"
      className={cn(
        "min-h-12 justify-between gap-4 border-b border-rule py-2 text-[13px] last:border-b-0 sm:gap-6 @max-xs:flex-col @max-xs:items-stretch @max-xs:gap-1.5 @max-xs:py-3",
        className
      )}
    >
      {htmlFor ? (
        <FieldLabel
          htmlFor={htmlFor}
          className="shrink-0 text-[13px] font-medium whitespace-nowrap"
        >
          {title}
        </FieldLabel>
      ) : (
        <FieldTitle className="min-w-0 shrink-0 text-[13px] whitespace-nowrap">
          {title}
        </FieldTitle>
      )}
      <div className="flex min-w-0 items-center justify-end gap-2 @max-xs:flex-wrap @max-xs:justify-start">
        {children}
      </div>
    </Field>
  )
}

/**
 * A group of rows under a heading ("Banks", "Assistants"): the page's
 * Section, so Settings reads like every other page. `id` keeps deep links.
 */
export function SettingsSection({
  id,
  title,
  aside,
  action,
  children,
}: {
  id?: string
  title?: string
  /** Muted words beside the title: where it comes from, how often. */
  aside?: ReactNode
  /** A button at the heading's right, e.g. [New token]. */
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <Section
      id={id}
      title={title}
      aside={aside}
      action={action}
      className="scroll-mt-20 gap-1"
    >
      <div className="flex flex-col">{children}</div>
    </Section>
  )
}

/** Muted text beside a control: a fixed value's reason, a disabled button's wait. */
export function Aside({ children }: { children: ReactNode }) {
  return (
    <span className="truncate text-[13px] text-muted-foreground">
      {children}
    </span>
  )
}

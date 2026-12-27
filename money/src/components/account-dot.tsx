import { cn } from "@/lib/utils"

/** The colours Tern gives accounts, in its order (src/server/db.ts). */
const COLORS = [
  "#6366f1",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#06b6d4",
  "#8b5cf6",
  "#ef4444",
  "#84cc16",
]

/** An account's colour, as Mail marks which mailbox a message is in. */
export function AccountDot({
  id,
  className,
}: {
  id: number
  className?: string
}) {
  return (
    <span
      aria-hidden
      className={cn("size-1.5 shrink-0 rounded-full", className)}
      style={{ background: COLORS[(id - 1) % COLORS.length] }}
    />
  )
}

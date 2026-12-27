import { createFileRoute } from "@tanstack/react-router"
import { ActivityPage } from "@/components/activity/activity-page"
import { ACTIVITY_KINDS } from "@/shared/activity"
import type { ActivitySearch } from "@/components/activity/queries"
import type { ActivityKind } from "@/shared/activity"

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export const Route = createFileRoute("/_app/activity")({
  validateSearch: (raw: Record<string, unknown>): ActivitySearch => ({
    source:
      typeof raw.source === "string" && raw.source ? raw.source : undefined,
    kind: ACTIVITY_KINDS.includes(raw.kind as ActivityKind)
      ? (raw.kind as ActivityKind)
      : undefined,
    from:
      typeof raw.from === "string" && ISO_DATE.test(raw.from)
        ? raw.from
        : undefined,
    to:
      typeof raw.to === "string" && ISO_DATE.test(raw.to) ? raw.to : undefined,
    entry:
      Number.isSafeInteger(Number(raw.entry)) && Number(raw.entry) > 0
        ? Number(raw.entry)
        : undefined,
  }),
  component: Activity,
})

function Activity() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <ActivityPage
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  )
}

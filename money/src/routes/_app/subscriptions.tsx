import { createFileRoute } from "@tanstack/react-router"
import { SubscriptionsPage } from "@/components/subscriptions/subscriptions-page"
import type { Open } from "@/components/subscriptions/subscriptions-page"
import { queries } from "@/lib/api"

/** ?s=<id> opens one subscription beside the page; ?s=new opens Add. */
export const Route = createFileRoute("/_app/subscriptions")({
  validateSearch: (raw: Record<string, unknown>): { s?: number | "new" } => ({
    s:
      raw.s === "new"
        ? "new"
        : Number.isSafeInteger(Number(raw.s)) && Number(raw.s) > 0
          ? Number(raw.s)
          : undefined,
  }),
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(queries.subscriptions())
  },
  component: Subscriptions,
})

function Subscriptions() {
  const { s } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <SubscriptionsPage
      open={s}
      onOpenChange={(open: Open) =>
        void navigate({ search: { s: open }, replace: true })
      }
    />
  )
}

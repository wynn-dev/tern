import { createFileRoute, notFound } from "@tanstack/react-router"
import { queries } from "@/lib/api"
import { budgetSearch } from "@/components/budget/planning"
import { BudgetPage } from "@/components/budget/budget-page"

export const Route = createFileRoute("/_app/budget/$month")({
  validateSearch: budgetSearch,
  beforeLoad: ({ params }) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(params.month)) throw notFound()
  },
  loader: ({ context: { queryClient }, params, cause }) => {
    const month = queryClient
      .ensureQueryData(queries.budget(params.month))
      .then(
        () => undefined,
        () => undefined
      )
    // From month to month the last one stays until the next is there.
    return cause === "stay" ? month : undefined
  },
  component: Budget,
})

function Budget() {
  const { month } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <BudgetPage
      key={month}
      month={month}
      search={search}
      onSearch={(next) =>
        void navigate({ search: next, replace: true, resetScroll: false })
      }
    />
  )
}

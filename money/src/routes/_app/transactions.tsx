import { useState } from "react"
import { createFileRoute } from "@tanstack/react-router"
import { queries } from "@/lib/api"
import { canManage } from "@/lib/platform"
import { ImportCsvDialog } from "@/components/transactions/import-csv-dialog"
import { Register } from "@/components/transactions/register"
import { validateTransactionSearch } from "@/components/transactions/search"

export const Route = createFileRoute("/_app/transactions")({
  validateSearch: validateTransactionSearch,
  // In the browser only: the API's fetches are relative to the page.
  loader: ({ context: { queryClient } }) =>
    typeof window !== "undefined" &&
    Promise.all([
      queryClient.ensureQueryData(queries.accounts()),
      queryClient.ensureQueryData(queries.settings()),
      queryClient.ensureQueryData(queries.categories()),
    ]),
  component: Transactions,
})

function Transactions() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const [importing, setImporting] = useState(false)
  return (
    <>
      <Register
        title="Transactions"
        search={search}
        onSearch={(next, push) =>
          void navigate({ search: next, replace: !push, resetScroll: false })
        }
        onImport={canManage() ? () => setImporting(true) : undefined}
      />
      {canManage() && (
        <ImportCsvDialog
          open={importing}
          onOpenChange={setImporting}
          accountId={search.accountId}
        />
      )}
    </>
  )
}

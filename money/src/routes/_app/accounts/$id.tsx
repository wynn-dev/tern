import { createFileRoute, notFound } from "@tanstack/react-router"
import { queries } from "@/lib/api"
import { AccountPage } from "@/components/accounts/account-page"
import { validateAccountSearch } from "@/components/accounts/search"
import { accountQueries } from "@/components/accounts/queries"

function accountId(param: string): number {
  const n = Number(param)
  if (!Number.isSafeInteger(n) || n <= 0) throw notFound()
  return n
}

export const Route = createFileRoute("/_app/accounts/$id")({
  validateSearch: validateAccountSearch,
  loader: ({ context: { queryClient }, params }) => {
    const account = accountQueries.account(accountId(params.id))
    // The accounts list has it already: open at once and ask again beside that.
    const known = queryClient
      .getQueryData(queries.accounts().queryKey)
      ?.some((a) => a.id === Number(params.id))
    if (known) return void queryClient.prefetchQuery(account)
    return queryClient.ensureQueryData(account).then(
      () => undefined,
      () => undefined
    )
  },
  component: Account,
})

function Account() {
  const id = accountId(Route.useParams().id)
  return <AccountPage key={id} id={id} />
}

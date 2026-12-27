import { createFileRoute } from "@tanstack/react-router"
import type { AddStep } from "@/components/accounts/add-account"
import type { Grouping } from "@/components/accounts/accounts-list"
import { queries } from "@/lib/api"
import { AccountsList } from "@/components/accounts/accounts-list"

const STEPS: AddStep[] = [
  "choose",
  "bank",
  "ibkr",
  "manual",
  "snaptrade",
  "schwab",
]

export const Route = createFileRoute("/_app/accounts/")({
  validateSearch: (
    s: Record<string, unknown>
  ): { add?: AddStep; accountGroup?: Grouping } => ({
    add: STEPS.includes(s.add as AddStep) ? (s.add as AddStep) : undefined,
    accountGroup:
      s.accountGroup === "currency" || s.accountGroup === "budget"
        ? s.accountGroup
        : undefined,
  }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(queries.accounts()),
      context.queryClient.ensureQueryData(queries.settings()),
    ]).catch(() => undefined),
  component: Accounts,
})

function Accounts() {
  const { add, accountGroup } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AccountsList
      group={accountGroup ?? "type"}
      onGroupChange={(next) =>
        void navigate({
          search: { accountGroup: next === "type" ? undefined : next },
          replace: true,
        })
      }
      add={add ?? null}
      onAddChange={(step) =>
        void navigate({
          search: { accountGroup, add: step ?? undefined },
          replace: true,
        })
      }
    />
  )
}

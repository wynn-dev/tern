import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { MoreHorizontalIcon } from "lucide-react"
import { BudgetTable, NewGroupRow } from "./budget-table"
import { MonthSwitcher } from "./month-switcher"
import { GoalDialog, MonthSummary, Shortfalls } from "./month-parts"
import { BudgetMoves, MoveBudget } from "./move-money-dialog"
import type { BudgetSearch } from "./planning"
import { queries } from "@/lib/api"
import { formatMonth } from "@/lib/format"
import { useIsMobile } from "@/hooks/use-mobile"
import { useAfterClose } from "@/hooks/use-after-close"
import { Page } from "@/components/page"
import { EmptyState, QueryState, SkeletonRows } from "@/components/states"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export function BudgetPage({
  month,
  search,
  onSearch,
}: {
  month: string
  search: BudgetSearch
  onSearch: (next: BudgetSearch) => void
}) {
  const mobile = useIsMobile()
  const stepper = <MonthSwitcher month={month} />
  const settings = useQuery(queries.settings())
  const budget = useQuery(queries.budget(month))
  const [addingGroup, setAddingGroup] = useState(false)
  const [editingGoal, setEditingGoal] = useState(false)
  const after = useAfterClose()
  const first = budget.data?.firstMonth
  const before = first && month < first
  const actions = (
    <>
      {budget.data && !before && (
        <MoveBudget>
          <Button size="sm">Move budget</Button>
        </MoveBudget>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Budget options">
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-56"
          onCloseAutoFocus={after.onCloseAutoFocus}
        >
          <DropdownMenuItem
            onSelect={after.later(() => {
              if (search.over) onSearch({ ...search, over: undefined })
              setAddingGroup(true)
            })}
          >
            Add group
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={after.later(() => setEditingGoal(true))}>
            {budget.data?.goal ? "Edit monthly goal" : "Set a monthly goal"}
          </DropdownMenuItem>
          <DropdownMenuCheckboxItem
            checked={!!search.hidden}
            onCheckedChange={(hidden) =>
              onSearch({ ...search, hidden: hidden || undefined })
            }
          >
            Show hidden categories
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
  const loading = <SkeletonRows rows={12} />
  return (
    <BudgetMoves month={month}>
      <Page title="Budget" dateline={!mobile && stepper} actions={actions}>
        <div className="@container w-full min-w-0">
          {/* The phone header leaves too little room next to search and actions. */}
          {mobile && stepper}
          <QueryState
            query={settings}
            skeleton={loading}
            error="Couldn't load your currency."
          >
            {({ currency }) => (
              <QueryState
                query={budget}
                skeleton={loading}
                error={`Couldn't load ${formatMonth(month)}'s budget.`}
              >
                {(data) => (
                  <>
                    <GoalDialog
                      open={editingGoal}
                      onOpenChange={setEditingGoal}
                      goal={data.goal}
                      currency={currency}
                    />
                    {before ? (
                      <EmptyState
                        title={`Nothing to plan before ${formatMonth(first)}`}
                      >
                        <Button variant="outline" asChild>
                          <Link to="/budget/$month" params={{ month: first }}>
                            Go to {formatMonth(first)}
                          </Link>
                        </Button>
                      </EmptyState>
                    ) : (
                      <>
                        <MonthSummary
                          month={data}
                          currency={currency}
                          onGoal={() => setEditingGoal(true)}
                        />
                        <Shortfalls
                          month={data}
                          currency={currency}
                          over={!!search.over}
                          onToggle={(categoryId) =>
                            onSearch({
                              ...search,
                              categoryId,
                              over: !search.over || undefined,
                            })
                          }
                        />
                      </>
                    )}
                    {addingGroup && (
                      <NewGroupRow
                        onDone={() => setAddingGroup(false)}
                        hiddenUntil={before ? first : undefined}
                      />
                    )}
                    {!before &&
                      (data.groups.length ? (
                        <BudgetTable
                          mobile={mobile}
                          month={data}
                          currency={currency}
                          search={search}
                          onSelect={(categoryId) =>
                            onSearch({ ...search, categoryId })
                          }
                        />
                      ) : (
                        <EmptyState title="No categories yet">
                          <Button onClick={() => setAddingGroup(true)}>
                            Add group
                          </Button>
                        </EmptyState>
                      ))}
                  </>
                )}
              </QueryState>
            )}
          </QueryState>
        </div>
      </Page>
    </BudgetMoves>
  )
}

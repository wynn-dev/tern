import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { MoreHorizontalIcon } from "lucide-react"
import { BudgetTable, NewGroupRow } from "./budget-table"
import { CategoryPane } from "./category"
import { MonthOverview } from "./month-overview"
import { MonthSwitcher } from "./month-switcher"
import { MoveContext, MoveMoney } from "./move-money"
import type { BudgetCategory } from "@/shared/types"
import type { BudgetSearch } from "./planning"
import { queries } from "@/lib/api"
import { formatMonth } from "@/lib/format"
import { useAfterClose } from "@/hooks/use-after-close"
import {
  ListHeader,
  OpenName,
  Pane,
  Split,
  useRowKeys,
} from "@/components/split"
import {
  EmptyState,
  SectionError,
  SkeletonFigure,
  SkeletonRows,
} from "@/components/states"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/**
 * A month's plan: every category with what it was given and what is left,
 * beside what the month comes to, the category that is open, or a move
 * between two of them. The table stays in reach the whole time.
 */
export function BudgetPage({
  month,
  search,
  onSearch,
}: {
  month: string
  search: BudgetSearch
  onSearch: (next: BudgetSearch) => void
}) {
  const settings = useQuery(queries.settings())
  const budget = useQuery(queries.budget(month))
  const [addingGroup, setAddingGroup] = useState(false)
  const [editingGoal, setEditingGoal] = useState(false)
  const [moving, setMoving] = useState<{ category?: BudgetCategory }>()
  const mover = useRef<HTMLElement>(undefined)
  const after = useAfterClose()

  const currency = settings.data?.currency
  const data = currency ? budget.data : undefined
  const first = budget.data?.firstMonth
  const before = !!first && month < first
  const group = data?.groups.find((g) =>
    g.categories.some((c) => c.id === search.categoryId)
  )
  const category = group?.categories.find((c) => c.id === search.categoryId)

  const select = (categoryId?: number) => {
    setMoving(undefined)
    onSearch({ ...search, categoryId })
  }
  const stopMoving = () => {
    setMoving(undefined)
    // Covering the last shortfall can take the button that opened it away.
    requestAnimationFrame(() => mover.current?.focus({ preventScroll: true }))
  }
  useRowKeys(
    moving ? stopMoving : category ? () => select(undefined) : undefined
  )
  // The open category stays in sight as the months go by.
  const selected = category?.id
  const ready = !!data
  useEffect(() => {
    if (!ready || !selected) return
    const frame = requestAnimationFrame(() =>
      document
        .querySelector("[data-row][aria-current]")
        ?.scrollIntoView({ block: "nearest" })
    )
    return () => cancelAnimationFrame(frame)
  }, [ready, selected])

  const editGoal = () => {
    if (category || moving) select(undefined)
    setEditingGoal(true)
  }
  const header = {
    title: "Budget",
    beside: <MonthSwitcher month={month} />,
    actions: (
      <>
        {data && !before && (
          <Button
            size="sm"
            variant="outline"
            className="@max-[440px]/header:hidden"
            onClick={(e) => {
              mover.current = e.currentTarget
              setMoving({})
            }}
          >
            Move budget
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="max-md:size-10"
              aria-label="Budget options"
            >
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-56"
            onCloseAutoFocus={after.onCloseAutoFocus}
          >
            {data && !before && (
              <DropdownMenuItem onSelect={after.later(() => setMoving({}))}>
                Move budget
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={after.later(() => {
                if (search.over) onSearch({ ...search, over: undefined })
                setAddingGroup(true)
              })}
            >
              Add group
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={after.later(editGoal)}>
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
    ),
  }
  const newGroup = addingGroup && (
    <NewGroupRow
      onDone={() => setAddingGroup(false)}
      hiddenUntil={before ? first : undefined}
    />
  )
  const failed = [settings, budget].find((q) => q.isError && !q.data)

  if (data && (before || (!data.groups.length && data.firstMonth === null)))
    return (
      <div className="flex min-w-0 flex-1 flex-col">
        <ListHeader {...header} />
        {newGroup}
        {before ? (
          <EmptyState title={`Nothing to plan before ${formatMonth(first)}`}>
            <Button variant="outline" asChild>
              <Link to="/budget/$month" params={{ month: first }}>
                Go to {formatMonth(first)}
              </Link>
            </Button>
          </EmptyState>
        ) : (
          <EmptyState title="No categories yet">
            <Button onClick={() => setAddingGroup(true)}>Add group</Button>
          </EmptyState>
        )}
      </div>
    )

  const list =
    data && currency ? (
      <>
        {newGroup}
        {data.groups.length ? (
          <BudgetTable
            month={data}
            currency={currency}
            search={search}
            onSelect={select}
            onAll={() => onSearch({ ...search, over: undefined })}
          />
        ) : (
          <EmptyState title="No categories yet">
            <Button onClick={() => setAddingGroup(true)}>Add group</Button>
          </EmptyState>
        )}
      </>
    ) : failed ? (
      <SectionError
        message={`Couldn’t load ${formatMonth(month)}’s budget.`}
        onRetry={() => void failed.refetch()}
        retrying={failed.isFetching}
      />
    ) : (
      <SkeletonRows rows={12} className="pt-8 pr-5 pl-8" />
    )

  const overview = (stacked: boolean) =>
    data && currency ? (
      <MonthOverview
        month={data}
        currency={currency}
        over={!!search.over}
        onOver={(over) => onSearch({ ...search, over: over || undefined })}
        editingGoal={editingGoal}
        onEditGoal={setEditingGoal}
        stacked={stacked}
      />
    ) : (
      !failed && <SkeletonFigure className="pt-5" />
    )
  const opened =
    data &&
    currency &&
    (moving ? (
      <Pane label="Move budget" onClose={stopMoving}>
        <OpenName className="text-[22px] leading-tight font-semibold tracking-[-0.02em]">
          Move budget
        </OpenName>
        <p className="mt-1 mb-6 text-[13px] text-muted-foreground">
          In {formatMonth(month)}. Only the plan changes, no money moves between
          accounts.
        </p>
        <MoveMoney
          key={moving.category?.id}
          month={data}
          category={moving.category}
          currency={currency}
          onDone={stopMoving}
        />
      </Pane>
    ) : (
      group &&
      category && (
        <CategoryPane
          key={category.id}
          month={data}
          group={group}
          category={category}
          currency={currency}
          onClose={() => select(undefined)}
        />
      )
    ))

  return (
    <MoveContext.Provider
      value={(button, category) => {
        mover.current = button
        setMoving({ category })
      }}
    >
      <Split
        {...header}
        table
        list={list}
        pane={
          opened || (
            <Pane
              label="The month"
              bar={<h2 className="text-headline">{formatMonth(month)}</h2>}
            >
              {overview(false)}
            </Pane>
          )
        }
        covered={!!opened}
        stack={
          opened ? undefined : (
            <>
              <Pane label="The month" stacked>
                {overview(true)}
              </Pane>
              {list}
            </>
          )
        }
      />
    </MoveContext.Provider>
  )
}

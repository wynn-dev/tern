import { Fragment, useState } from "react"
import { ChevronDownIcon, PlusIcon } from "lucide-react"
import { AssignedCell, InlineInput, SpentLink } from "./cells"
import {
  CategoryMenu,
  GroupMenu,
  useCategoryActions,
  useDelete,
} from "./manage"
import { CategoryInspector } from "./inspector"
import { MoveBudget } from "./move-money-dialog"
import { Link } from "@tanstack/react-router"
import { Money } from "@/components/money"
import { carry, entries } from "./planning"
import type { BudgetSearch } from "./planning"
import type { BudgetCategory, BudgetMonth } from "@/shared/types"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { formatMoney, formatMonth, formatPercent } from "@/lib/format"
import { Button } from "@/components/ui/button"

// One layout: small windows and phones retain both actions. Tapping the
// name shows the equation and comparison in place or in a phone drawer.
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_23%_25%] @lg:grid-cols-[minmax(0,1fr)_18%_18%_18%] @2xl:grid-cols-[minmax(0,1fr)_14%_14%_14%_15%] @4xl:grid-cols-[minmax(0,1fr)_12%_12%_12%_16%_13%] items-center gap-x-2 @2xl:gap-x-4"

export function BudgetTable({
  mobile,
  month,
  currency,
  search,
  onSelect,
}: {
  mobile: boolean
  month: BudgetMonth
  currency: string
  search: BudgetSearch
  onSelect: (id?: number) => void
}) {
  const { categoryId: selectedId, over, hidden } = search
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set())
  const [renaming, setRenaming] = useState<string | null>(null)
  const [addingTo, setAddingTo] = useState<number | null>(null)
  const actions = useCategoryActions()
  const del = useDelete()

  const toggle = (id: number) => {
    const next = new Set(collapsed)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setCollapsed(next)
  }

  return (
    <div
      role="table"
      aria-label="Budget"
      className="text-[13px] wrap-anywhere tabular-nums @lg:text-sm"
    >
      <div
        role="row"
        className={cn(
          COLUMNS,
          "sticky top-0 z-10 min-h-10 border-y border-rule bg-background text-right text-kicker"
        )}
      >
        <span role="columnheader" className="text-left">
          {over ? "Shortfalls" : "Category"} · {currency}
        </span>
        <span role="columnheader" className="hidden @2xl:block">
          Carried in
        </span>
        <span role="columnheader">Planned</span>
        <span role="columnheader" className="hidden @lg:block">
          Net used
        </span>
        <span role="columnheader" className="hidden text-center @4xl:block">
          Share used
        </span>
        <span role="columnheader">Left</span>
      </div>
      {month.groups.map((group) => {
        const open = over || !collapsed.has(group.id)
        const categories = group.categories.filter((c) =>
          over ? c.available < 0 : hidden || !c.hidden || c.id === selectedId
        )
        if (over && !categories.length) return null
        const addCategory = () => {
          setAddingTo(group.id)
          if (!open) toggle(group.id)
        }
        return (
          <div key={group.id} role="rowgroup" className="not-first:pt-3">
            <div
              role="row"
              className={cn(
                COLUMNS,
                "group/row min-h-12 border-b border-rule @lg:min-h-10"
              )}
            >
              <span
                role="rowheader"
                className={cn(
                  "flex min-w-0 items-center font-semibold",
                  over ? "col-span-full" : "@max-lg:col-span-2"
                )}
              >
                <button
                  type="button"
                  disabled={over}
                  onClick={() => toggle(group.id)}
                  aria-expanded={open}
                  aria-label={`${open ? "Collapse" : "Expand"} ${group.name}`}
                  className="-ml-1 flex h-10 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:hidden @lg:h-9"
                >
                  <ChevronDownIcon
                    className={cn(
                      "size-4 transition-transform",
                      !open && "-rotate-90"
                    )}
                  />
                </button>
                {renaming === `g${group.id}` ? (
                  <InlineInput
                    aria-label="Group name"
                    initial={group.name}
                    className="ml-1 max-w-64 font-semibold"
                    onSave={(name) => {
                      setRenaming(null)
                      if (name.trim() && name.trim() !== group.name)
                        actions.renameGroup.mutate({
                          id: group.id,
                          name: name.trim(),
                        })
                    }}
                    onCancel={() => setRenaming(null)}
                  />
                ) : (
                  <span className="ml-1 min-w-0 wrap-anywhere @max-lg:mr-auto">
                    {group.name}
                  </span>
                )}
                {!over && (
                  <>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Add a category to ${group.name}`}
                      onClick={addCategory}
                      className="ml-1 hidden size-8 text-muted-foreground opacity-0 group-[:hover]/row:opacity-100 focus-visible:opacity-100 @lg:inline-flex pointer-coarse:hidden"
                    >
                      <PlusIcon />
                    </Button>
                    <GroupMenu
                      group={group}
                      onAdd={addCategory}
                      onRename={() => setRenaming(`g${group.id}`)}
                      onDelete={() => void del.start({ kind: "group", group })}
                    />
                  </>
                )}
              </span>
              {!over && (
                <>
                  <GroupFigure
                    className="hidden @2xl:block"
                    value={carry(group)}
                    currency={currency}
                  />
                  <GroupFigure
                    className="hidden @lg:block"
                    value={group.budgeted}
                    currency={currency}
                  />
                  <span role="cell" className="hidden text-right @lg:block">
                    {group.categories.length ? (
                      <Link
                        className="drill"
                        to="/transactions"
                        search={entries(
                          month.month,
                          group.categories.map((c) => c.id)
                        )}
                        aria-label={`${group.name} entries: ${formatMoney(0 - group.activity, currency)} net used`}
                      >
                        <Money
                          cents={0 - group.activity}
                          currency={currency}
                          symbol={false}
                          className="whitespace-normal"
                        />
                      </Link>
                    ) : (
                      <Money cents={0} currency={currency} symbol={false} />
                    )}
                  </span>
                  <span role="cell" className="hidden @4xl:block" />
                  <GroupFigure
                    className={cn(group.available < 0 && "text-negative")}
                    value={group.available}
                    currency={currency}
                  />
                </>
              )}
            </div>
            {open &&
              categories.map((category) => {
                const selected = category.id === selectedId
                const props = { month, category, currency }
                const rename =
                  renaming === `c${category.id}` ? (
                    <InlineInput
                      aria-label="Category name"
                      initial={category.name}
                      className="max-w-64"
                      onSave={(name) => {
                        setRenaming(null)
                        if (name.trim() && name.trim() !== category.name)
                          actions.rename.mutate({
                            id: category.id,
                            name: name.trim(),
                          })
                      }}
                      onCancel={() => setRenaming(null)}
                    />
                  ) : null
                const menu = (
                  <CategoryMenu
                    category={category}
                    groups={month.groups}
                    groupId={group.id}
                    goalSet={!!month.goal}
                    onRename={() => setRenaming(`c${category.id}`)}
                    onDelete={() => {
                      if (mobile) onSelect()
                      void del.start({
                        kind: "category",
                        category,
                        groupId: group.id,
                      })
                    }}
                  />
                )
                return (
                  <Fragment key={category.id}>
                    <div
                      role="row"
                      aria-selected={selected}
                      className={cn(
                        COLUMNS,
                        "group/row min-h-12 border-b border-rule hover:bg-accent/60 @lg:min-h-10",
                        selected && "bg-selected",
                        category.hidden && "text-muted-foreground"
                      )}
                    >
                      <span
                        role="rowheader"
                        className="flex min-w-0 items-center @lg:pl-6"
                      >
                        {!mobile && rename ? (
                          rename
                        ) : (
                          <button
                            type="button"
                            className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-2 py-1 text-left @lg:min-h-9"
                            aria-expanded={selected}
                            aria-haspopup={mobile ? "dialog" : undefined}
                            onClick={() =>
                              onSelect(selected ? undefined : category.id)
                            }
                          >
                            <span className="min-w-0 wrap-anywhere">
                              {category.name}
                            </span>
                            {category.hidden && (
                              <span className="text-xs text-muted-foreground">
                                Hidden
                              </span>
                            )}
                            {month.goal && category.outsideGoal && (
                              <span className="text-xs text-muted-foreground">
                                Outside goal
                              </span>
                            )}
                          </button>
                        )}
                        {!mobile && menu}
                      </span>
                      <GroupFigure
                        className="hidden text-muted-foreground @2xl:block"
                        value={carry(category)}
                        currency={currency}
                      />
                      <span role="cell" className="flex min-w-0 justify-end">
                        <AssignedCell {...props} />
                      </span>
                      <span role="cell" className="hidden text-right @lg:block">
                        <SpentLink {...props} />
                      </span>
                      <span role="cell" className="hidden px-2 @4xl:block">
                        <Usage category={category} />
                      </span>
                      <span role="cell" className="flex min-w-0 justify-end">
                        <MoveBudget category={category}>
                          <button
                            type="button"
                            className={cn(
                              "relative min-h-11 w-full rounded-sm text-right font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring @lg:min-h-9",
                              category.available < 0 && "text-negative",
                              category.available === 0 &&
                                "text-muted-foreground"
                            )}
                            aria-label={`${category.available < 0 ? "Cover shortfall" : "Move budget"} · ${category.name}: ${formatMoney(category.available, currency)} left`}
                          >
                            <Money
                              cents={category.available}
                              currency={currency}
                              symbol={false}
                              className="whitespace-normal"
                            />
                            <span className="absolute inset-x-0 bottom-1 block @4xl:hidden">
                              <Usage category={category} />
                            </span>
                          </button>
                        </MoveBudget>
                      </span>
                    </div>
                    {selected && (
                      <div role="row">
                        <div role="cell">
                          <CategoryInspector
                            {...props}
                            drawer={
                              mobile
                                ? {
                                    menu,
                                    rename,
                                    close: () => {
                                      setRenaming(null)
                                      onSelect()
                                    },
                                  }
                                : undefined
                            }
                          />
                        </div>
                      </div>
                    )}
                  </Fragment>
                )
              })}
            {addingTo === group.id && (
              <NewRow
                label="New category"
                onSave={(name) => {
                  actions.create.mutate({ groupId: group.id, name })
                  setAddingTo(null)
                }}
                onCancel={() => setAddingTo(null)}
                indent
              />
            )}
          </div>
        )
      })}

      {del.dialog}
    </div>
  )
}

function Usage({ category }: { category: BudgetCategory }) {
  const funded = category.available - category.activity
  const share =
    category.available < 0
      ? 1
      : funded > 0
        ? Math.max(0, -category.activity / funded)
        : 0
  if (!funded && !category.activity) return null
  const explanation =
    category.available < 0
      ? "Over plan"
      : `${formatPercent(share)} of plan and carryover used`
  return (
    <span
      className="block h-0.5 bg-rule @4xl:h-[3px]"
      title={explanation}
      aria-label={explanation}
    >
      <span
        className={cn(
          "block h-full",
          category.available < 0 ? "bg-negative" : "bg-chart-ink"
        )}
        style={{ width: `${share * 100}%` }}
      />
    </span>
  )
}

function GroupFigure({
  value,
  currency,
  className,
}: {
  value: number
  currency: string
  className?: string
}) {
  return (
    <span role="cell" className={cn("text-right tabular-nums", className)}>
      <Money
        cents={value}
        currency={currency}
        symbol={false}
        className="whitespace-normal"
      />
    </span>
  )
}

function NewRow({
  label,
  onSave,
  onCancel,
  indent = false,
}: {
  label: string
  onSave: (name: string) => void
  onCancel: () => void
  indent?: boolean
}) {
  return (
    <div role="row" className="flex h-12 items-center border-b">
      <span role="cell" className={cn("w-full", indent ? "pl-4" : "pl-0")}>
        <InlineInput
          aria-label={label}
          placeholder={label}
          initial=""
          className="max-w-64"
          onSave={(name) => {
            if (!name.trim()) {
              onCancel()
              return
            }
            onSave(name.trim())
          }}
          onCancel={onCancel}
        />
      </span>
    </div>
  )
}

/**
 * The name field for a new group, at the end of the budget. It stands on its
 * own (not inside the table) so Add group works on a phone, with no
 * categories yet, and before the first month.
 */
export function NewGroupRow({
  onDone,
  hiddenUntil,
}: {
  onDone: () => void
  /**
   * The month the table starts at when this one shows none (a month before
   * the first transaction): the new group can't appear here, so say where.
   */
  hiddenUntil?: string | null
}) {
  const { createGroup } = useCategoryActions()
  return (
    <div className="flex h-10 items-center border-b px-2">
      <InlineInput
        aria-label="New group"
        placeholder="New group"
        initial=""
        className="max-w-64"
        onSave={(name) => {
          const clean = name.trim()
          if (clean)
            createGroup.mutate(
              { name: clean },
              {
                onSuccess: () => {
                  if (hiddenUntil !== undefined)
                    toast(`Added the group ${clean}`, {
                      description: hiddenUntil
                        ? `It shows in the budget from ${formatMonth(hiddenUntil)}.`
                        : "It shows in the budget once the first transaction is in.",
                    })
                },
              }
            )
          onDone()
        }}
        onCancel={onDone}
      />
    </div>
  )
}

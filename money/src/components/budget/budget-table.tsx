import { useState } from "react"
import { ChevronDownIcon, PlusIcon } from "lucide-react"
import { AssignedCell, InlineInput, SpentLink } from "./cells"
import {
  CategoryMenu,
  GroupMenu,
  useCategoryActions,
  useDelete,
} from "./manage"
import { MoveBudget } from "./move-money"
import { Link } from "@tanstack/react-router"
import { Money } from "@/components/money"
import { carry, entries } from "./planning"
import type { BudgetSearch } from "./planning"
import type { BudgetCategory, BudgetMonth } from "@/shared/types"
import { usePlaceState } from "@/embedded/place"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { formatMoney, formatMonth, formatPercent } from "@/lib/format"
import { Button } from "@/components/ui/button"

// One table at every width: a narrow one keeps what was planned, which can
// be changed there, and what is left; what else makes up what is left goes
// under the name, so each row still adds up. The narrowest puts the name above.
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-2 @2xs:grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] @md:grid-cols-[minmax(0,1fr)_18%_18%_18%] @2xl:grid-cols-[minmax(0,1fr)_14%_14%_14%_15%] @2xl:gap-x-4 @3xl:grid-cols-[minmax(0,1fr)_11.5%_11%_11%_12%_12%]"
/** Mail's row: inset, with a gutter for what opens and closes. */
const ROW = "group/row relative mx-2 rounded-md pr-3 pl-6"

export function BudgetTable({
  month,
  currency,
  search,
  onSelect,
  onAll,
}: {
  month: BudgetMonth
  currency: string
  search: BudgetSearch
  onSelect: (id?: number) => void
  /** Every category again, from only those that are short. */
  onAll: () => void
}) {
  const { categoryId: selectedId, over, hidden } = search
  const [closed, setClosed] = usePlaceState<readonly number[]>("closed", [])
  const collapsed = new Set(closed)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [addingTo, setAddingTo] = useState<number | null>(null)
  const actions = useCategoryActions()
  const del = useDelete()

  const toggle = (id: number) => {
    const next = new Set(collapsed)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setClosed([...next])
  }

  return (
    <div
      role="table"
      aria-label={over ? "Categories that are short" : "Budget"}
      className="@container pb-4 text-[13px] wrap-anywhere tabular-nums"
    >
      <div
        role="row"
        className="sticky top-0 z-10 border-b bg-background px-2 text-right text-kicker"
      >
        <div className={cn(COLUMNS, "h-8 pr-3 pl-6")}>
          <span
            role="columnheader"
            className={cn("text-left", !over && "@max-2xs:sr-only")}
          >
            {over ? (
              <>
                Only what’s short{" "}
                <button
                  type="button"
                  onClick={onAll}
                  className="ml-1 rounded-sm text-foreground underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  Show all
                </button>
              </>
            ) : (
              `In ${currency}`
            )}
          </span>
          <span role="columnheader" className="hidden @2xl:block">
            Carried in
          </span>
          <span role="columnheader">Planned</span>
          <span role="columnheader" className="hidden @md:block">
            Net used
          </span>
          <span role="columnheader" className="hidden @3xl:block">
            Share used
          </span>
          <span role="columnheader">Left</span>
        </div>
      </div>
      {over &&
        !month.groups.some((g) =>
          g.categories.some((c) => c.available < 0)
        ) && (
          <p className="px-8 py-5 text-sm text-muted-foreground">
            No category is over its plan.
          </p>
        )}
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
          <div key={group.id} role="rowgroup" className="pt-3">
            <div
              role="row"
              className={cn(
                COLUMNS,
                ROW,
                "min-h-8 text-[12px] text-muted-foreground max-md:min-h-11"
              )}
            >
              <span
                role="rowheader"
                className={cn(
                  "flex min-w-0 items-center font-medium",
                  over ? "col-span-full" : "@2xs:@max-md:col-span-2"
                )}
              >
                <button
                  type="button"
                  disabled={over}
                  onClick={() => toggle(group.id)}
                  aria-expanded={open}
                  aria-label={`${open ? "Collapse" : "Expand"} ${group.name}`}
                  className="-ml-5.5 flex h-8 w-5.5 shrink-0 items-center justify-center rounded-md outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand disabled:hidden max-md:h-11"
                >
                  <ChevronDownIcon
                    className={cn(
                      "size-3.5 transition-transform",
                      !open && "-rotate-90"
                    )}
                  />
                </button>
                {renaming === `g${group.id}` ? (
                  <InlineInput
                    aria-label="Group name"
                    initial={group.name}
                    className="max-w-64"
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
                  <span className="min-w-0 wrap-anywhere @max-md:mr-auto">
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
                      className="ml-1 hidden opacity-0 group-[:hover]/row:opacity-100 focus-visible:opacity-100 @md:inline-flex pointer-coarse:hidden"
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
                    className="hidden @md:block"
                    value={group.budgeted}
                    currency={currency}
                  />
                  <span role="cell" className="hidden text-right @md:block">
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
                  <span role="cell" className="hidden @3xl:block" />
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
                    onDelete={() =>
                      void del.start({
                        kind: "category",
                        category,
                        groupId: group.id,
                      })
                    }
                  />
                )
                return (
                  <div
                    key={category.id}
                    role="row"
                    aria-selected={selected}
                    className={cn(
                      COLUMNS,
                      ROW,
                      "min-h-10 max-md:min-h-12",
                      selected ? "bg-selected" : "hover:bg-accent/60",
                      category.hidden && "text-muted-foreground"
                    )}
                  >
                    <span
                      role="rowheader"
                      className="flex min-w-0 items-center @max-2xs:col-span-full"
                    >
                      {rename ? (
                        rename
                      ) : (
                        <button
                          type="button"
                          data-row
                          aria-current={selected || undefined}
                          className="flex min-w-0 flex-wrap items-baseline gap-x-2 py-1 text-left text-[14px] font-[525] outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-brand focus-visible:after:ring-inset"
                          onClick={() => onSelect(category.id)}
                        >
                          <span className="min-w-0 wrap-anywhere">
                            {category.name}
                          </span>
                          {category.hidden && (
                            <span className="text-[12px] font-normal text-muted-foreground">
                              Hidden
                            </span>
                          )}
                          <Rest category={category} currency={currency} />
                          {month.goal && category.outsideGoal && (
                            <span className="text-[12px] font-normal text-muted-foreground">
                              Outside goal
                            </span>
                          )}
                        </button>
                      )}
                      <span className="hidden @md:contents">{menu}</span>
                    </span>
                    <GroupFigure
                      className="hidden text-muted-foreground @2xl:block"
                      value={carry(category)}
                      currency={currency}
                    />
                    <span role="cell" className="flex min-w-0 justify-end">
                      <AssignedCell {...props} />
                    </span>
                    <span role="cell" className="hidden text-right @md:block">
                      <SpentLink {...props} />
                    </span>
                    <span role="cell" className="hidden @3xl:block">
                      <Usage category={category} />
                    </span>
                    <span role="cell" className="flex min-w-0 justify-end">
                      <MoveBudget category={category}>
                        <button
                          type="button"
                          className={cn(
                            "relative -mr-1.5 min-h-8 w-[calc(100%+0.375rem)] rounded-md pr-1.5 text-right font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-brand max-md:min-h-11",
                            category.available < 0 && "text-negative",
                            category.available === 0 && "text-muted-foreground"
                          )}
                          aria-label={`${category.available < 0 ? "Cover shortfall" : "Move budget"}, ${category.name}: ${formatMoney(category.available, currency)} left`}
                        >
                          <Money
                            cents={category.available}
                            currency={currency}
                            symbol={false}
                            className="whitespace-normal"
                          />
                          <span className="absolute inset-x-1.5 bottom-0.5 block @3xl:hidden">
                            <Usage category={category} />
                          </span>
                        </button>
                      </MoveBudget>
                    </span>
                  </div>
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
              />
            )}
          </div>
        )
      })}

      {del.dialog}
    </div>
  )
}

/** What the narrower table has no column for, where it isn't nothing. */
function Rest({
  category,
  currency,
}: {
  category: BudgetCategory
  currency: string
}) {
  const carried = carry(category)
  const used = 0 - category.activity
  if (!carried && !used) return null
  const money = (cents: number) => (
    <Money cents={cents} currency={currency} symbol={false} />
  )
  return (
    <span
      className={cn(
        "w-full text-[12px] leading-[18px] font-normal text-muted-foreground @2xl:hidden",
        !carried && "@md:hidden"
      )}
    >
      {carried !== 0 && <>{money(carried)} carried in</>}
      {used !== 0 && (
        <span className="@md:hidden">
          {carried !== 0 && ", "}
          {money(used)} used
        </span>
      )}
    </span>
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
      className="block h-0.5 bg-rule @3xl:h-[3px]"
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
}: {
  label: string
  onSave: (name: string) => void
  onCancel: () => void
}) {
  return (
    <div role="row" className="mx-2 flex h-11 items-center">
      <span role="cell" className={"w-full pl-4"}>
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
    <div className="flex h-11 items-center px-6">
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

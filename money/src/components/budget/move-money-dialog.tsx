import { createContext, useContext, useRef, useState } from "react"
import { Slot } from "radix-ui"
import { useQuery } from "@tanstack/react-query"
import { useMatch } from "@tanstack/react-router"
import { BudgetEditor } from "./budget-editor"
import { MoveMoney } from "./move-money"
import type { ReactElement, ReactNode } from "react"
import type { BudgetCategory } from "@/shared/types"
import { queries } from "@/lib/api"
import { currentMonth, formatMonth } from "@/lib/format"
import { QueryState, SkeletonRows } from "@/components/states"

const MoveContext = createContext<
  ((button: HTMLElement, category?: BudgetCategory) => void) | null
>(null)

/** A single editor for the entire workspace, even with hundreds of categories.
 * Covering the last shortfall can remove the trigger from the filtered list. */
export function BudgetMoves({
  month,
  children,
}: {
  month: string
  children: ReactNode
}) {
  const trigger = useRef<HTMLElement | null>(null)
  const [selection, setSelection] = useState<{
    category?: BudgetCategory
  } | null>(null)
  return (
    <MoveContext.Provider
      value={(button, category) => {
        trigger.current = button
        setSelection({ category })
      }}
    >
      {children}
      <MoveEditor
        month={month}
        open={!!selection}
        category={selection?.category}
        onClose={() => setSelection(null)}
        restoreFocus={() => trigger.current?.focus({ preventScroll: true })}
      />
    </MoveContext.Provider>
  )
}

export function MoveBudget({
  category,
  children,
}: {
  category?: BudgetCategory
  children: ReactElement
}) {
  const openMove = useContext(MoveContext)
  return (
    <Slot.Root
      aria-haspopup="dialog"
      onClick={(e) => openMove?.(e.currentTarget, category)}
    >
      {children}
    </Slot.Root>
  )
}

/** The command palette uses the same preview, in the month being viewed. */
export function MoveMoneyDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const active = useMatch({ from: "/_app/budget/$month", shouldThrow: false })
  return (
    <MoveEditor
      open={open}
      month={active?.params.month ?? currentMonth()}
      onClose={() => onOpenChange(false)}
    />
  )
}

function MoveEditor({
  open,
  onClose,
  month,
  category,
  restoreFocus,
}: {
  open: boolean
  onClose: () => void
  month: string
  category?: BudgetCategory
  restoreFocus?: () => void
}) {
  return (
    <BudgetEditor
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      restoreFocus={restoreFocus}
      title={`Move budget · ${formatMonth(month)}`}
      description="Only the plan changes. No bank transfer."
    >
      <MoveData
        key={month}
        month={month}
        category={category}
        onDone={onClose}
      />
    </BudgetEditor>
  )
}

function MoveData({
  month,
  category,
  onDone,
}: {
  month: string
  category?: BudgetCategory
  onDone: () => void
}) {
  const settings = useQuery(queries.settings())
  const budget = useQuery(queries.budget(month))
  const loading = <SkeletonRows rows={4} />
  return (
    <QueryState
      query={settings}
      skeleton={loading}
      error="Couldn't load your currency."
    >
      {({ currency }) => (
        <QueryState
          query={budget}
          skeleton={loading}
          error="Couldn't load this plan."
        >
          {(data) => (
            <MoveMoney
              month={data}
              category={category}
              currency={currency}
              onDone={onDone}
            />
          )}
        </QueryState>
      )}
    </QueryState>
  )
}

import { getRouteApi } from "@tanstack/react-router"
import { RANGES } from "./presentation"
import type { Range } from "./presentation"
import type { AssetClass } from "@/shared/types"
import type { TransactionSearch } from "@/components/transactions/search"
import {
  openEntry,
  validateTransactionSearch,
} from "@/components/transactions/search"

export type AccountSearch = {
  historyRange?: Range
  opening?: string
  closing?: string
  accountView?: "holdings" | "activity"
  asset?: AssetClass
  register?: TransactionSearch
  /** The entry beside the register. */
  open?: TransactionSearch["open"]
}

const classes: AssetClass[] = ["stock", "bond", "etf", "cash", "other"]
const date = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined

/** Keep register filters separate from the chart dates; only the route sets the account. */
export function validateAccountSearch(
  raw: Record<string, unknown>
): AccountSearch {
  let register: TransactionSearch | undefined
  if (raw.register && typeof raw.register === "object") {
    const { search, categoryIds, payeeId, from, to, uncategorized } =
      validateTransactionSearch(raw.register as Record<string, unknown>)
    register = { search, categoryIds, payeeId, from, to, uncategorized }
  }
  return {
    historyRange: RANGES.find((r) => r === raw.historyRange),
    opening: date(raw.opening),
    closing: date(raw.closing),
    accountView:
      raw.accountView === "holdings" || raw.accountView === "activity"
        ? raw.accountView
        : undefined,
    asset: classes.find((c) => c === raw.asset),
    register,
    open: openEntry(raw.open),
  }
}

const route = getRouteApi("/_app/accounts/$id")
export function useAccountSearch() {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const update = (patch: AccountSearch, push = false) =>
    navigate({
      search: (prev) => ({ ...prev, ...patch }),
      replace: !push,
      resetScroll: false,
    })
  return { search, update }
}

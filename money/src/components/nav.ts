// The places florin has, in the desktop masthead, the phone's bottom bar and
// the ⌘K palette, and the helpers they share.
import {
  ArrowLeftRightIcon,
  ChartColumnIcon,
  HouseIcon,
  MonitorIcon,
  MoonIcon,
  PiggyBankIcon,
  SunIcon,
  WalletIcon,
} from "lucide-react"
import type { Account } from "@/shared/types"
import type { Theme } from "@/lib/theme"

/** The five places: the masthead's nav and the phone's bottom bar. */
export const NAV = [
  { to: "/", label: "Home", icon: HouseIcon },
  { to: "/transactions", label: "Transactions", icon: ArrowLeftRightIcon },
  { to: "/budget", label: "Budget", icon: PiggyBankIcon },
  { to: "/accounts", label: "Accounts", icon: WalletIcon },
  { to: "/reports", label: "Reports", icon: ChartColumnIcon },
] as const

export const THEMES: { value: Theme; label: string; icon: typeof SunIcon }[] = [
  { value: "system", label: "System", icon: MonitorIcon },
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
]

const TYPE_ORDER: Account["type"][] = [
  "checking",
  "savings",
  "cash",
  "credit",
  "investment",
]

/** Open accounts, by type then name, as Accounts and ⌘K list them. */
export function openAccounts(accounts: Account[] | undefined): Account[] {
  return (accounts ?? [])
    .filter((a) => !a.closed)
    .sort(
      (a, b) =>
        TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) ||
        a.name.localeCompare(b.name)
    )
}

/** Whether `pathname` is in the section `to` (Home: "/" and /activity). */
export function isActive(to: string, pathname: string): boolean {
  if (to === "/") return pathname === "/" || pathname.startsWith("/activity")
  return pathname === to || pathname.startsWith(`${to}/`)
}

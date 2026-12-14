/**
 * Money's places in Tern's sidebar, where Mail's folders go. Money is Home
 * (its own row, like Inbox), the rest are listed under it, and Reports and
 * Settings open their own pages as rows nested under them. Keep `to` in step
 * with SECTIONS and PAGES in money/src/embedded/navigation.ts: Money ignores
 * any other.
 */
export const SECTIONS = [
  { to: "/transactions", label: "Transactions" },
  { to: "/budget", label: "Budget" },
  { to: "/accounts", label: "Accounts" },
  { to: "/reports", label: "Reports" },
  { to: "/subscriptions", label: "Subscriptions" },
  { to: "/activity", label: "Activity" },
  { to: "/settings", label: "Settings" },
] as const;

export const PAGES = {
  "/reports": [
    { to: "/reports/net-worth", label: "Net worth" },
    { to: "/reports/spending", label: "Spending" },
    { to: "/reports/income-expenses", label: "Income & expenses" },
    { to: "/reports/cash-flow", label: "Cash flow" },
  ],
  "/settings": [
    { to: "/settings?section=general", label: "General" },
    { to: "/settings?section=connections", label: "Connections" },
    { to: "/settings?section=payees", label: "Payees" },
    { to: "/settings?section=rules", label: "Rules" },
  ],
} as const;

export type Section = "/" | (typeof SECTIONS)[number]["to"];
export type Page = (typeof PAGES)[keyof typeof PAGES][number]["to"];
export type Destination = Section | Page;

export const isSection = (value: unknown): value is Section =>
  value === "/" || SECTIONS.some((s) => s.to === value);

export const isPage = (value: unknown): value is Page =>
  Object.values(PAGES).some((pages) => pages.some((p) => p.to === value));

/** The pages a section lists under its row, if any. */
export const pagesOf = (section: Section | null) =>
  section && section in PAGES ? PAGES[section as keyof typeof PAGES] : [];

/** What a narrow window's title bar says for a place. */
export const sectionLabel = (section: Section | null) =>
  SECTIONS.find((s) => s.to === section)?.label ?? "Money";

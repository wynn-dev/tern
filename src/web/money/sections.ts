import type { Section } from "../../shared/money-place";

export { type Destination, isDestination, isPage, isSection, type Page, type Section } from "../../shared/money-place";

/**
 * Money's places in Tern's sidebar, where Mail's folders go. Money is Home
 * (its own row, like Inbox), the rest are listed under it, and Reports opens
 * its own pages as rows nested under it. Money's settings are opened from
 * Tern's Settings, and are listed here only while one of them shows. The
 * places themselves are src/shared/money-place.ts, which Money reads too.
 */
export const SECTIONS = [
  { to: "/transactions", label: "Transactions" },
  { to: "/budget", label: "Budget" },
  { to: "/accounts", label: "Accounts" },
  { to: "/reports", label: "Reports" },
  { to: "/subscriptions", label: "Subscriptions" },
  { to: "/activity", label: "Activity" },
] as const;
/** The row that holds Money's settings while one of them shows. */
export const SETTINGS = { to: "/settings", label: "Money settings" } as const;

export const PAGES = {
  "/reports": [
    { to: "/reports/net-worth", label: "Net worth" },
    { to: "/reports/spending", label: "Spending" },
    { to: "/reports/income-expenses", label: "Income & expenses" },
    { to: "/reports/cash-flow", label: "Cash flow" },
  ],
  "/settings": [
    { to: "/settings?section=general", label: "General", about: "Currency, exchange rates, time zone and export" },
    { to: "/settings?section=connections", label: "Connections", about: "Banks, brokers and assistants" },
    { to: "/settings?section=payees", label: "Payees", about: "Names and the category each usually gets" },
    { to: "/settings?section=rules", label: "Rules", about: "How new transactions are named and categorised" },
  ],
} as const;

/** After G, from anywhere in Tern: the places Mail's and Calendar's letters leave free. */
export const MONEY_GOTO: Record<string, Section> = {
  l: "/transactions", b: "/budget", o: "/accounts", p: "/reports", u: "/subscriptions", y: "/activity", m: "/",
};

/** The pages a section lists under its row, if any. */
export const pagesOf = (section: Section | null) =>
  section && section in PAGES ? PAGES[section as keyof typeof PAGES] : [];

/** What a narrow window's title bar says for a place. */
export const sectionLabel = (section: Section | null) =>
  [...SECTIONS, SETTINGS].find((s) => s.to === section)?.label ?? "Money";

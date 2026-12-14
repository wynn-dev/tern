import type { Scheme } from "./frame";

/**
 * Money's places, in the order Tern's sidebar lists them on the computer. Tern draws them natively (a sidebar beside
 * Money unfolded, a menu in the bar folded) and asks Money to go to one with `{ type: "go", to }`; Money says which
 * one it's in with `section` on its `navigation` messages. A Money too old to say so gets neither, and keeps its own.
 */
export const SECTIONS = [
  { to: "/", label: "Home", icon: "house" },
  { to: "/transactions", label: "Transactions", icon: "arrow.left.arrow.right" },
  { to: "/budget", label: "Budget", icon: "chart.pie" },
  { to: "/accounts", label: "Accounts", icon: "building.columns" },
  { to: "/reports", label: "Reports", icon: "chart.bar" },
  { to: "/subscriptions", label: "Subscriptions", icon: "repeat" },
  { to: "/activity", label: "Activity", icon: "clock.arrow.circlepath" },
  { to: "/settings", label: "Settings", icon: "gearshape" },
] as const;

export type Section = (typeof SECTIONS)[number]["to"];

/** A section Money reported, or null for anything else (an older Money sends none). */
export function sectionOf(value: unknown): Section | null {
  return SECTIONS.find(s => s.to === value)?.to ?? null;
}

/**
 * The pages inside a section that Tern lists under it while it's open, as the computer's sidebar does: the report
 * types and Settings' parts. The section's own row is the way back out of them.
 */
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

export type Page = (typeof PAGES)[keyof typeof PAGES][number]["to"];
export type Place = Section | Page;

export const pagesOf = (section: Section): readonly { to: Page; label: string }[] =>
  (PAGES as Partial<Record<Section, readonly { to: Page; label: string }[]>>)[section] ?? [];

/**
 * The page Money reported inside `section`, or null (a report's index, or an older Money). Settings on its own is
 * its first part, General, as Money shows it.
 */
export function pageOf(section: Section, value: unknown): Page | null {
  const pages = pagesOf(section);
  return pages.find(p => p.to === value)?.to ?? (section === "/settings" ? pages[0].to : null);
}

const placeOf = (value: unknown): Place | null =>
  sectionOf(value) ?? (Object.values(PAGES).flat().find(p => p.to === value)?.to ?? null);

export const sectionLabel = (section: Section) => SECTIONS.find(s => s.to === section)!.label;

/** Where Money is: its section, and the page in it when it has some. */
export type Where = { section: Section; page: Page | null };

/**
 * Whether choosing `to` leaves Money as it is: only the report or Settings page already open.
 * A section's own row still goes, after asking about an unsaved edit: from a page inside it
 * (an account, a month) back to its start, and Money closes an editor open over it.
 */
export function stays(to: Place, where: Where): boolean {
  const section = sectionOf(to);
  return where.page !== null && (section ? pageOf(section, null) : to) === where.page;
}

/**
 * Tern's side of Money's places and theme, for one Money page that opened in `scheme`. Money that reported a
 * `section` takes `go` and `theme`; until then (and ever, for an older Money, which would fail on either) none is sent.
 */
export function hostChannel(send: (message: object) => void, scheme: Scheme) {
  let hosted = false;
  let shown = scheme;
  const channel = {
    scheme,
    /** Where a `navigation` message says Money is; the first makes Money catch up on a theme changed as it opened. */
    navigated(data: { section?: unknown; page?: unknown }, current: Scheme): Where | null {
      const section = sectionOf(data.section);
      if (!section) return null;
      if (!hosted) {
        hosted = true;
        channel.theme(current);
      }
      return { section, page: pageOf(section, data.page) };
    },
    theme(value: Scheme) {
      if (hosted && value !== shown) send({ type: "theme", value: shown = value });
    },
    go(to: Place) {
      if (hosted && placeOf(to)) send({ type: "go", to });
    },
  };
  return channel;
}

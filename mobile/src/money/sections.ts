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

export function sectionOf(value: unknown): Section | null {
  return SECTIONS.find(s => s.to === value)?.to ?? null;
}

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

export function pagesOf(section: Section, owner = true): readonly { to: Page; label: string }[] {
  const pages = (PAGES as Partial<Record<Section, readonly { to: Page; label: string }[]>>)[section] ?? [];
  return owner ? pages : pages.filter(page => page.to !== "/settings?section=connections");
}

export function pageOf(section: Section, value: unknown): Page | null {
  const pages = pagesOf(section);
  return pages.find(p => p.to === value)?.to ?? (section === "/settings" ? pages[0].to : null);
}

export const sectionLabel = (section: Section) => SECTIONS.find(s => s.to === section)!.label;

export type Where = { section: Section; page: Page | null };

export function stays(to: Place, where: Where): boolean {
  const section = sectionOf(to);
  return where.page !== null && (section ? pageOf(section, null) : to) === where.page;
}

export function location(path: string): Where {
  const [route, query] = path.split("#")[0].split("?");
  const section = sectionOf("/" + route.split("/")[1]) ?? "/";
  const part = new URLSearchParams(query).get("section");
  return { section, page: pageOf(section, section === "/settings" ? "/settings?section=" + part : route) };
}

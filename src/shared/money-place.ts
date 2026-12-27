/**
 * Money's places, shared by Tern (which owns the address bar and history) and
 * Money inside its frame. A place is a path with the few filters that define
 * it. What someone typed (a search, a memo) is never part of one.
 */
export const SECTIONS = [
  "/",
  "/transactions",
  "/budget",
  "/accounts",
  "/reports",
  "/subscriptions",
  "/activity",
  "/settings",
] as const;
export type Section = (typeof SECTIONS)[number];

/** The pages inside a section that Tern's sidebar lists under it. */
export const PAGES = [
  "/reports/net-worth",
  "/reports/spending",
  "/reports/income-expenses",
  "/reports/cash-flow",
  "/settings?section=general",
  "/settings?section=connections",
  "/settings?section=payees",
  "/settings?section=rules",
] as const;
export type Page = (typeof PAGES)[number];
export type Destination = Section | Page;

export const isSection = (to: unknown): to is Section => typeof to === "string" && (SECTIONS as readonly string[]).includes(to);
export const isPage = (to: unknown): to is Page => typeof to === "string" && (PAGES as readonly string[]).includes(to);
export const isDestination = (to: unknown): to is Destination => isSection(to) || isPage(to);

const PATHS = /^\/(?:transactions|accounts(?:\/[1-9]\d{0,15})?|budget(?:\/\d{4}-\d{2})?|reports(?:\/(?:net-worth|spending|income-expenses|cash-flow))?|subscriptions|activity|settings|setup)?$/;

const id = /^\d{1,16}$/;
const ids = /^\[?\d{1,16}(?:,\d{1,16})*\]?$/;
const day = /^\d{4}-\d{2}(?:-\d{2})?$/;
const word = /^[A-Za-z0-9-]{1,32}$/;
const flag = /^true$/;
const PARAMS: Record<string, RegExp> = {
  open: /^(?:\d{1,16}|new)$/, accountId: id, categoryId: id, payeeId: id, change: id, entry: id, group: id, s: /^(?:\d{1,16}|new)$/,
  accountIds: ids, categoryIds: ids, accounts: ids,
  from: day, to: day, opening: day, closing: day, through: day, point: day,
  uncategorized: flag, over: flag, hidden: flag,
  scope: word, historyRange: word, accountView: word, asset: word, accountGroup: word, add: word, section: word,
  range: word, kind: word, source: /^[A-Za-z0-9:_-]{1,40}$/,
};

/** An account's own register keeps its filters together in one param: the same rules hold for each. */
function publicRegister(value: string) {
  try {
    const kept = Object.entries(JSON.parse(value) as object).filter(([key, v]) => key !== "register" && allowed(key, typeof v === "string" ? v : JSON.stringify(v)));
    return kept.length ? JSON.stringify(Object.fromEntries(kept)) : null;
  } catch {
    return null;
  }
}
const allowed = (key: string, value: string) => Object.hasOwn(PARAMS, key) && PARAMS[key].test(value);

/**
 * `place` as it may stand in an address: a page Money has, with only the
 * filters above. Anything else (a search, a param nobody listed) is left out;
 * null when it isn't one of Money's pages at all.
 */
export function publicPlace(place: unknown): string | null {
  if (typeof place !== "string" || place.length > 4096) return null;
  const [path, query, extra] = place.split("?");
  if (extra !== undefined) return null;
  const page = path.length > 1 ? path.replace(/\/$/, "") : path;
  if (!PATHS.test(page)) return null;
  const params = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(query)) {
    if (params.has(key)) continue;
    const kept = key === "register" ? publicRegister(value) : allowed(key, value) ? value : null;
    if (kept !== null) params.set(key, kept);
  }
  // commas and brackets as they are: a list of ids stays readable
  const search = params.toString().replaceAll("%2C", ",").replaceAll("%5B", "[").replaceAll("%5D", "]");
  return search ? `${page}?${search}` : page;
}

/** The section `pathname` belongs to: /accounts/12 is in Accounts; /setup and anything unknown, Home. */
export function sectionOf(pathname: string): Section {
  const top = `/${pathname.split("/")[1] ?? ""}`;
  return isSection(top) ? top : "/";
}

/** The page inside a section that `location` shows: Settings alone is General. */
export function pageOf(location: { pathname: string; search?: string }): Page | null {
  const page = location.pathname === "/settings"
    ? `/settings?section=${new URLSearchParams(location.search).get("section") || "general"}`
    : location.pathname;
  return isPage(page) ? page : null;
}

/** One step in the browser's history: where Money was, and the name it goes by in Money's memory. */
export type Step = { path: string; key: string };
export const isStepKey = (key: unknown): key is string => typeof key === "string" && /^[a-z0-9]{6,32}$/.test(key);
export const stepKey = () => Math.random().toString(36).slice(2, 12).padEnd(8, "0");

/** An unsaved edit as Tern's sidebar names it: which entry, whose payee and which day (its ledger date, YYYY-MM-DD), as a payee alone can be two entries. */
export type DraftNote = { id: number | null; title: string; date?: string };
export const isLedgerDate = (date: unknown): date is string => typeof date === "string" && /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(date);

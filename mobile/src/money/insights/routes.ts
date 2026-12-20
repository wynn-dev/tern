// Pure URL parsing and building for native Money Insights sections and cross-section drill-downs.
import { ACTIVITY_KINDS, type ActivityKind, type HomeConcept, type TransactionScope } from "./types";
import { currentMonth } from "./format";

export const REPORTS = [
  { id: "net-worth", label: "Net worth" },
  { id: "spending", label: "Spending" },
  { id: "income-expenses", label: "Income & expenses" },
  { id: "cash-flow", label: "Cash flow" },
] as const;

export type ReportId = (typeof REPORTS)[number]["id"];

export const RANGES = [
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "3m", label: "Last 3 months" },
  { id: "6m", label: "Last 6 months" },
  { id: "12m", label: "Last 12 months" },
  { id: "this-year", label: "This year" },
  { id: "last-year", label: "Last year" },
  { id: "all", label: "All time" },
  { id: "custom", label: "Custom" },
] as const;

export type RangeId = (typeof RANGES)[number]["id"];

export type BudgetSearch = {
  categoryId?: number;
  over?: boolean;
  hidden?: boolean;
};

export type ReportSearch = {
  range?: RangeId;
  from?: string;
  to?: string;
  accounts?: number[];
  group?: number;
  point?: string;
};

export type ActivitySearch = {
  source?: string;
  kind?: ActivityKind;
  from?: string;
  to?: string;
  entry?: number;
};

export type InsightsRoute =
  | { kind: "home"; through?: string; concept?: HomeConcept }
  | { kind: "budget"; month: string; search: BudgetSearch }
  | { kind: "reports"; report: ReportId; search: ReportSearch }
  | { kind: "subscriptions"; open?: number | "new" }
  | { kind: "activity"; search: ActivitySearch };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const POINT_RE = /^\d{4}-\d{2}(-\d{2})?$/;

function splitUrl(raw: string): { pathname: string; params: URLSearchParams } {
  const [withoutHash] = raw.split("#");
  const [pathname, query = ""] = withoutHash.split("?");
  return {
    pathname: (pathname || "/").replace(/\/+$/, "") || "/",
    params: new URLSearchParams(query),
  };
}

function posInt(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

function nonNegInt(raw: string | null): number | undefined {
  if (raw === null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

function intList(raw: string | null): number[] | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const list = (trimmed.startsWith("[") ? trimmed.slice(1, -1) : trimmed)
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  return list.length ? [...new Set(list)] : undefined;
}

function isoDateParam(raw: string | null): string | undefined {
  return raw && DATE_RE.test(raw) ? raw : undefined;
}

export function parseInsightsRoute(rawPath: string, fallbackMonth = currentMonth()): InsightsRoute {
  const { pathname, params } = splitUrl(rawPath);

  if (pathname === "/budget" || pathname.startsWith("/budget/")) {
    const seg = pathname.slice("/budget/".length);
    const month = MONTH_RE.test(seg) ? seg : fallbackMonth;
    return {
      kind: "budget",
      month,
      search: {
        categoryId: posInt(params.get("categoryId")),
        over: params.get("over") === "true" || undefined,
        hidden: params.get("hidden") === "true" || undefined,
      },
    };
  }

  if (pathname === "/reports" || pathname.startsWith("/reports/")) {
    const seg = pathname.slice("/reports/".length);
    const report = REPORTS.find((r) => r.id === seg)?.id ?? "net-worth";
    const range = RANGES.find((r) => r.id === params.get("range"))?.id;
    const normalizedRange = range === "12m" ? undefined : range;
    const point = params.get("point");
    return {
      kind: "reports",
      report,
      search: {
        range: normalizedRange,
        from: normalizedRange === "custom" ? isoDateParam(params.get("from")) : undefined,
        to: normalizedRange === "custom" ? isoDateParam(params.get("to")) : undefined,
        accounts: intList(params.get("accounts")),
        group: nonNegInt(params.get("group")),
        point: point && POINT_RE.test(point) ? point : undefined,
      },
    };
  }

  if (pathname === "/subscriptions") {
    const s = params.get("s");
    const open = s === "new" ? "new" : posInt(s);
    return { kind: "subscriptions", open };
  }

  if (pathname === "/activity") {
    const rawKind = params.get("kind");
    const kind = ACTIVITY_KINDS.find((k) => k === rawKind);
    const source = params.get("source")?.trim() || undefined;
    return {
      kind: "activity",
      search: {
        source,
        kind,
        from: isoDateParam(params.get("from")),
        to: isoDateParam(params.get("to")),
        entry: posInt(params.get("entry")),
      },
    };
  }

  const conceptRaw = params.get("concept");
  const concept: HomeConcept | undefined =
    conceptRaw === "a" || conceptRaw === "b" || conceptRaw === "c" ? conceptRaw : undefined;
  return {
    kind: "home",
    through: isoDateParam(params.get("through")),
    concept,
  };
}

export function qs(params: Record<string, string | number | boolean | number[] | undefined | null>): string {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "" || v === false) continue;
    if (Array.isArray(v)) {
      if (v.length) out.set(k, v.join(","));
    } else {
      out.set(k, String(v));
    }
  }
  const s = out.toString();
  return s ? `?${s}` : "";
}

// ---------------------------------------------------------------- route builders

export function homeUrl(params: { through?: string; concept?: HomeConcept } = {}): string {
  return `/${qs({ through: params.through, concept: params.concept })}`;
}

export function budgetUrl(month: string, search: BudgetSearch = {}): string {
  return `/budget/${month}${qs({
    categoryId: search.categoryId,
    over: search.over || undefined,
    hidden: search.hidden || undefined,
  })}`;
}

export function reportUrl(report: ReportId, search: ReportSearch = {}): string {
  const range = search.range === "12m" ? undefined : search.range;
  return `/reports/${report}${qs({
    range,
    from: range === "custom" ? search.from : undefined,
    to: range === "custom" ? search.to : undefined,
    accounts: search.accounts,
    group: search.group,
    point: search.point,
  })}`;
}

export function subscriptionsUrl(open?: number | "new"): string {
  return `/subscriptions${qs({ s: open })}`;
}

export function activityUrl(search: ActivitySearch = {}): string {
  return `/activity${qs({
    source: search.source,
    kind: search.kind,
    from: search.from,
    to: search.to,
    entry: search.entry,
  })}`;
}

export type TransactionDrill = {
  scope?: TransactionScope;
  from?: string;
  to?: string;
  accountId?: number;
  accountIds?: number[];
  categoryId?: number;
  categoryIds?: number[];
  uncategorized?: boolean;
  change?: number;
  open?: number;
};

export function transactionsUrl(drill: TransactionDrill): string {
  return `/transactions${qs({
    scope: drill.scope,
    from: drill.from,
    to: drill.to,
    accountId: drill.accountId,
    accountIds: drill.accountIds,
    categoryId: drill.categoryId,
    categoryIds: drill.categoryIds,
    uncategorized: drill.uncategorized || undefined,
    change: drill.change,
    open: drill.open,
  })}`;
}

export function accountUrl(id: number, range?: { from?: string; to?: string }): string {
  return `/accounts/${id}${qs({ from: range?.from, to: range?.to })}`;
}

export function actionUrl(action: { to: string; search?: Record<string, unknown>; hash?: string }): string {
  const query = action.search
    ? qs(
        Object.fromEntries(
          Object.entries(action.search).map(([k, v]) => [
            k,
            Array.isArray(v)
              ? v.filter((x): x is number => typeof x === "number")
              : typeof v === "string" || typeof v === "number" || typeof v === "boolean"
                ? v
                : undefined,
          ]),
        ),
      )
    : "";
  const hash = action.hash ? `#${action.hash.replace(/^#/, "")}` : "";
  return `${action.to}${query}${hash}`;
}

import type { Settings } from "../../../money/src/shared/types";
import { addDays } from "./insights/format";
import type { Operation } from "./operation";

export type RequestOptions = { method?: Operation["method"]; body?: unknown };
export type Api = <T>(path: string, init?: RequestOptions, signal?: AbortSignal) => Promise<T>;

export function homeReads(day: string, owner: boolean) {
  const month = day.slice(0, 7);
  return {
    accounts: "/accounts",
    spendingByDay: "/reports/spending-by-day",
    spending: `/reports/spending?from=${month}-01&to=${day}`,
    budget: `/budget/${month}`,
    netWorth: `/reports/net-worth?from=${addDays(day, -90)}&to=${day}&step=week`,
    subscriptions: "/subscriptions",
    attention: "/attention",
    uncategorized: "/transactions?uncategorized=true&limit=1",
    enableBanking: owner ? "/connections/enable-banking" : null,
    ibkr: owner ? "/connections/ibkr" : null,
    snapTrade: owner ? "/connections/snaptrade" : null,
  };
}

export function search(filter: object) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filter)) {
    if (value != null && value !== false && String(value)) params.set(name, String(value));
  }
  return params.size ? `?${params}` : "";
}

export function externalPage(value: unknown) {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
    return url;
  } catch {
    return null;
  }
}

export function formatter(settings: Pick<Settings, "currency" | "locale">) {
  const formats = new Map<string, Intl.NumberFormat>();
  return (amount: number, currency = settings.currency, signed = false) => {
    const key = currency + signed;
    let format = formats.get(key);
    if (!format) {
      format = new Intl.NumberFormat(settings.locale || "en-GB", { style: "currency", currency, signDisplay: signed ? "exceptZero" : "auto" });
      formats.set(key, format);
    }
    return format.format(amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2)).replace(/^-/, "−");
  };
}

export function digits(currency: string) {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function minor(input: string, currency: string) {
  const clean = input.trim().replace("−", "-");
  const scale = digits(currency);
  if (!/^-?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(clean)) return null;
  const [whole, cents = ""] = clean.replace("-", "").split(/[.,]/);
  if (cents.length > scale) return null;
  const units = Number(whole + cents.padEnd(scale, "0"));
  return Number.isSafeInteger(units) ? (clean.startsWith("-") ? -units : units) : null;
}

export function decimal(amount: number, currency: string) {
  const scale = digits(currency);
  const raw = String(Math.abs(amount)).padStart(scale + 1, "0");
  return (amount < 0 ? "-" : "") + (scale ? raw.slice(0, -scale) + "." + raw.slice(-scale) : raw);
}

export function today(settings: Settings, now = new Date()) {
  const timeZone = settings.effectiveTimeZone || settings.timeZone || undefined;
  const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  return ["year", "month", "day"].map(name => parts.find(part => part.type === name)?.value).join("-");
}

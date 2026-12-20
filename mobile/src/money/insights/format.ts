// Locale-aware, timezone-aware money, date, percent, and renewal formatting for native Money Insights.
// Zero middle dots, proper minus signs, cached Intl formatters for lean scrolling on months-seeded data.
import type { Cadence } from "./types";

let locale = "en-GB";
let timeZone: string | undefined;

const MINUS = "−";

const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();
const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();

export function setInsightsLocale(next: string): void {
  const clean = next.trim() || "en-GB";
  if (clean === locale) return;
  locale = clean;
  clearFormats();
}

export function getInsightsLocale(): string {
  return locale;
}

export function setInsightsTimeZone(next: string | undefined): void {
  const clean = next?.trim() || undefined;
  if (clean === timeZone) return;
  timeZone = clean;
  clearFormats();
}

export function getInsightsTimeZone(): string | undefined {
  return timeZone;
}

function clearFormats() {
  numberFormats.clear();
  dateFormats.clear();
  relativeFormats.clear();
}

function englishLocale(): string {
  try {
    const region = new Intl.Locale(locale).maximize().region;
    return region ? `en-${region}` : "en-GB";
  } catch {
    return "en-GB";
  }
}

function numberFormat(key: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  let fmt = numberFormats.get(key);
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat(locale, options);
    } catch {
      fmt = new Intl.NumberFormat("en-GB", options);
    }
    numberFormats.set(key, fmt);
  }
  return fmt;
}

function dateFormat(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let fmt = dateFormats.get(key);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat(locale, options);
    } catch {
      fmt = new Intl.DateTimeFormat("en-GB", options);
    }
    dateFormats.set(key, fmt);
  }
  return fmt;
}

export function currencyDigits(currency: string): number {
  return (
    numberFormat(`digits:${currency}`, {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2
  );
}

export type MoneyOptions = {
  signed?: boolean;
  symbol?: boolean;
  compact?: boolean;
  whole?: boolean;
};

export function formatMoney(cents: number, currency: string, options: MoneyOptions = {}): string {
  const { signed = false, symbol = true, compact = false, whole = false } = options;
  const digits = currencyDigits(currency);
  const major = cents / 10 ** digits;

  if (compact) {
    const abs = Math.abs(major);
    const [scale, suffix] =
      abs >= 1_000_000_000
        ? [1_000_000_000, "B"]
        : abs >= 1_000_000
          ? [1_000_000, "M"]
          : abs >= 1_000
            ? [1_000, "k"]
            : [1, ""];
    const scaled = major / scale;
    const maxFrac = suffix && Math.abs(scaled) < 100 ? 1 : 0;
    const key = `compact:${currency}:${signed}:${symbol}:${maxFrac}`;
    const fmt = numberFormat(key, {
      ...(symbol
        ? { style: "currency", currency, currencyDisplay: "symbol" }
        : { style: "decimal" }),
      minimumFractionDigits: 0,
      maximumFractionDigits: maxFrac,
      signDisplay: signed ? "exceptZero" : "auto",
    });
    const base = fmt.format(scaled).replace(/-/g, MINUS);
    const withSuffix = suffix ? base.replace(/(\d)(?=[^\d]*$)/, `$1${suffix}`) : base;
    // Hermes iOS ICU ignores signDisplay: "exceptZero" — guarantee "+" for positive signed values.
    return signed && cents > 0 && !withSuffix.startsWith("+") ? `+${withSuffix}` : withSuffix;
  }

  const key = `money:${currency}:${signed}:${symbol}:${whole}`;
  const fmt = numberFormat(key, {
    ...(symbol
      ? { style: "currency", currency, currencyDisplay: "symbol" }
      : { style: "decimal", minimumFractionDigits: digits, maximumFractionDigits: digits }),
    ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    signDisplay: signed ? "exceptZero" : "auto",
  });
  const out = fmt.format(major).replace(/-/g, MINUS);
  return signed && cents > 0 && !out.startsWith("+") ? `+${out}` : out;
}

/** Splits a formatted amount into whole part, fraction (with its separator) and any trailing symbol. */
export function splitAmount(text: string, currency: string): [string, string, string] {
  const digits = currencyDigits(currency);
  if (digits <= 0) return [text, "", ""];
  const match = new RegExp(`^(.*\\d)([.,\u066B]\\d{${digits}})(\\D*)$`).exec(text);
  return match ? [match[1], match[2], match[3]] : [text, "", ""];
}

export function formatLeft(available: number, currency: string): string {
  return available < 0 ? `${formatMoney(-available, currency)} over` : formatMoney(available, currency);
}

export function formatPercent(ratio: number, options: { signed?: boolean; digits?: number } = {}): string {
  const { signed = false, digits = 0 } = options;
  const out = numberFormat(`percent:${signed}:${digits}`, {
    style: "percent",
    maximumFractionDigits: digits,
    signDisplay: signed ? "exceptZero" : "auto",
  })
    .format(ratio)
    .replace(/-/g, MINUS);
  return signed && ratio > 0 && !out.startsWith("+") ? `+${out}` : out;
}

export function formatQuantity(value: number, digits = 4): string {
  return numberFormat(`quantity:${digits}`, { maximumFractionDigits: digits })
    .format(value)
    .replace(/-/g, MINUS);
}

function decimalSeparator(): string {
  // Avoid Intl.NumberFormat.prototype.formatToParts (absent in Hermes iOS ICU).
  const sample = numberFormat("decimal", {}).format(1.5);
  const match = sample.match(/1([^\d]+)5/);
  return match ? match[1] : ".";
}

export function formatAmountInput(cents: number, currency: string): string {
  const digits = currencyDigits(currency);
  const decimal = decimalSeparator();
  return (Math.abs(cents) / 10 ** digits).toFixed(digits).replace(".", decimal);
}

export function parseAmount(text: string, currency: string): number | null {
  const digits = currencyDigits(currency);
  const clean = text.replace(/[\s\u00a0\u202f']/g, "");
  const decimal = decimalSeparator();
  const other = decimal === "." ? "," : ".";
  let point: string | null = clean.includes(decimal) ? decimal : null;
  if (!point) {
    const parts = clean.split(other);
    if (parts.length === 2 && parts[1].length > 0 && parts[1].length <= digits) point = other;
  }
  const grouping = point === other ? decimal : other;
  const [whole, fraction = "", ...rest] = clean
    .split(grouping)
    .join("")
    .split(point ?? grouping);
  if (rest.length || !/^\d*$/.test(whole) || !/^\d*$/.test(fraction)) return null;
  if ((whole === "" && fraction === "") || fraction.length > digits) return null;
  const minor = Number(whole || "0") * 10 ** digits + Number(fraction.padEnd(digits, "0"));
  return Number.isSafeInteger(minor) ? minor : null;
}

export function planText(amount: number, currency: string): string {
  return (amount < 0 ? "-" : "") + formatAmountInput(amount, currency);
}

export function readPlan(text: string, currency: string): number | null {
  const clean = text.trim();
  if (!clean) return 0;
  const negative = /^[-−]/.test(clean);
  const amount = parseAmount(negative ? clean.slice(1) : clean, currency);
  return negative && amount !== null ? -amount : amount;
}

// ---------------------------------------------------------------- ISO dates

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function utc(date: string): Date {
  return new Date(`${date.length === 7 ? `${date}-01` : date}T00:00:00Z`);
}

function isoDate(date: Date): string {
  if (!timeZone) return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  let fmt = dateFormats.get("iso");
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone });
    dateFormats.set("iso", fmt);
  }
  const formatted = fmt.format(date);
  if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
  if (typeof fmt.formatToParts === "function") {
    const parts = fmt.formatToParts(date);
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function today(now: Date = new Date()): string {
  return isoDate(now);
}

export function currentMonth(now: Date = new Date()): string {
  return isoDate(now).slice(0, 7);
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) + n;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

export function firstDay(month: string): string {
  return `${month}-01`;
}

export function lastDay(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}

export function addDays(date: string, n: number): string {
  const d = utc(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Local-calendar Date for iOS DateTimePicker (avoids UTC midnight day shift). */
export function pickerDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

export function fromPickerDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ---------------------------------------------------------------- display dates

export function formatDate(date: string, now: Date = new Date()): string {
  const sameYear = date.slice(0, 4) === today(now).slice(0, 4);
  return dateFormat(sameYear ? "day" : "day-year", {
    day: "numeric",
    month: "short",
    year: sameYear ? undefined : "numeric",
    timeZone: "UTC",
  }).format(utc(date));
}

export function shortDate(date: string, todayIso: string): string {
  if (date > addDays(todayIso, -300) && date < addDays(todayIso, 300)) {
    return dateFormat("short-day", { day: "numeric", month: "short", timeZone: "UTC" }).format(utc(date));
  }
  return formatDate(date);
}

export function formatDayHeading(date: string, now: Date = new Date()): string {
  if (date === today(now)) return "Today";
  if (date === addDays(today(now), -1)) return "Yesterday";
  const sameYear = date.slice(0, 4) === today(now).slice(0, 4);
  return dateFormat(sameYear ? "weekday" : "weekday-year", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: sameYear ? undefined : "numeric",
    timeZone: "UTC",
  })
    .format(utc(date))
    .replace(",", "");
}

export function formatMonth(month: string): string {
  return dateFormat("month", { month: "long", year: "numeric", timeZone: "UTC" }).format(utc(month));
}

export function formatMonthName(month: string): string {
  return dateFormat("month-only", { month: "long", timeZone: "UTC" }).format(utc(month));
}

export function formatMonthShort(monthOrDate: string): string {
  return dateFormat("month-short", { month: "short", timeZone: "UTC" }).format(utc(monthOrDate.slice(0, 7)));
}

export function formatMonthTick(monthOrDate: string, withYear = false): string {
  const year = withYear || monthOrDate.slice(5, 7) === "01";
  return dateFormat(year ? "tick-year" : "tick", {
    month: "short",
    year: year ? "numeric" : undefined,
    timeZone: "UTC",
  }).format(utc(monthOrDate.slice(0, 7)));
}

export function formatLongDay(date: string): string {
  return dateFormat("long-day", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  })
    .format(utc(date))
    .replace(",", "");
}

export function formatWeekdayNarrow(date: string): string {
  return dateFormat("weekday-narrow", { weekday: "narrow", timeZone: "UTC" }).format(utc(date));
}

export function formatDateTime(iso: string): string {
  return dateFormat("datetime", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(iso));
}

export function formatTime(iso: string): string {
  return dateFormat("time", { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(iso));
}

export function formatDayTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  return `${formatDate(isoDate(then), now)} ${formatTime(iso)}`;
}

function formatRelativeUnit(value: number, unit: "minute" | "hour" | "day"): string {
  if (typeof Intl.RelativeTimeFormat === "function") {
    let fmt = relativeFormats.get("short");
    if (!fmt) {
      try {
        fmt = new Intl.RelativeTimeFormat(englishLocale(), { numeric: "auto", style: "short" });
        relativeFormats.set("short", fmt);
      } catch {
        fmt = undefined;
      }
    }
    if (fmt) return fmt.format(value, unit);
  }
  if (unit === "day") {
    if (value === 0) return "today";
    if (value === -1) return "yesterday";
    if (value === 1) return "tomorrow";
  }
  const abs = Math.abs(value);
  const label =
    unit === "minute" ? "min" : unit === "hour" ? "hr" : abs === 1 ? "day" : "days";
  return value < 0 ? `${abs} ${label} ago` : `in ${abs} ${label}`;
}

export function formatRelative(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  const seconds = Math.round((then.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return "just now";
  if (abs < 3600) return formatRelativeUnit(Math.round(seconds / 60), "minute");
  if (abs < 6 * 3600) return formatRelativeUnit(Math.round(seconds / 3600), "hour");
  const days = Math.round((utc(isoDate(then)).getTime() - utc(isoDate(now)).getTime()) / 86_400_000);
  if (days === 0) return formatRelativeUnit(Math.round(seconds / 3600), "hour");
  if (Math.abs(days) <= 7) return formatRelativeUnit(days, "day");
  return formatDate(isoDate(then), now);
}

export function inDaysLabel(date: string, todayIso: string): string {
  const n = Math.round((utc(date).getTime() - utc(todayIso).getTime()) / 86_400_000);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n < 0) return `${-n} days ago`;
  return `In ${n} days`;
}

// ---------------------------------------------------------------- recurrence (pure copy of money/src/shared/recurrence.ts)

const CADENCE_MONTHS = { monthly: 1, quarterly: 3, yearly: 12 } as const;
const WEEK_MS = 7 * 86_400_000;

export function renewalAt(anchor: string, cadence: Cadence, index: number): string {
  const date = new Date(anchor);
  if (cadence === "weekly") {
    date.setUTCDate(date.getUTCDate() + 7 * index);
  } else {
    const day = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() + CADENCE_MONTHS[cadence] * index + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
  }
  return date.toISOString().split("T")[0];
}

function firstRenewalIndex(anchor: string, cadence: Cadence, from: string): number {
  if (from <= anchor) return 0;
  if (cadence === "weekly") return Math.ceil((Date.parse(from) - Date.parse(anchor)) / WEEK_MS);
  const start = new Date(anchor);
  const end = new Date(from);
  const distance = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  const index = Math.floor(distance / CADENCE_MONTHS[cadence]);
  return renewalAt(anchor, cadence, index) < from ? index + 1 : index;
}

export function renewalDates(anchor: string, cadence: Cadence, from: string, to: string): string[] {
  const dates: string[] = [];
  for (let index = firstRenewalIndex(anchor, cadence, from); ; index++) {
    const date = renewalAt(anchor, cadence, index);
    if (date > to || date.length > 10) return dates;
    dates.push(date);
  }
}

// ---------------------------------------------------------------- server text localisation

const STORED_CURRENCIES = [
  "EUR", "USD", "GBP", "CHF", "JPY", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "CAD", "AUD",
];

let storedAmount: { pattern: RegExp; currencies: Map<string, string> } | null = null;

export function localiseAmounts(text: string): string {
  if (!storedAmount) {
    const currencies = new Map<string, string>();
    for (const currency of STORED_CURRENCIES) {
      // Avoid Intl.NumberFormat.prototype.formatToParts (absent in Hermes iOS ICU).
      const prefix = new Intl.NumberFormat("en", { style: "currency", currency })
        .format(1)
        .replace(/[\d.,\s\u00a0]/g, "");
      if (prefix) currencies.set(prefix, currency);
    }
    const symbols = [...currencies.keys()]
      .sort((a, b) => b.length - a.length)
      .map((s) => s.replace(/[$^*+?.()|[\]{}\\]/g, "\\$&"));
    storedAmount = {
      pattern: new RegExp(
        `([−-]?)(${symbols.join("|")})[\\s\\u00a0]?(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?)(?![\\d.,]*\\d)`,
        "g",
      ),
      currencies,
    };
  }
  const { pattern, currencies } = storedAmount;
  return text.replace(pattern, (whole, sign: string, symbol: string, n: string) => {
    const currency = currencies.get(symbol);
    if (!currency) return whole;
    const digits = currencyDigits(currency);
    const [int, frac = ""] = n.replace(/,/g, "").split(".");
    if (frac.length > digits) return whole;
    const minor = Number(int) * 10 ** digits + Number(frac.padEnd(digits, "0") || 0);
    return formatMoney(sign ? -minor : minor, currency);
  });
}

export const CURRENCIES = [
  "EUR", "USD", "GBP", "CHF", "SEK", "NOK", "DKK", "ISK", "PLN", "CZK", "HUF",
  "RON", "BGN", "TRY", "JPY", "CNY", "HKD", "SGD", "KRW", "INR", "IDR", "MYR",
  "PHP", "THB", "AUD", "NZD", "CAD", "MXN", "BRL", "ILS", "ZAR",
] as const;

import { dayLabel, fromIsoDay, longDay, sameDay } from "../lib/calendar";
import type { Transaction } from "./transport";

export function transactionDay(date: string, now = Date.now()) {
  const day = fromIsoDay(date);
  if (sameDay(day, now)) return "Today";
  if (new Date(day).getFullYear() === new Date(now).getFullYear()) return longDay(day);
  return dayLabel(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** When a holding was last valued, short enough to stand in a row and mid-sentence: "today", "25 Dec". */
export function valuedDay(date: string, now = Date.now()) {
  const day = fromIsoDay(date);
  if (sameDay(day, now)) return "today";
  const year = new Date(day).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
  return dayLabel(day, { day: "numeric", month: "short", year });
}

export function amountText({ amount, currency }: Transaction) {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency, signDisplay: "exceptZero" });
  const units = amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2);
  return format.format(units).replace(/^-/, "−");
}

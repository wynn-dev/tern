import { dayLabel, fromIsoDay, longDay, sameDay } from "../lib/calendar";
import type { Transaction } from "./transport";

export function transactionDay(date: string, now = Date.now()) {
  const day = fromIsoDay(date);
  if (sameDay(day, now)) return "Today";
  if (new Date(day).getFullYear() === new Date(now).getFullYear()) return longDay(day);
  return dayLabel(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export function amountText({ amount, currency }: Transaction) {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency, signDisplay: "exceptZero" });
  const units = amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2);
  return format.format(units).replace(/^-/, "−");
}

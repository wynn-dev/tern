import { describe, expect, it } from "bun:test";
import {
  addDays,
  addMonths,
  currencyDigits,
  firstDay,
  formatAmountInput,
  formatDate,
  formatLeft,
  formatMoney,
  formatPercent,
  formatRelative,
  fromPickerDate,
  inDaysLabel,
  lastDay,
  localiseAmounts,
  parseAmount,
  pickerDate,
  planText,
  readPlan,
  renewalDates,
  setInsightsLocale,
  setInsightsTimeZone,
  splitAmount,
} from "./format";

describe("insights format", () => {
  it("formats currencies with locale, minus sign and decimal scale", () => {
    setInsightsLocale("en-GB");
    setInsightsTimeZone("UTC");
    expect(currencyDigits("GBP")).toBe(2);
    expect(currencyDigits("JPY")).toBe(0);
    expect(formatMoney(12345, "GBP")).toBe("£123.45");
    expect(formatMoney(-12345, "GBP")).toBe("−£123.45");
    expect(formatMoney(12345, "GBP", { signed: true })).toBe("+£123.45");
    expect(formatMoney(-12345, "GBP", { signed: true })).toBe("−£123.45");
    expect(formatMoney(0, "GBP", { signed: true })).toBe("£0.00");
    expect(formatMoney(71798, "EUR", { signed: true })).toBe("+€717.98");
    expect(formatMoney(150000, "EUR", { compact: true, signed: true })).toBe("+€1.5k");
    expect(formatMoney(500, "JPY")).toContain("500");
    expect(formatLeft(-450, "GBP")).toBe("£4.50 over");
    expect(formatLeft(450, "GBP")).toBe("£4.50");
    expect(formatPercent(0.246, { signed: true })).toBe("+25%");
    expect(formatPercent(-0.246, { signed: true })).toBe("−25%");
    expect(formatPercent(0, { signed: true })).toBe("0%");
  });

  it("parses and formats decimal amounts safely", () => {
    expect(formatAmountInput(1250, "GBP")).toBe("12.50");
    expect(parseAmount("12.50", "GBP")).toBe(1250);
    expect(parseAmount("12,50", "EUR")).toBe(1250);
    expect(parseAmount("500", "JPY")).toBe(500);
    expect(parseAmount("abc", "GBP")).toBeNull();
    expect(planText(0, "GBP")).toBe("0.00");
    expect(readPlan("", "GBP")).toBe(0);
    expect(readPlan("250.50", "GBP")).toBe(25050);
  });

  it("handles month/day arithmetic and picker dates without UTC drift", () => {
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(firstDay("2026-02")).toBe("2026-02-01");
    expect(lastDay("2024-02")).toBe("2024-02-29");
    expect(lastDay("2026-02")).toBe("2026-02-28");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(fromPickerDate(pickerDate("2026-07-15"))).toBe("2026-07-15");
    expect(inDaysLabel("2026-05-10", "2026-05-10")).toBe("Today");
    expect(inDaysLabel("2026-05-11", "2026-05-10")).toBe("Tomorrow");
    expect(inDaysLabel("2026-05-14", "2026-05-10")).toBe("In 4 days");
    expect(formatDate("2026-05-14", new Date("2026-05-10T12:00:00Z"))).not.toContain("·");
  });

  it("computes recurrence dates with month-end clamping", () => {
    const dates = renewalDates("2026-01-31", "monthly", "2026-01-01", "2026-04-30");
    expect(dates).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    const weekly = renewalDates("2026-05-01", "weekly", "2026-05-01", "2026-05-16");
    expect(weekly).toEqual(["2026-05-01", "2026-05-08", "2026-05-15"]);
  });

  it("formats compact chart axis amounts reliably without Intl notation:compact", () => {
    setInsightsLocale("en-GB");
    expect(formatMoney(2727070, "EUR", { compact: true })).toBe("€27.3k");
    expect(formatMoney(600000, "EUR", { compact: true })).toBe("€6k");
    expect(formatMoney(-300000, "EUR", { compact: true })).toBe("−€3k");
    expect(formatMoney(45000, "EUR", { compact: true })).toBe("€450");
    expect(formatMoney(125000000, "USD", { compact: true })).toBe("US$1.3M");
    expect(
      formatRelative("2026-12-20T14:00:00Z", new Date("2026-12-20T14:05:00Z")),
    ).toContain("5");
  });

  it("localises server-formatted currency amounts into the active locale", () => {
    setInsightsLocale("de-DE");
    expect(localiseAmounts("Moved €1,234.50 from Groceries")).toContain("1.234,50");
    setInsightsLocale("en-GB");
  });

  it("sets a figure's fraction apart in any locale and leaves whole-unit currencies alone", () => {
    setInsightsLocale("en-GB");
    expect(splitAmount(formatMoney(485618, "EUR"), "EUR")).toEqual(["€4,856", ".18", ""]);
    expect(splitAmount(formatMoney(-485618, "GBP"), "GBP")).toEqual(["−£4,856", ".18", ""]);
    expect(splitAmount(formatMoney(123400, "EUR", { whole: true }), "EUR")).toEqual(["€1,234", "", ""]);
    expect(splitAmount(formatMoney(500, "JPY"), "JPY")).toEqual([formatMoney(500, "JPY"), "", ""]);
    expect(splitAmount("—", "EUR")).toEqual(["—", "", ""]);
    setInsightsLocale("de-DE");
    const de = formatMoney(485618, "EUR");
    const [whole, fraction, suffix] = splitAmount(de, "EUR");
    expect(fraction).toBe(",18");
    expect(`${whole}${fraction}${suffix}`).toBe(de);
    setInsightsLocale("en-GB");
  });
});

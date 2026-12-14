// What the server and the web app share about Schwab's files: telling the
// two apart from their first lines, and what an import of them answers.
import type { AccountValue } from "./types"

/**
 * Every row imported from Schwab's transactions file has an importedId that
 * starts with this; an account with such rows is fed by Schwab's files.
 */
export const SCHWAB_ID_PREFIX = "schwab:"

export type SchwabFileKind = "positions" | "transactions"

export type SchwabFiles = {
  /** Schwab's Positions CSV (Accounts › Positions › Export), as text. */
  positions?: string
  /** Schwab's Transactions CSV (Accounts › History › Export), as text. */
  transactions?: string
}

export type SchwabImportResult = {
  /** How many holdings the positions file gave; null without one. */
  holdings: number | null
  /** The account value recorded from the positions file; null without one. */
  value: AccountValue | null
  /** Transactions added and skipped as already there (0 without a transactions file). */
  added: number
  skipped: number
  /** The Activity entry of the import. */
  change?: number
}

/**
 * Which of Schwab's two files a text is, from its first lines: the
 * transactions file has Date and Action columns, the positions file a
 * Symbol column and a market value, or a "Positions for …" title. Null for
 * anything else.
 */
export function schwabFileKind(text: string): SchwabFileKind | null {
  const head = text.replace(/^\uFEFF/, "").split(/\r?\n/, 6)
  for (const line of head) {
    const cells = line
      .split(",")
      .map((c) => c.replace(/"/g, "").trim().toLowerCase())
    if (cells.includes("date") && cells.includes("action"))
      return "transactions"
    if (
      cells.includes("symbol") &&
      cells.some((c) => /market value|mkt val/.test(c))
    )
      return "positions"
  }
  const title = head[0]?.replace(/"/g, "").trim().toLowerCase() ?? ""
  if (title.startsWith("positions")) return "positions"
  if (title.startsWith("transactions")) return "transactions"
  return null
}

// How Activity reads an entry: a short line for the log, runs of small
// entries from one source folded together, and for each transaction an entry
// touched, exactly what the entry did to it, what it was before when its
// history says so, and what changed since. Everything here is derived from
// what the change log recorded; nothing is guessed.
import type { ActivityEntry, HistoryLine } from "@/shared/activity"

/** "added 6 rules" → "Added 6 rules", leaving "MCP …" alone. */
export function capitalise(text: string): string {
  return text.replace(/^[a-z]/, (c) => c.toUpperCase())
}

const MONEY_VERB =
  /^(Added|Edited|Categorised|Uncategorised|Deleted) (.+?) (at|in|from) (.+ on \d{4}-\d{2}-\d{2}(?:\b.*)?)$/s

/**
 * The line the log shows for an entry. One transaction's entry gives its
 * amount (as the server wrote it) to the amount column and reads without it:
 * "Categorised Café Lune in Current account on 2026-12-10 as Dining out".
 * Anything else reads as the server's summary, capitalised.
 */
export function headline(
  entry: Pick<ActivityEntry, "summary" | "kind" | "count">
): {
  text: string
  amount?: string
} {
  const text = capitalise(entry.summary)
  if (entry.kind !== "transactions" || entry.count !== 1) return { text }
  const match = MONEY_VERB.exec(text)
  if (!match || !/\d/.test(match[2]) || match[2].includes(" at "))
    return { text }
  const [, verb, amount, prep, rest] = match
  const what =
    prep === "at"
      ? rest
      : prep === "from"
        ? `transfer from ${rest}`
        : `transaction in ${rest}`
  return { text: `${verb} ${what}`, amount }
}

export type LogItem =
  | { type: "entry"; entry: ActivityEntry }
  | { type: "run"; id: number; entries: ActivityEntry[] }

/**
 * Folds runs of small entries one source made in quick succession (an agent
 * categorising one transaction per call, a sync writing row by row) into one
 * item. Entries stay in order; a run needs `min` entries from the same
 * source, on the same local day, each within `gapMinutes` of the next, and
 * never swallows `keep` (the entry a link opened).
 */
export function foldRuns(
  entries: ActivityEntry[],
  {
    min = 3,
    gapMinutes = 15,
    keep,
    day = (iso: string) => iso.slice(0, 10),
  }: {
    min?: number
    gapMinutes?: number
    keep?: number
    day?: (iso: string) => string
  } = {}
): LogItem[] {
  const items: LogItem[] = []
  let run: ActivityEntry[] = []
  const flush = () => {
    if (run.length >= min)
      items.push({ type: "run", id: run[0].id, entries: run })
    else for (const entry of run) items.push({ type: "entry", entry })
    run = []
  }
  for (const entry of entries) {
    const last = run.at(-1)
    const joins =
      last !== undefined &&
      entry.id !== keep &&
      last.actor === entry.actor &&
      day(last.at) === day(entry.at) &&
      Math.abs(Date.parse(last.at) - Date.parse(entry.at)) <=
        gapMinutes * 60_000
    if (!joins) flush()
    if (entry.id === keep) items.push({ type: "entry", entry })
    else run.push(entry)
  }
  flush()
  return items
}

const COUNTED = /^(\w+) (\d+) transactions?$/

/**
 * What a run did, to follow its source's name: "categorised 18 and added 2
 * transactions" when every entry is about transactions, otherwise "made 14
 * changes" (the changes the entries hold).
 */
export function runSummary(entries: ActivityEntry[]): string {
  const verbs = new Map<string, number>()
  for (const e of entries) {
    const counted = COUNTED.exec(e.summary)
    const single =
      e.kind === "transactions" && e.count === 1
        ? /^(\w+) /.exec(e.summary)
        : null
    const verb = counted?.[1] ?? single?.[1]
    if (!verb) {
      const changes = entries.reduce((n, x) => n + x.count, 0)
      return `made ${changes} ${changes === 1 ? "change" : "changes"}`
    }
    verbs.set(
      verb.toLowerCase(),
      (verbs.get(verb.toLowerCase()) ?? 0) + (counted ? Number(counted[2]) : 1)
    )
  }
  const phrases = [...verbs].map(([verb, n]) => `${verb} ${n}`)
  const total = [...verbs.values()].reduce((a, b) => a + b, 0)
  const joined =
    phrases.length < 2
      ? phrases[0]
      : `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)}`
  return `${joined} ${total === 1 && phrases.length === 1 ? "transaction" : "transactions"}`
}

/** One part of a transaction change: "Category set to Groceries". */
export type ChangePart = {
  /** "Category", "Payee", "Date", "Amount", "Memo"…; absent for other wording. */
  field?: string
  /** The value it was set to; null when cleared; absent when not stated. */
  value?: string | null
  /** The part as logged, capitalised. */
  text: string
}

// The parts a transaction update logs, in its own words, joined by ", ".
const PART_START =
  /, (?=(?:category|payee|date|amount|received|memo|marked|moved to|made a transfer|no longer a transfer)\b)/i

/** "Category set to Shopping, memo edited" → its parts. */
export function changeParts(detail: string): ChangePart[] {
  return detail
    .split(PART_START)
    .filter(Boolean)
    .map((raw) => {
      const text = capitalise(raw.trim())
      const set = /^(Category|Payee|Date|Amount|Received) set to (.+)$/i.exec(
        text
      )
      if (set)
        return { field: capitalise(set[1].toLowerCase()), value: set[2], text }
      const cleared = /^(Category|Payee|Memo) cleared$/i.exec(text)
      if (cleared)
        return {
          field: capitalise(cleared[1].toLowerCase()),
          value: null,
          text,
        }
      const memo = /^Memo edited$/i.exec(text)
      if (memo) return { field: "Memo", text }
      const marked = /^Marked (.+)$/i.exec(text)
      if (marked) return { field: "Status", value: marked[1], text }
      return { text }
    })
}

export type RowEvidence = {
  /** What this entry did to the row; empty when it only added it. */
  did: (ChangePart & {
    /** The value before, when an earlier line in its history set it; null when it was cleared. */
    was?: string | null
  })[]
  /** This entry added the row. */
  added: boolean
  /** Changes made to the row after this entry, oldest first. */
  later: HistoryLine[]
}

/**
 * What entry `batch` did to one transaction, from the transaction's history
 * (oldest first): its own lines, each part's earlier value where an earlier
 * line recorded one, and every line written since.
 */
export function rowEvidence(
  history: HistoryLine[],
  batch: number
): RowEvidence {
  const mine = history.filter((l) => l.batch === batch)
  const first = mine[0]
  const before = first ? history.filter((l) => l.id < first.id) : []
  const last = mine.at(-1)
  const later = last
    ? history.filter((l) => l.id > last.id && l.batch !== batch)
    : []
  const did: RowEvidence["did"] = []
  let added = false
  for (const line of mine) {
    if (line.text === "Added") {
      added = true
      continue
    }
    for (const part of changeParts(line.text)) {
      const earlier =
        part.field && part.value !== undefined
          ? before
              .flatMap((l) => changeParts(l.text))
              .filter((p) => p.field === part.field && p.value !== undefined)
              .at(-1)
          : undefined
      did.push(earlier ? { ...part, was: earlier.value } : part)
    }
  }
  return { did, added, later }
}

/** The budget months ("2026-12") a budget entry's lines name, in order. */
export function budgetMonths(lines: string[]): string[] {
  const months = new Set<string>()
  for (const line of lines)
    for (const m of line.matchAll(/\bin (\d{4}-(?:0[1-9]|1[0-2]))\b/g))
      months.add(m[1])
  return [...months]
}

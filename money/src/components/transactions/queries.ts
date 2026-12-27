// Transactions' queries and the person's edits: optimistic where the table
// shows the result at once, rolled back with an error toast on failure, and
// followed by a refetch of everything the edit moves (balances, budget,
// reports, Activity).
import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import { toast } from "sonner"
import { ApiError, api } from "@/lib/api"
import { dropDraft } from "./drafts"
import { nextOffset } from "./ledger"
import { payeeText } from "./parts"
import { deletionCheck } from "@/shared/deletion"
import type { InfiniteData, QueryClient } from "@tanstack/react-query"
import type { HistoryLine } from "@/shared/activity"
import type { CsvPreview } from "@/shared/import"
import type {
  CsvMapping,
  ImportResult,
  NewTransaction,
  Transaction,
  TransactionFilter,
  TransactionPage,
  TransactionPatch,
} from "@/shared/types"

export const PAGE_SIZE = 200

export function qs(params: object): string {
  const entries = Object.entries(params).filter(
    ([, v]) =>
      v !== undefined &&
      v !== "" &&
      v !== false &&
      !(Array.isArray(v) && v.length === 0)
  )
  return entries.length
    ? "?" +
        new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()
    : ""
}

const readEntry = (id: number) =>
  api<TransactionPage>(
    `/transactions${qs({ transactionId: id, limit: 1 })}`
  ).then((page) => page.items[0] ?? null)

let calling = 0
const queued: (() => void)[] = []

/**
 * Makes one call for each of `items`, at most eight at a time however often
 * this runs at once, as Tern closes Money at 32.
 */
const eachOf = <T, R>(items: T[], call: (item: T) => Promise<R>) =>
  Promise.all(
    items.map(async (item) => {
      if (calling < 8) calling++
      else await new Promise<void>((go) => queued.push(go))
      try {
        return await call(item)
      } finally {
        // the next one takes this one's place
        const next = queued.shift()
        if (next) next()
        else calling--
      }
    })
  )

/**
 * Entries as they are saved now, null for one that is gone. Once `signal` says
 * nobody waits for them, or one can't be read, no more reads start.
 */
export function readEntries(ids: number[], signal?: AbortSignal) {
  let failed = false
  return eachOf(ids, async (id) => {
    if (failed || signal?.aborted) throw new Error("No longer needed.")
    try {
      return await readEntry(id)
    } catch (error) {
      failed = true
      throw error
    }
  })
}

export const transactionQueries = {
  list: (filter: TransactionFilter) =>
    infiniteQueryOptions({
      queryKey: ["transactions", "list", filter],
      queryFn: ({ pageParam }) =>
        api<TransactionPage>(
          `/transactions${qs({ ...filter, limit: PAGE_SIZE, offset: pageParam })}`
        ),
      initialPageParam: 0,
      getNextPageParam: (last, pages, offset) =>
        nextOffset(last, pages, offset, filter.uncategorized),
      // Another filter replaces the rows once it has its own, without a blank between.
      placeholderData: keepPreviousData,
    }),
  /** One entry whatever the list's filters are, or null once it is deleted. */
  entry: (id: number) =>
    queryOptions({
      queryKey: ["transactions", "entry", id],
      queryFn: () => readEntry(id),
    }),
  /** How many on-budget transactions still need a category. */
  uncategorized: (accountId?: number) =>
    queryOptions({
      queryKey: ["transactions", "uncategorized", accountId ?? null],
      queryFn: () =>
        api<TransactionPage>(
          `/transactions${qs({ uncategorized: true, accountId, limit: 1 })}`
        ).then((page) => page.total),
    }),
  /** The payee's most recent transaction, for its last-used category. */
  lastForPayee: (payeeId: number | null) =>
    queryOptions({
      queryKey: ["transactions", "payee-last", payeeId],
      queryFn: () =>
        api<TransactionPage>(`/transactions${qs({ payeeId, limit: 1 })}`).then(
          (page) => page.items[0] ?? null
        ),
      enabled: payeeId !== null,
    }),
  history: (id: number) =>
    queryOptions({
      queryKey: ["activity", "history", id],
      queryFn: () => api<HistoryLine[]>(`/activity/transactions/${id}`),
    }),
  convert: (amount: number, from: string, to: string, date: string) =>
    queryOptions({
      queryKey: ["fx", "convert", amount, from, to, date],
      queryFn: () =>
        api<{ amount: number | null }>(
          `/fx/convert${qs({ amount, from, to, date })}`
        ).then((r) => r.amount),
      staleTime: Infinity,
    }),
}

/** Everything a change to transactions can move. */
export function invalidateAfterEdit(client: QueryClient) {
  for (const key of [
    "transactions",
    "accounts",
    "budget",
    "reports",
    "activity",
    "payees",
    "subscriptions",
    "attention",
  ])
    void client.invalidateQueries({ queryKey: [key] })
}

type ListData = InfiniteData<TransactionPage, number>

/** Applies `fn` to every loaded row of every transactions list; returns how to undo it. */
function patchLists(
  client: QueryClient,
  fn: (t: Transaction) => Transaction | null
): () => void {
  const saved = client.getQueriesData<ListData>({
    queryKey: ["transactions", "list"],
  })
  for (const [key, data] of saved) {
    if (!data) continue
    const pages = data.pages.map((page) => ({
      ...page,
      items: page.items.flatMap((t) => fn(t) ?? []),
    }))
    // Rows taken out leave the total too, or paging would ask for rows that aren't there.
    const removed =
      data.pages.reduce((n, p) => n + p.items.length, 0) -
      pages.reduce((n, p) => n + p.items.length, 0)
    client.setQueryData<ListData>(key, {
      ...data,
      pages: pages.map((page) => ({ ...page, total: page.total - removed })),
    })
  }
  return () => {
    for (const [key, data] of saved) client.setQueryData(key, data)
  }
}

/** Puts rows the server just returned in every loaded list and the open entry. */
function showSaved(client: QueryClient, saved: Transaction[]) {
  const byId = new Map(saved.map((t) => [t.id, t]))
  for (const t of saved)
    client.setQueryData(transactionQueries.entry(t.id).queryKey, t)
  patchLists(client, (t) => {
    const fresh = byId.get(t.id)
    // A fresh row lacks the running balance only the list computes.
    return fresh ? { ...fresh, balance: t.balance } : t
  })
}

/** What a save is checked against, in the server's own write: these values, always all of them. */
const expected = (t: Transaction) => ({
  accountId: t.accountId,
  date: t.date,
  amount: t.amount,
  notes: t.notes,
  status: t.status,
  categoryId: t.categoryId,
  payeeId: t.payeeId,
  transferId: t.transferId,
  transferAccountId: t.transferAccountId,
  transferAmount: t.transferAmount,
})

/**
 * Changes one entry as long as it still is what `from` says where the change
 * matters; otherwise nothing is written and `entryNow` reads the refusal.
 */
const patchFrom = (from: Transaction, patch: TransactionPatch) =>
  api<Transaction>(`/transactions/${from.id}`, {
    method: "PATCH",
    body: { ...patch, expected: expected(from) },
  })

/** The entry as it is now, when a save was refused because it had changed. */
export function entryNow(error: unknown) {
  return error instanceof ApiError && error.status === 409 && error.current
    ? (error.current as Transaction)
    : undefined
}

let lastUndo: (() => void) | undefined

/** Says what was done, with an Undo that Z also runs, once. */
function offerUndo(message: string, undo: () => void) {
  const once = () => {
    if (lastUndo === once) lastUndo = undefined
    toast.dismiss(id)
    undo()
  }
  const id = toast(message, { action: { label: "Undo", onClick: once } })
  lastUndo = once
}

/** Undoes the last thing a toast offered to; false when there is nothing. */
export function undoLast() {
  const undo = lastUndo
  undo?.()
  return !!undo
}

function errorToast(error: Error, retry: () => void) {
  toast.error(error.message || "That didn't save.", {
    action: { label: "Retry", onClick: retry },
  })
}

function changedToast(now: Transaction) {
  toast.error(
    `${payeeText(now) || "This entry"} changed elsewhere, so it was left as it is now.`
  )
}

/** Only advance to the next entry once the server confirms the edit. */
export function useUpdateTransactions() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      ids: number[]
      patch: TransactionPatch
      /** Keep reviewed rows in place until the person leaves this view. */
      keep?: boolean
      /** One entry, as it was when its change was picked. */
      from?: Transaction
    }) =>
      input.from
        ? patchFrom(input.from, input.patch).then((t) => [t])
        : api<Transaction[]>("/transactions", {
            method: "PATCH",
            body: { ids: input.ids, patch: input.patch },
          }),
    onMutate: () =>
      client.cancelQueries({ queryKey: ["transactions", "list"] }),
    onSuccess: (updated) => {
      showSaved(client, updated)
    },
    onError: (error) => {
      const now = entryNow(error)
      if (now) showSaved(client, [now])
    },
    onSettled: (_data, _error, input) => {
      if (!input.keep) return invalidateAfterEdit(client)
      for (const key of [
        "accounts",
        "budget",
        "reports",
        "activity",
        "subscriptions",
        "attention",
      ])
        void client.invalidateQueries({ queryKey: [key] })
      void client.invalidateQueries({
        queryKey: ["transactions"],
        refetchType: "none",
      })
      void client.invalidateQueries({
        queryKey: ["transactions", "uncategorized"],
      })
    },
  })
}

/**
 * Files entries under a category at once, with an Undo that gives each back the
 * one it had. For a pick that is the whole edit; one made while an entry has an
 * unsaved edit goes into that instead.
 */
export function useCategorise() {
  const client = useQueryClient()
  const update = useUpdateTransactions()
  const restore = useMutation({
    mutationFn: async ({
      rows,
      saved,
    }: {
      rows: Transaction[]
      saved: Transaction[]
    }) => {
      if (rows.length === 1)
        return [await patchFrom(saved[0], { categoryId: rows[0].categoryId })]
      const before = new Map<number | null, Transaction[]>()
      for (const t of rows)
        before.set(t.categoryId, [...(before.get(t.categoryId) ?? []), t])
      return (
        await eachOf([...before], ([categoryId, had]) =>
          api<Transaction[]>("/transactions", {
            method: "PATCH",
            body: { ids: had.map((t) => t.id), patch: { categoryId } },
          })
        )
      ).flat()
    },
    onSuccess: (saved) => showSaved(client, saved),
    onError: (error, input) => {
      const now = entryNow(error)
      if (now) changedToast(now)
      else errorToast(error, () => restore.mutate(input))
    },
    onSettled: () => invalidateAfterEdit(client),
  })
  return {
    isPending: update.isPending,
    /** `keep`: leave rows that no longer match where they are, dimmed. */
    categorise(rows: Transaction[], categoryId: number | null, keep = false) {
      const again = () =>
        update.mutate(
          {
            ids: rows.map((t) => t.id),
            patch: { categoryId },
            keep,
            from: rows.length === 1 ? rows[0] : undefined,
          },
          {
            onError: (error) => {
              const now = entryNow(error)
              if (now) changedToast(now)
              else errorToast(error, again)
            },
            onSuccess: (saved) => {
              const to = saved[0]?.categoryName ?? "Uncategorised"
              offerUndo(
                rows.length === 1
                  ? `${payeeText(rows[0]) || "Entry"} is now ${to}`
                  : `${rows.length} entries are now ${to}`,
                () => restore.mutate({ rows, saved })
              )
            },
          }
        )
      again()
    },
  }
}

/**
 * Links two transactions as one transfer, with "Linked as a transfer · Undo".
 * Linking clears their payees (and categories, as transfers have none); Undo
 * unlinks them and puts back what each row had. Every step of it can run
 * again, so Retry repeats the whole undo.
 */
export function useLinkTransfer() {
  const client = useQueryClient()
  const unlink = useMutation({
    mutationFn: async (rows: [Transaction, Transaction]) => {
      for (const [i, t] of rows.entries())
        await api<Transaction>(`/transactions/${t.id}`, {
          method: "PATCH",
          body: {
            ...(i === 0 ? { transferAccountId: null } : {}),
            payeeId: t.payeeId,
            categoryId: t.categoryId,
          },
        })
    },
    onError: (error, rows) => errorToast(error, () => unlink.mutate(rows)),
    onSettled: () => invalidateAfterEdit(client),
  })
  const mutation = useMutation({
    mutationFn: (rows: [Transaction, Transaction]) =>
      api<[Transaction, Transaction][]>("/transactions/link", {
        method: "POST",
        body: { pairs: [rows.map((t) => t.id)] },
      }),
    onError: (error, rows) => errorToast(error, () => mutation.mutate(rows)),
    onSuccess: (_linked, rows) => {
      offerUndo("Linked as a transfer", () => unlink.mutate(rows))
    },
    onSettled: () => invalidateAfterEdit(client),
  })
  return mutation
}

/** What a refused delete says; undefined when the failure was something else. */
function notDeleted(error: unknown) {
  if (!(error instanceof ApiError)) return
  if (error.status === 409)
    return "Something here changed elsewhere, so nothing was deleted."
  if (error.status === 404)
    return "An entry was already deleted, so nothing more was."
}

/**
 * Deletes at once, as long as the entries and the transfer legs that go with
 * them still are what the dialog had: the server checks that in the delete's
 * own write, and otherwise deletes nothing. `again`, what `restorable` made of
 * the rows, puts them back from the toast's Undo; without it the dialog has
 * said there is none.
 */
export function useDeleteTransactions() {
  const client = useQueryClient()
  const restore = useMutation({
    mutationFn: (again: NewTransaction[]) =>
      api<Transaction[]>("/transactions", { method: "POST", body: again }),
    // Retry only when Tern says nothing was sent: otherwise the entries may be
    // back already, and adding them again would make a second copy.
    onError: (error, again) => {
      if (error instanceof ApiError && error.unsent)
        errorToast(error, () => restore.mutate(again))
      else
        toast.error(error.message || "Couldn’t confirm Undo. Check the list.")
    },
    onSettled: () => invalidateAfterEdit(client),
  })
  type Deletion = {
    rows: Transaction[]
    /** The other legs that go too, as the dialog had them. */
    legs: Transaction[]
    again: NewTransaction[] | null
  }
  const mutation = useMutation({
    mutationFn: ({ rows, legs }: Deletion) =>
      api<void>("/transactions", {
        method: "DELETE",
        body: {
          ids: rows.map((t) => t.id),
          expected: deletionCheck([...rows, ...legs]),
        },
      }),
    onMutate: async ({ rows }) => {
      await client.cancelQueries({ queryKey: ["transactions", "list"] })
      // A transfer florin made goes as a whole; a leg of its own stays.
      const gone = new Set(
        rows.flatMap((t) =>
          t.transferId && !t.transferKept ? [t.id, t.transferId] : [t.id]
        )
      )
      return {
        rollback: patchLists(client, (t) => (gone.has(t.id) ? null : t)),
      }
    },
    onError: (error, input, context) => {
      context?.rollback()
      const refused = notDeleted(error)
      if (refused) toast.error(refused)
      else errorToast(error, () => mutation.mutate(input))
    },
    onSuccess: (_data, { rows, again }) => {
      for (const t of rows) dropDraft(t.id)
      const said =
        rows.length === 1
          ? "Deleted 1 transaction"
          : `Deleted ${rows.length} transactions`
      if (again) offerUndo(said, () => restore.mutate(again))
      else toast(said)
    },
    onSettled: () => invalidateAfterEdit(client),
  })
  return mutation
}

/** Adds a transaction, or saves changes to one as it was `from`. */
export function useSaveTransaction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (
      input:
        | { from: Transaction; patch: TransactionPatch }
        | { from?: undefined; create: NewTransaction }
    ) =>
      input.from
        ? patchFrom(input.from, input.patch)
        : api<Transaction>("/transactions", {
            method: "POST",
            body: input.create,
          }),
    onSuccess: (saved) => showSaved(client, [saved]),
    onSettled: () => invalidateAfterEdit(client),
  })
}

export async function undoImport(change: number) {
  const ids: number[] = []
  for (let offset = 0, total = Infinity; offset < total;) {
    const page = await api<TransactionPage>(
      `/transactions${qs({ change, limit: PAGE_SIZE, offset })}`
    )
    if (!page.items.length) break
    for (const row of page.items) {
      if (row.createdInChange === true) ids.push(row.id)
    }
    offset += page.items.length
    total = page.total
  }
  for (let offset = 0; offset < ids.length; offset += PAGE_SIZE) {
    await api<void>("/transactions", {
      method: "DELETE",
      body: { ids: ids.slice(offset, offset + PAGE_SIZE) },
    })
  }
}

export function previewCsv(
  accountId: number,
  csv: string,
  mapping?: CsvMapping
) {
  return api<CsvPreview>(`/accounts/${accountId}/import-preview`, {
    method: "POST",
    body: { csv, mapping },
  })
}

export function importCsv(
  accountId: number,
  csv: string,
  mapping: CsvMapping,
  fileName: string
) {
  return api<ImportResult>(`/accounts/${accountId}/import`, {
    method: "POST",
    body: { csv, mapping, fileName },
  })
}

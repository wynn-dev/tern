// Transactions' queries and the person's edits: optimistic where the table
// shows the result at once, rolled back with an error toast on failure, and
// followed by a refetch of everything the edit moves (balances, budget,
// reports, Activity).
import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import { toast } from "sonner"
import { api } from "@/lib/api"
import { nextOffset } from "./ledger"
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

function errorToast(error: Error, retry: () => void) {
  toast.error(error.message || "That didn't save.", {
    action: { label: "Retry", onClick: retry },
  })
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
    }) =>
      api<Transaction[]>("/transactions", {
        method: "PATCH",
        body: { ids: input.ids, patch: input.patch },
      }),
    onMutate: () =>
      client.cancelQueries({ queryKey: ["transactions", "list"] }),
    onSuccess: (updated) => {
      const byId = new Map(updated.map((t) => [t.id, t]))
      patchLists(client, (t) => {
        const fresh = byId.get(t.id)
        // A fresh row lacks the running balance only the list computes.
        return fresh ? { ...fresh, balance: t.balance } : t
      })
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
 * What re-creates a deleted transaction, bank fields included so a later sync
 * still skips it. A transfer whose other leg stayed comes back as a plain row,
 * linked again afterwards; one florin made comes back with its other leg.
 */
function recreate(t: Transaction): NewTransaction {
  const made = t.transferId !== null && !t.transferKept
  return {
    accountId: t.accountId,
    date: t.date,
    amount: t.amount,
    payeeId: t.transferId ? undefined : t.payeeId,
    categoryId: t.categoryId,
    notes: t.notes,
    status: t.status,
    transferAccountId: made ? (t.transferAccountId ?? undefined) : undefined,
    transferAmount: made ? (t.transferAmount ?? undefined) : undefined,
    importedId: t.importedId,
    importedPayee: t.importedPayee,
    bookedDate: t.bookedDate,
  }
}

/** Re-creates deleted transactions, linking again the transfers whose other leg stayed (or came back too). */
async function restoreRows(rows: Transaction[]): Promise<void> {
  const created = await api<Transaction[]>("/transactions", {
    method: "POST",
    body: rows.map(recreate),
  })
  const now = new Map(rows.map((t, i) => [t.id, created[i].id]))
  const pairs: [number, number][] = []
  const linked = new Set<number>()
  rows.forEach((t, i) => {
    if (!t.transferId || !t.transferKept || linked.has(t.id)) return
    linked.add(t.transferId)
    pairs.push([created[i].id, now.get(t.transferId) ?? t.transferId])
  })
  if (pairs.length)
    await api("/transactions/link", { method: "POST", body: { pairs } })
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
      toast("Linked as a transfer", {
        action: { label: "Undo", onClick: () => unlink.mutate(rows) },
      })
    },
    onSettled: () => invalidateAfterEdit(client),
  })
  return mutation
}

/** Deletes at once, with "Deleted 3 transactions · Undo" re-creating them. */
export function useDeleteTransactions() {
  const client = useQueryClient()
  const restore = useMutation({
    mutationFn: restoreRows,
    onError: (error, rows) => errorToast(error, () => restore.mutate(rows)),
    onSettled: () => invalidateAfterEdit(client),
  })
  const mutation = useMutation({
    mutationFn: (rows: Transaction[]) =>
      api<void>("/transactions", {
        method: "DELETE",
        body: { ids: rows.map((t) => t.id) },
      }),
    onMutate: async (rows) => {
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
    onError: (error, rows, context) => {
      context?.rollback()
      errorToast(error, () => mutation.mutate(rows))
    },
    onSuccess: (_data, rows) => {
      // Deleting a leg of a transfer florin made deletes both; re-create each such transfer once.
      const seen = new Set<number>()
      const again = rows.filter((t) => {
        if (seen.has(t.id)) return false
        seen.add(t.id)
        if (t.transferId && !t.transferKept) seen.add(t.transferId)
        return true
      })
      toast(
        again.length === 1
          ? "Deleted 1 transaction"
          : `Deleted ${again.length} transactions`,
        {
          action: {
            label: "Undo",
            onClick: () => restore.mutate(again),
          },
        }
      )
    },
    onSettled: () => invalidateAfterEdit(client),
  })
  return mutation
}

/** Adds a transaction (id absent) or saves changes to one. */
export function useSaveTransaction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (
      input:
        | { id: number; patch: TransactionPatch }
        | { id?: undefined; create: NewTransaction }
    ) =>
      input.id === undefined
        ? api<Transaction>("/transactions", {
            method: "POST",
            body: input.create,
          })
        : api<Transaction>(`/transactions/${input.id}`, {
            method: "PATCH",
            body: input.patch,
          }),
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

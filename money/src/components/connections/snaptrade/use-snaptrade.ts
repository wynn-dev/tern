// The SnapTrade connection's query and mutations, shared by SnapTradeSettings,
// ConnectSnapTradeDialog and the account page. A sync changes the linked
// accounts' values, holdings and transactions, so a finished one refreshes
// everything that shows them.
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type { QueryClient } from "@tanstack/react-query"
import type {
  SnapTradeAccount,
  SnapTradeConnect,
  SnapTradeKeys,
  SnapTradeStatus,
} from "@/shared/snaptrade"
import { api } from "@/lib/api"

export const snaptradeStatusQuery = () =>
  queryOptions({
    queryKey: ["connections", "snaptrade"],
    queryFn: () => api<SnapTradeStatus>("/connections/snaptrade"),
    // While a sync runs (perhaps the daily one), watch it finish.
    refetchInterval: (query) => (query.state.data?.running ? 2_000 : false),
  })

export function useSnapTradeStatus() {
  return useQuery(snaptradeStatusQuery())
}

function settled(client: QueryClient, status: SnapTradeStatus) {
  client.setQueryData(snaptradeStatusQuery().queryKey, status)
  for (const key of [
    "accounts",
    "transactions",
    "reports",
    "account",
    "holdings",
    "values",
  ])
    void client.invalidateQueries({ queryKey: [key] })
}

/** SnapTrade's accounts for the pasted keys (or the saved ones when none are given). */
export function useSnapTradeAccounts() {
  return useMutation({
    mutationFn: (keys: Partial<SnapTradeKeys>) =>
      api<SnapTradeAccount[]>("/connections/snaptrade/accounts", {
        method: "POST",
        body: keys,
      }),
  })
}

export function useConnectSnapTrade() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: SnapTradeConnect) =>
      api<SnapTradeStatus>("/connections/snaptrade", {
        method: "PUT",
        body: input,
      }),
    onSuccess: (status) => settled(client, status),
  })
}

export function useUpdateSnapTradeKeys() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (keys: SnapTradeKeys) =>
      api<SnapTradeStatus>("/connections/snaptrade", {
        method: "PATCH",
        body: keys,
      }),
    onSuccess: (status) => settled(client, status),
  })
}

export function useSyncSnapTrade() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api<SnapTradeStatus>("/connections/snaptrade/sync", { method: "POST" }),
    onSuccess: (status) => settled(client, status),
    onSettled: () =>
      client.invalidateQueries({ queryKey: snaptradeStatusQuery().queryKey }),
  })
}

export function useUnlinkSnapTradeAccount() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (accountId: number) =>
      api<SnapTradeStatus>(`/connections/snaptrade/accounts/${accountId}`, {
        method: "DELETE",
      }),
    onSuccess: (status) => settled(client, status),
  })
}

export function useDisconnectSnapTrade() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api<SnapTradeStatus>("/connections/snaptrade", { method: "DELETE" }),
    onSuccess: (status) => settled(client, status),
  })
}

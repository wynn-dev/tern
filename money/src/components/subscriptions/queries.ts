// Subscriptions' reads and writes. Every write refetches the one
// subscriptions query (totals, the strip and suggestions all come from it)
// and the activity feed, where the change shows.
import { useMutation, useQueryClient } from "@tanstack/react-query"
import type {
  NewSubscription,
  Subscription,
  SubscriptionPatch,
} from "@/shared/subscriptions"
import { api } from "@/lib/api"

function useSettled() {
  const client = useQueryClient()
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["subscriptions"] }),
      client.invalidateQueries({ queryKey: ["activity"] }),
    ])
}

export function useCreateSubscription() {
  const onSettled = useSettled()
  return useMutation({
    mutationFn: (input: NewSubscription) =>
      api<Subscription>("/subscriptions", { method: "POST", body: input }),
    onSettled,
  })
}

export function useUpdateSubscription() {
  const onSettled = useSettled()
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: SubscriptionPatch }) =>
      api<Subscription>(`/subscriptions/${id}`, {
        method: "PATCH",
        body: patch,
      }),
    onSettled,
  })
}

/** Dismisses a suggestion for good, or (dismissed: false) brings it back. */
export function useDismissSuggestion() {
  const onSettled = useSettled()
  return useMutation({
    mutationFn: ({
      key,
      dismissed = true,
    }: {
      key: string
      dismissed?: boolean
    }) =>
      api<void>("/subscriptions/dismiss", {
        method: "POST",
        body: { key, dismissed },
      }),
    onSettled,
  })
}

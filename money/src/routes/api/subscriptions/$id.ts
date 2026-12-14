import { createFileRoute } from "@tanstack/react-router"
import { updateSubscription } from "@/server/data"
import { body, id, respond } from "@/server/http"
import type { SubscriptionPatch } from "@/shared/subscriptions"

export const Route = createFileRoute("/api/subscriptions/$id")({
  server: {
    handlers: {
      PATCH: ({ request, params }) =>
        respond(async () =>
          updateSubscription(
            "person",
            id(params.id),
            await body<SubscriptionPatch>(request)
          )
        ),
    },
  },
})

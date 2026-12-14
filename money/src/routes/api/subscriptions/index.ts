import { createFileRoute } from "@tanstack/react-router"
import { createSubscription, getSubscriptions } from "@/server/data"
import { body, respond } from "@/server/http"
import type { NewSubscription } from "@/shared/subscriptions"

export const Route = createFileRoute("/api/subscriptions/")({
  server: {
    handlers: {
      GET: () => respond(() => getSubscriptions()),
      POST: ({ request }) =>
        respond(async () =>
          createSubscription("person", await body<NewSubscription>(request))
        ),
    },
  },
})

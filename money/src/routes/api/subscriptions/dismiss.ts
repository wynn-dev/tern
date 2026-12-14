import { createFileRoute } from "@tanstack/react-router"
import { dismissSubscription } from "@/server/data"
import { body, respond } from "@/server/http"

export const Route = createFileRoute("/api/subscriptions/dismiss")({
  server: {
    handlers: {
      POST: ({ request }) =>
        respond(async () => {
          const { key, dismissed } = await body<{
            key: string
            dismissed?: boolean
          }>(request)
          dismissSubscription("person", key, dismissed)
        }),
    },
  },
})

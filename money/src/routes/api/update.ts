import { createFileRoute } from "@tanstack/react-router"
import { body, respond } from "@/server/http"
import { setAutoUpdate, updateNow, updateStatus } from "@/server/update"

/**
 * GET: the running version, the last check and its result. POST: Update now
 * (checks, then starts the update when there is a newer release; poll GET
 * while `updating`). PATCH { auto }: turns automatic updates on or off.
 */
export const Route = createFileRoute("/api/update")({
  server: {
    handlers: {
      GET: () => respond(updateStatus),
      POST: () => respond(updateNow),
      PATCH: ({ request }) =>
        respond(async () =>
          setAutoUpdate((await body<{ auto: boolean }>(request)).auto)
        ),
    },
  },
})

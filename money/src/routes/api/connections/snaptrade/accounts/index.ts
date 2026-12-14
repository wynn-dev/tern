import { createFileRoute } from "@tanstack/react-router"
import { body } from "@/server/http"
import { listSnapTradeAccounts, respondSnapTrade } from "@/server/snaptrade"

/** POST the keys (or nothing, for the saved ones): SnapTrade's investment accounts, to pick one. Keeps nothing. */
export const Route = createFileRoute("/api/connections/snaptrade/accounts/")({
  server: {
    handlers: {
      POST: ({ request }) =>
        respondSnapTrade(async () =>
          listSnapTradeAccounts(await body(request))
        ),
    },
  },
})

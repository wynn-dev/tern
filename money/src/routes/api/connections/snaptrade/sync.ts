import { createFileRoute } from "@tanstack/react-router"
import { respondSnapTrade, syncSnapTradeNow } from "@/server/snaptrade"
import "@/server/job-list"

/** Syncs now and answers the status once it's done; a failure is in its lastError. */
export const Route = createFileRoute("/api/connections/snaptrade/sync")({
  server: {
    handlers: {
      POST: () => respondSnapTrade(() => syncSnapTradeNow()),
    },
  },
})

import { createFileRoute } from "@tanstack/react-router"
import { body } from "@/server/http"
import {
  connectSnapTrade,
  disconnectSnapTrade,
  getSnapTradeStatus,
  respondSnapTrade,
  updateSnapTradeKeys,
} from "@/server/snaptrade"
import "@/server/job-list"
import type { SnapTradeConnect, SnapTradeKeys } from "@/shared/snaptrade"

/**
 * The SnapTrade connection: GET its status (never the keys), PUT to link a
 * SnapTrade account (with new or saved keys; then it syncs), PATCH to replace
 * the saved keys without changing linked accounts, DELETE to disconnect
 * completely (every account and its history stay).
 */
export const Route = createFileRoute("/api/connections/snaptrade/")({
  server: {
    handlers: {
      GET: () => respondSnapTrade(() => getSnapTradeStatus()),
      PUT: ({ request }) =>
        respondSnapTrade(async () =>
          connectSnapTrade("person", await body<SnapTradeConnect>(request))
        ),
      PATCH: ({ request }) =>
        respondSnapTrade(async () =>
          updateSnapTradeKeys(await body<Partial<SnapTradeKeys>>(request))
        ),
      DELETE: () => respondSnapTrade(() => disconnectSnapTrade("person")),
    },
  },
})

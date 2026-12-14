import { createFileRoute } from "@tanstack/react-router"
import { id } from "@/server/http"
import { respondSnapTrade, unlinkSnapTradeAccount } from "@/server/snaptrade"
import "@/server/job-list"

/** DELETE unlinks one florin account from SnapTrade without touching the others or the saved keys. */
export const Route = createFileRoute("/api/connections/snaptrade/accounts/$id")(
  {
    server: {
      handlers: {
        DELETE: ({ params }) =>
          respondSnapTrade(() =>
            unlinkSnapTradeAccount("person", id(params.id))
          ),
      },
    },
  }
)

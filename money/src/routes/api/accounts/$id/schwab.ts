import { createFileRoute } from "@tanstack/react-router"
import { importSchwabFiles } from "@/server/schwab"
import { body, id, respond } from "@/server/http"
import type { SchwabFiles } from "@/shared/schwab"

/**
 * Body: { positions?, transactions?, fileNames? }: Schwab's Positions and
 * Transactions CSV files as text, one or both. With file names, Activity
 * shows "Import (<file names>)".
 */
export const Route = createFileRoute("/api/accounts/$id/schwab")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        respond(async () => {
          const input = await body<SchwabFiles & { fileNames?: unknown }>(
            request
          )
          const names = Array.isArray(input.fileNames)
            ? input.fileNames
                .filter((n): n is string => typeof n === "string")
                .map((n) => n.trim())
                .filter(Boolean)
                .join(", ")
                .slice(0, 200)
            : ""
          return importSchwabFiles(
            names ? `import:${names}` : "import",
            id(params.id),
            { positions: input.positions, transactions: input.transactions }
          )
        }),
    },
  },
})

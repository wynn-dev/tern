import { createFileRoute } from "@tanstack/react-router"
import { florinVersion } from "@/server/version"

/** Answers while florin is up, with its version; an update waits for it after a restart. */
export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: () => Response.json({ version: florinVersion() }),
    },
  },
})

// The SnapTrade connector: signed client, mapping and sync. The
// /api/connections/snaptrade routes call these.
import { respond } from "../http"
import { SnapTradeError } from "./client"

export { SnapTradeError } from "./client"
export {
  SNAPTRADE_JOB,
  connectSnapTrade,
  disconnectSnapTrade,
  getSnapTradeStatus,
  listSnapTradeAccounts,
  syncSnapTradeNow,
  unlinkSnapTradeAccount,
  updateSnapTradeKeys,
} from "./sync"

/** respond() for the SnapTrade routes: SnapTrade's refusal or failure is 502 with its plain-words reason. */
export function respondSnapTrade(fn: () => unknown): Promise<Response> {
  return respond(async () => {
    try {
      return await fn()
    } catch (error) {
      if (error instanceof SnapTradeError)
        return Response.json({ error: error.message }, { status: 502 })
      throw error
    }
  })
}

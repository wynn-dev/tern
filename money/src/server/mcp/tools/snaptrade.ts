import { InvalidInput } from "../../data/validate"
import { getSnapTradeStatus, syncSnapTradeNow } from "../../snaptrade"
import "../../job-list"
import { defineTool } from "../tool"

export const syncSnapTradeTool = defineTool({
  name: "sync_snaptrade",
  title: "Refresh linked SnapTrade accounts",
  description:
    "Run florin's usual sync for already linked brokerages. Reads holdings, values and transactions into florin, never trades or changes the broker. Check lastError both overall and per account, then get_investments. Only the person can link accounts in Settings.",
  input: {},
  kind: "write",
  openWorld: true,
  run: async () => {
    if (!getSnapTradeStatus().configured)
      throw new InvalidInput("SnapTrade needs a linked account in Settings")
    const { lastSyncAt, lastError, accounts } = await syncSnapTradeNow()
    return {
      lastSyncAt,
      lastError,
      accounts: accounts.map((account) => ({
        id: account.id,
        name: account.name,
        currency: account.currency,
        value: account.value,
        asOf: account.asOf,
        lastSyncAt: account.lastSyncAt,
        lastError: account.lastError,
      })),
    }
  },
})
